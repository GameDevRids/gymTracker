// Automatic WhatsApp messages through the Meta WhatsApp Cloud API, from one shared Gymffeine number
// for every gym (migration 027). Three approved templates, language en:
//   renewal_due       {{1}} first name, {{2}} gym name, {{3}} the plan's end date      (3 days before the end)
//   plan_ended        {{1}} first name, {{2}} gym name, {{3}} the plan's end date      (the first day after it, in grace)
//   payment_received  {{1}} first name, {{2}} amount, {{3}} gym name, {{4}} receipt number
//
// Never twice: a whatsapp_auto_messages row is written BEFORE Meta is called, and the table's unique
// indexes refuse a second row for the same reminder or payment, whatever retries or overlapping runs do.
// Never for a demo gym. Nothing is sent unless the gym turned automatic sending and that kind on, and
// the member agreed to messages, has a valid mobile, and is not archived or on hold.
// Logs and errors carry no phone numbers (masked), tokens or message text.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { supabaseClient } from "../config/database.js";
import { logger } from "../config/logger.js";
import { isDemoGym } from "./authService.js";
import { indiaToday, memberStatuses, openHolds } from "./memberStatusService.js";
import { whatsappStopped } from "../../assets/js/memberStatus.js";

export const KINDS = ["renewal_due", "plan_ended", "payment_received"];
export const GYM_DAILY_CAP = 150;
export const TOTAL_DAILY_CAP = 200;
const REMIND_DAYS_BEFORE = 3;

/** The sender's settings, read when used (never logged or returned). */
export function autoConfig(env = process.env) {
    return {
        token: env.WHATSAPP_TOKEN || env.WHATSAPP_ACCESS_TOKEN || "",
        phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || "",
        apiVersion: env.WHATSAPP_API_VERSION || env.META_GRAPH_API_VERSION || "v22.0",
        dryRun: String(env.WHATSAPP_DRY_RUN || "").trim().toLowerCase() === "true"
    };
}

/** "******3210": enough to tell numbers apart in a log, never the number. */
export function maskPhone(value) {
    const digits = String(value || "").replace(/\D/g, "");
    return digits ? `******${digits.slice(-4)}` : "";
}

/** The member's 10-digit Indian mobile, or "". */
export function validMobile(value) {
    const digits = String(value || "").replace(/\D/g, "").replace(/^(?:91|0)(?=[6-9]\d{9}$)/, "");
    return /^[6-9]\d{9}$/.test(digits) ? digits : "";
}

export function isDemo(gym, env = process.env) {
    const id = gym?.id || "";
    return gym?.is_demo === true || isDemoGym(id, env) || (Boolean(env.DEMO_GYM_ID) && id === String(env.DEMO_GYM_ID).trim());
}

/** Why this message must not go, or "" when it may. */
export function sendBlocker({ gym, member, kind, onHold = false, env = process.env }) {
    if (!KINDS.includes(kind)) return "unknown_kind";
    if (!gym?.id || isDemo(gym, env)) return "demo";
    const settings = gym.settings || {};
    if (settings.whatsapp_auto_enabled !== true) return "auto_off";
    if (settings[`whatsapp_auto_${kind}`] !== true) return "kind_off";
    if (!member?.id || member.archived_at) return "archived";
    if (onHold) return "on_hold";
    // Everyone is messaged once the owner turned the gym switch on, except members who stopped (029).
    if (whatsappStopped(member)) return "stopped";
    if (!validMobile(member.phone)) return "invalid_phone";
    return "";
}

/** Constant-time check of Meta's X-Hub-Signature-256 against the raw body. */
export function validSignature(rawBody, header, appSecret) {
    if (!appSecret || !Buffer.isBuffer(rawBody)) return false;
    const expected = Buffer.from(`sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`);
    const supplied = Buffer.from(String(header || ""));
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

/** Constant-time comparison of a supplied secret with the configured one; false when none is set. */
export function secretMatches(supplied, configured) {
    if (!configured || typeof supplied !== "string" || !supplied) return false;
    const hash = (value) => createHash("sha256").update(value).digest();
    return timingSafeEqual(hash(supplied), hash(configured));
}

/** "STOP", "stop.", "Unsubscribe" … */
export function isStopReply(text) {
    return /^\s*(stop|unsubscribe)\s*[.!]*\s*$/i.test(String(text || ""));
}

const firstName = (fullName) => String(fullName || "").trim().split(/\s+/)[0] || "there";
const prettyDate = (iso) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const rupees = (amount) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(Number(amount) || 0)}`;

// Delivery updates only move forward: a late "sent" never overwrites "read".
const MOVES_FROM = {
    sent: ["queued"],
    delivered: ["queued", "sent"],
    read: ["queued", "sent", "delivered"],
    failed: ["queued", "sent"]
};

/** The database side, on Supabase. Tests pass their own store with the same methods. */
export function supabaseStore(client = supabaseClient) {
    const need = () => {
        if (!client) throw Object.assign(new Error("Supabase is not configured."), { status: 503 });
        return client;
    };
    const settingsColumns = "gym_id,whatsapp_auto_enabled,whatsapp_auto_renewal_due,whatsapp_auto_plan_ended,whatsapp_auto_payment_received,whatsapp_auto_confirmed_at";
    const check = ({ data, error }) => {
        if (error) throw Object.assign(new Error("The WhatsApp message log could not be read or written."), { code: error.code, status: 500 });
        return data;
    };
    return {
        async autoGyms() {
            const rows = check(await need().from("gym_settings").select(`${settingsColumns},gyms(id,name)`).eq("whatsapp_auto_enabled", true));
            return (rows || []).filter((row) => row.gyms).map(({ gyms, ...settings }) => ({ id: gyms.id, name: gyms.name, settings }));
        },
        async gym(gymId) {
            const gym = check(await need().from("gyms").select("id,name").eq("id", gymId).maybeSingle());
            if (!gym) return null;
            const settings = check(await need().from("gym_settings").select(settingsColumns).eq("gym_id", gymId).maybeSingle());
            return { ...gym, settings: settings || {} };
        },
        memberStatuses: (gymId, today) => memberStatuses(gymId, need(), today),
        async member(gymId, memberId) {
            return check(await need().from("members").select("id,full_name,phone,whatsapp_opt_in,whatsapp_opt_out_at,archived_at").eq("gym_id", gymId).eq("id", memberId).maybeSingle());
        },
        async onHold(gymId, memberId, today) {
            return (await openHolds(gymId, need(), [memberId])).some((hold) => hold.starts_on <= today);
        },
        async countForGymDay(gymId, sendDate) {
            const { count, error } = await need().from("whatsapp_auto_messages").select("id", { count: "exact", head: true }).eq("gym_id", gymId).eq("send_date", sendDate);
            check({ error });
            return count || 0;
        },
        async countSince(sinceIso) {
            const { count, error } = await need().from("whatsapp_auto_messages").select("id", { count: "exact", head: true }).gte("created_at", sinceIso);
            check({ error });
            return count || 0;
        },
        /** The new row's id, or null when that message already exists (unique index). */
        async insertMessage(row) {
            const { data, error } = await need().from("whatsapp_auto_messages").insert(row).select("id").single();
            if (error?.code === "23505") return null;
            return check({ data, error }).id;
        },
        async updateMessage(id, patch) {
            check(await need().from("whatsapp_auto_messages").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id));
        },
        async updateByWaId(waMessageId, status, errorCode) {
            check(await need().from("whatsapp_auto_messages")
                .update({ status, ...(status === "failed" ? { error_code: errorCode } : {}), updated_at: new Date().toISOString() })
                .eq("wa_message_id", waMessageId).in("status", MOVES_FROM[status]));
        },
        async membersByPhone(phone) {
            return check(await need().from("members").select("id,gym_id").eq("phone", phone).is("archived_at", null)) || [];
        },
        async optOut(gymId, memberId) {
            check(await need().rpc("gympulse_set_member_whatsapp_consent", { p_gym_id: gymId, p_member_id: memberId, p_opt_in: false, p_source: "member_reply_stop", p_recorded_by: null }));
        },
        async statusesSince(gymId, sinceIso) {
            return (check(await need().from("whatsapp_auto_messages").select("status").eq("gym_id", gymId).gte("created_at", sinceIso)) || []).map((row) => row.status);
        }
    };
}

/**
 * The sender. Everything it touches is a parameter, so tests run it with a fake store and a fake fetch.
 */
export function createWhatsAppAuto({ store = supabaseStore(), fetchImpl = (...args) => globalThis.fetch(...args), env = process.env, log = logger, now = () => new Date() } = {}) {
    // 150 per gym per India day, 200 in all per 24 h (Meta starts a new number at 250). Counted from the
    // log, so every run and server share them; two overlapping runs can pass it by a message or two.
    async function capReached(gymId, sendDate) {
        const since = new Date(now().getTime() - 24 * 60 * 60 * 1000).toISOString();
        const [gymToday, total] = await Promise.all([store.countForGymDay(gymId, sendDate), store.countSince(since)]);
        if (gymToday >= GYM_DAILY_CAP) return "gym_cap";
        if (total >= TOTAL_DAILY_CAP) return "total_cap";
        return "";
    }

    /**
     * Sends one template message, at most once. refs: { membershipId, paymentId, sendDate, onHold }.
     * Returns { sent, reason?, dryRun?, status? }. Never throws for a refused or failed send.
     */
    async function sendTemplate(gym, member, kind, params, { membershipId = null, paymentId = null, sendDate = indiaToday(now()), onHold = false } = {}) {
        const blocker = sendBlocker({ gym, member, kind, onHold, env });
        if (blocker) return { sent: false, reason: blocker };
        const config = autoConfig(env);
        if (!config.dryRun && (!config.token || !config.phoneNumberId)) return { sent: false, reason: "not_configured" };
        const cap = await capReached(gym.id, sendDate);
        if (cap) return { sent: false, reason: cap };
        const to = `91${validMobile(member.phone)}`;
        if (config.dryRun) {
            log.info({ gym_id: gym.id, kind, to: maskPhone(to), params: params.length }, "WhatsApp dry run: this message would be sent.");
            return { sent: false, dryRun: true };
        }
        const id = await store.insertMessage({ gym_id: gym.id, member_id: member.id, membership_id: membershipId, payment_id: paymentId, kind, send_date: sendDate, status: "queued" });
        if (!id) return { sent: false, reason: "duplicate" };
        try {
            const response = await fetchImpl(`https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`, {
                method: "POST",
                headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
                body: JSON.stringify({
                    messaging_product: "whatsapp",
                    to,
                    type: "template",
                    template: { name: kind, language: { code: "en" }, components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text: String(text) })) }] }
                }),
                signal: AbortSignal.timeout(20000)
            });
            const result = await response.json().catch(() => ({}));
            const waMessageId = result?.messages?.[0]?.id;
            if (!response.ok || !waMessageId) {
                const errorCode = String(result?.error?.code ?? `http_${response.status}`).slice(0, 40);
                await store.updateMessage(id, { status: "failed", error_code: errorCode });
                log.warn({ gym_id: gym.id, kind, error_code: errorCode }, "Meta refused a WhatsApp message.");
                return { sent: false, status: "failed", reason: "meta_error" };
            }
            await store.updateMessage(id, { status: "sent", wa_message_id: String(waMessageId).slice(0, 200) });
            log.info({ gym_id: gym.id, kind }, "WhatsApp message sent.");
            return { sent: true, status: "sent" };
        } catch {
            await store.updateMessage(id, { status: "failed", error_code: "network" }).catch(() => {});
            log.warn({ gym_id: gym.id, kind, error_code: "network" }, "Meta could not be reached for a WhatsApp message.");
            return { sent: false, status: "failed", reason: "network" };
        }
    }

    /**
     * The daily run: renewal_due to members whose plan ends in 3 days with nothing booked after it
     * (status expiring), plan_ended on the first day after the end while in grace. India dates.
     * Safe to repeat: a second run the same day finds every message already written.
     */
    async function runDaily() {
        const today = indiaToday(now());
        const summary = { date: today, gyms: 0, sent: 0, failed: 0, skipped: 0, dry_run: 0 };
        for (const gym of await store.autoGyms()) {
            if (isDemo(gym, env)) continue;
            summary.gyms += 1;
            const due = [];
            for (const { member, state } of await store.memberStatuses(gym.id, today)) {
                if (state.status === "expiring" && state.daysLeft === REMIND_DAYS_BEFORE) due.push(["renewal_due", member, state]);
                if (state.status === "in_grace" && state.daysSinceEnd === 1) due.push(["plan_ended", member, state]);
            }
            for (const [kind, member, state] of due) {
                const result = await sendTemplate(gym, member, kind, [firstName(member.full_name), gym.name, prettyDate(state.membership.end_date)], { membershipId: state.membership.id, sendDate: today, onHold: state.status === "on_hold" });
                if (result.sent) summary.sent += 1;
                else if (result.dryRun) summary.dry_run += 1;
                else if (result.status === "failed") summary.failed += 1;
                else summary.skipped += 1;
                if (result.reason === "total_cap") return { ...summary, stopped: "total_cap" };
            }
        }
        return summary;
    }

    /** payment_received for a just-recorded payment. Voided payments never send. Never throws. */
    async function queuePaymentReceived(gymId, payment) {
        try {
            if (!payment?.id || !payment.member_id || payment.status === "voided" || payment.voided_at) return { sent: false, reason: "voided" };
            const today = indiaToday(now());
            const gym = await store.gym(gymId);
            if (!gym || isDemo(gym, env)) return { sent: false, reason: "demo" };
            // Cheap checks first: most gyms have it off, and then nothing else is read.
            if (gym.settings?.whatsapp_auto_enabled !== true || gym.settings?.whatsapp_auto_payment_received !== true) return { sent: false, reason: "auto_off" };
            const member = await store.member(gymId, payment.member_id);
            const onHold = member ? await store.onHold(gymId, member.id, today) : false;
            return await sendTemplate(gym, member, "payment_received", [firstName(member?.full_name), rupees(payment.amount), gym.name, payment.receipt_number || "-"], { membershipId: payment.membership_id || null, paymentId: payment.id, sendDate: today, onHold });
        } catch (error) {
            log.error({ gym_id: gymId, code: error?.code }, "The payment WhatsApp message could not be queued.");
            return { sent: false, reason: "error" };
        }
    }

    /** Delivery updates and STOP replies from Meta's webhook (already signature-checked). */
    async function handleWebhook(payload) {
        const result = { statuses: 0, opted_out: 0 };
        for (const entry of payload?.entry || []) {
            for (const change of entry?.changes || []) {
                for (const status of change?.value?.statuses || []) {
                    if (!status?.id || !MOVES_FROM[status.status]) continue;
                    const code = status.status === "failed" ? String(status.errors?.[0]?.code ?? "unknown").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40) || "unknown" : null;
                    await store.updateByWaId(String(status.id), status.status, code);
                    result.statuses += 1;
                }
                for (const message of change?.value?.messages || []) {
                    const text = message?.text?.body || message?.button?.text || message?.interactive?.button_reply?.title || "";
                    if (!isStopReply(text)) continue;
                    const phone = validMobile(message.from);
                    if (!phone) continue;
                    for (const member of await store.membersByPhone(phone)) {
                        try {
                            await store.optOut(member.gym_id, member.id);
                            result.opted_out += 1;
                        } catch (error) {
                            log.error({ gym_id: member.gym_id, code: error?.code }, "A STOP reply could not be saved for a member.");
                        }
                    }
                    log.info({ from: maskPhone(phone), members: result.opted_out }, "A member replied STOP.");
                }
            }
        }
        return result;
    }

    /** Settings › Messages: the last 7 days for one gym. sent counts everything Meta accepted. */
    async function lastSevenDays(gymId) {
        const since = new Date(now().getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const statuses = await store.statusesSince(gymId, since);
        return {
            sent: statuses.filter((status) => ["sent", "delivered", "read"].includes(status)).length,
            delivered: statuses.filter((status) => ["delivered", "read"].includes(status)).length,
            failed: statuses.filter((status) => status === "failed").length
        };
    }

    return { sendTemplate, runDaily, queuePaymentReceived, handleWebhook, lastSevenDays };
}

const SETTING_KEYS = { enabled: "whatsapp_auto_enabled", renewal_due: "whatsapp_auto_renewal_due", plan_ended: "whatsapp_auto_plan_ended", payment_received: "whatsapp_auto_payment_received" };

/** Settings › Messages: the switches, whether this login may change them, and the last 7 days. */
export async function getAutoSettings(gymId, role, { store = supabaseStore(), auto = whatsappAuto(), env = process.env } = {}) {
    const gym = await store.gym(gymId);
    const settings = gym?.settings || {};
    return {
        ...Object.fromEntries(Object.entries(SETTING_KEYS).map(([key, column]) => [key, settings[column] === true])),
        confirmed_at: settings.whatsapp_auto_confirmed_at || null,
        can_edit: role === "owner",
        demo: isDemo(gym || { id: gymId }, env),
        last_7_days: await auto.lastSevenDays(gymId)
    };
}

/**
 * Saves the switches (booleans only), keeping the gym's other settings. The gym switch goes through
 * gympulse_set_whatsapp_auto (migration 029), which checks the user owns the gym and records who
 * turned it on and when; the three kinds are plain columns.
 */
export async function saveAutoSettings(gymId, values, userId, client = supabaseClient) {
    if (!client) throw Object.assign(new Error("Supabase is not configured."), { status: 503 });
    const { enabled: _enabled, ...kinds } = SETTING_KEYS;
    const changes = Object.fromEntries(Object.entries(kinds).map(([key, column]) => [column, values[key] === true]));
    // Turning reminders on needs the owner's confirmation that members agreed (the Settings dialog).
    if (values.enabled === true && values.confirmed !== true) {
        const { data } = await client.from("gym_settings").select("whatsapp_auto_enabled").eq("gym_id", gymId).maybeSingle();
        if (data?.whatsapp_auto_enabled !== true) throw Object.assign(new Error("Confirm that your members agreed to WhatsApp reminders before turning them on."), { status: 400 });
    }
    let { error } = await client.from("gym_settings").upsert({ gym_id: gymId, ...changes, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "gym_id" });
    if (!error) ({ error } = await client.rpc("gympulse_set_whatsapp_auto", { p_gym_id: gymId, p_user_id: userId, p_enabled: values.enabled === true }));
    if (error?.code === "42501") throw Object.assign(new Error("Only the gym owner can change automatic messages."), { status: 403 });
    if (error) {
        const missing = ["PGRST204", "PGRST202", "42703", "42883"].includes(error.code);
        throw Object.assign(new Error(missing ? "Automatic messages need the latest database update (migrations 027 and 029)." : "The message settings could not be saved."), { status: missing ? 503 : 500 });
    }
}

let shared;
/** The app's sender, made on first use. */
export function whatsappAuto() {
    shared = shared || createWhatsAppAuto();
    return shared;
}

/** Runs fn after the response has gone, so the request is never slowed or failed by it. */
export function afterResponse(fn) {
    setImmediate(() => Promise.resolve().then(fn).catch(() => {}));
}
