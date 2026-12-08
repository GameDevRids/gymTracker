// Automatic WhatsApp messages (migration 027): the sender with a fake store and a mocked fetch, and the
// webhook and cron endpoints over HTTP. No real Meta, Supabase, phone numbers or tokens.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

process.env.NODE_ENV = "test";
process.env.HOST = "127.0.0.1";
process.env.SUPABASE_URL = "https://your-project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "your_service_role_key";
process.env.WHATSAPP_APP_SECRET = "test-app-secret";
process.env.WHATSAPP_VERIFY_TOKEN = "test-verify-token";
process.env.CRON_SECRET = "test-cron-secret";
process.env.LOG_LEVEL = "silent";

const { createWhatsAppAuto, isStopReply, maskPhone, sendBlocker, validSignature, secretMatches, GYM_DAILY_CAP, saveAutoSettings } = await import("../services/whatsappAutoService.js");
const { app } = await import("../server.js");

const GYM = "00000000-0000-4000-8000-00000000a001";
const DEMO = "00000000-0000-4000-8000-00000000d001";
const NOW = new Date("2026-12-01T05:00:00Z"); // 10:30 in India
const ALL_ON = { whatsapp_auto_enabled: true, whatsapp_auto_renewal_due: true, whatsapp_auto_plan_ended: true, whatsapp_auto_payment_received: true };
const LIVE_ENV = { WHATSAPP_TOKEN: "test-token", WHATSAPP_PHONE_NUMBER_ID: "123456", DEMO_GYM_IDS: DEMO };

const member = (id, extra = {}) => ({ id, gym_id: GYM, full_name: `Member ${id}`, phone: "9876543210", whatsapp_opt_in: true, archived_at: null, ...extra });
const expiring = (m, membershipId) => ({ member: m, state: { status: "expiring", daysLeft: 3, membership: { id: membershipId, end_date: "2026-12-04" } } });

/** An in-memory stand-in for the Supabase store, with the migration's unique keys. */
function fakeStore({ gyms = [], members = [], statuses = {}, held = new Set() } = {}) {
    const rows = [];
    const keys = new Set();
    const moves = { sent: ["queued"], delivered: ["queued", "sent"], read: ["queued", "sent", "delivered"], failed: ["queued", "sent"] };
    return {
        rows,
        members,
        autoGyms: async () => gyms.filter((gym) => gym.settings.whatsapp_auto_enabled),
        gym: async (id) => gyms.find((gym) => gym.id === id) || null,
        memberStatuses: async (gymId) => statuses[gymId] || [],
        member: async (gymId, id) => members.find((m) => m.gym_id === gymId && m.id === id) || null,
        onHold: async (_gymId, id) => held.has(id),
        countForGymDay: async (gymId, day) => rows.filter((row) => row.gym_id === gymId && row.send_date === day).length,
        countSince: async () => rows.length,
        insertMessage: async (row) => {
            const key = row.payment_id ? `p:${row.payment_id}:${row.kind}` : `r:${row.gym_id}:${row.member_id}:${row.kind}:${row.membership_id}:${row.send_date}`;
            if (keys.has(key)) return null;
            keys.add(key);
            rows.push({ id: `row-${rows.length}`, ...row });
            return rows.at(-1).id;
        },
        updateMessage: async (id, patch) => { Object.assign(rows.find((row) => row.id === id), patch); },
        updateByWaId: async (waId, status, code) => {
            const row = rows.find((item) => item.wa_message_id === waId);
            if (row && moves[status].includes(row.status)) Object.assign(row, { status, ...(status === "failed" ? { error_code: code } : {}) });
        },
        membersByPhone: async (phone) => members.filter((m) => m.phone === phone && !m.archived_at).map((m) => ({ id: m.id, gym_id: m.gym_id })),
        // Like gympulse_set_member_whatsapp_consent since 029: consent off and the stop recorded.
        optOut: async (gymId, id) => { Object.assign(members.find((m) => m.gym_id === gymId && m.id === id), { whatsapp_opt_in: false, whatsapp_opt_out_at: NOW.toISOString() }); },
        statusesSince: async (gymId) => rows.filter((row) => row.gym_id === gymId).map((row) => row.status)
    };
}

function fakeFetch() {
    const calls = [];
    const fetchImpl = async (url, options) => {
        calls.push({ url, body: JSON.parse(options.body), auth: options.headers.Authorization });
        return new Response(JSON.stringify({ messages: [{ id: `wamid.${calls.length}` }] }), { status: 200, headers: { "content-type": "application/json" } });
    };
    return { calls, fetchImpl };
}

function captureLog() {
    const lines = [];
    const write = (...args) => lines.push(JSON.stringify(args));
    return { lines, log: { info: write, warn: write, error: write } };
}

// ---------- The daily run ----------

test("running the daily job twice sends each reminder once, as the right template with the right values", async () => {
    const m1 = member("m1");
    const m2 = member("m2", { phone: "9123456780" });
    const store = fakeStore({
        gyms: [{ id: GYM, name: "Iron Den", settings: ALL_ON }],
        members: [m1, m2],
        statuses: { [GYM]: [expiring(m1, "ms1"), { member: m2, state: { status: "in_grace", daysSinceEnd: 1, membership: { id: "ms2", end_date: "2026-11-30" } } }] }
    });
    const { calls, fetchImpl } = fakeFetch();
    const auto = createWhatsAppAuto({ store, fetchImpl, env: LIVE_ENV, log: captureLog().log, now: () => NOW });
    const first = await auto.runDaily();
    const second = await auto.runDaily();
    assert.equal(first.sent, 2);
    assert.equal(second.sent, 0, "nothing new on the second run");
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((call) => call.body.template.name).sort(), ["plan_ended", "renewal_due"]);
    const renewal = calls.find((call) => call.body.template.name === "renewal_due").body;
    assert.equal(renewal.to, "919876543210");
    assert.equal(renewal.template.language.code, "en");
    assert.deepEqual(renewal.template.components[0].parameters.map((p) => p.text), ["Member", "Iron Den", "4 Dec 2026"]);
    assert.match(calls[0].url, /graph\.facebook\.com\/v22\.0\/123456\/messages$/);
    assert.deepEqual(store.rows.map((row) => row.status), ["sent", "sent"]);
    assert.ok(store.rows.every((row) => row.send_date === "2026-12-01" && row.wa_message_id), "India date and Meta's id saved");
});

test("only plans ending in exactly 3 days, and only the first day after the end, are messaged", async () => {
    const m = member("m1");
    const store = fakeStore({
        gyms: [{ id: GYM, name: "Iron Den", settings: ALL_ON }],
        members: [m],
        statuses: { [GYM]: [
            { member: m, state: { status: "expiring", daysLeft: 2, membership: { id: "a", end_date: "2026-12-03" } } },
            { member: m, state: { status: "active", daysLeft: 3, membership: { id: "b", end_date: "2026-12-04" } } },
            { member: m, state: { status: "in_grace", daysSinceEnd: 2, membership: { id: "c", end_date: "2026-11-29" } } },
            { member: m, state: { status: "lapsed", daysSinceEnd: 1, membership: { id: "d", end_date: "2026-11-30" } } }
        ] }
    });
    const { calls, fetchImpl } = fakeFetch();
    await createWhatsAppAuto({ store, fetchImpl, env: LIVE_ENV, log: captureLog().log, now: () => NOW }).runDaily();
    assert.equal(calls.length, 0);
});

test("stopped, archived, held and invalid-phone members, demo gyms and switched-off gyms get nothing", async () => {
    const optedOut = member("out", { whatsapp_opt_in: false, whatsapp_opt_out_at: "2026-11-01T10:00:00Z" });
    const archived = member("arch", { archived_at: "2026-11-01T00:00:00Z" });
    const badPhone = member("bad", { phone: "12345" });
    const held = member("held");
    const demoMember = { ...member("demo"), gym_id: DEMO };
    const offGymMember = { ...member("off"), gym_id: "off-gym" };
    const store = fakeStore({
        gyms: [
            { id: GYM, name: "Iron Den", settings: ALL_ON },
            { id: DEMO, name: "Demo Gym", settings: ALL_ON },
            { id: "off-gym", name: "Quiet Gym", settings: { ...ALL_ON, whatsapp_auto_renewal_due: false } }
        ],
        members: [optedOut, archived, badPhone, held, demoMember, offGymMember],
        held: new Set(["held"]),
        statuses: {
            [GYM]: [expiring(optedOut, "1"), expiring(archived, "2"), expiring(badPhone, "3"), { member: held, state: { status: "on_hold", daysLeft: 3, membership: { id: "4", end_date: "2026-12-04" } } }],
            [DEMO]: [expiring(demoMember, "5")],
            "off-gym": [expiring(offGymMember, "6")]
        }
    });
    const { calls, fetchImpl } = fakeFetch();
    const auto = createWhatsAppAuto({ store, fetchImpl, env: LIVE_ENV, log: captureLog().log, now: () => NOW });
    await auto.runDaily();
    assert.equal((await auto.queuePaymentReceived(GYM, { id: "p1", member_id: "held", amount: 500 })).reason, "on_hold");
    assert.equal((await auto.queuePaymentReceived(DEMO, { id: "p2", member_id: "demo", amount: 500 })).reason, "demo");
    assert.equal(calls.length, 0);
    assert.equal(store.rows.length, 0);

    const gym = { id: GYM, settings: ALL_ON };
    assert.equal(sendBlocker({ gym, member: optedOut, kind: "renewal_due", env: LIVE_ENV }), "stopped");
    // Never asked (no recorded choice) is not stopped: with the gym switch on, they are messaged.
    assert.equal(sendBlocker({ gym, member: member("new", { whatsapp_opt_in: false }), kind: "renewal_due", env: LIVE_ENV }), "");
    assert.equal(sendBlocker({ gym, member: archived, kind: "renewal_due", env: LIVE_ENV }), "archived");
    assert.equal(sendBlocker({ gym, member: held, kind: "renewal_due", onHold: true, env: LIVE_ENV }), "on_hold");
    assert.equal(sendBlocker({ gym, member: badPhone, kind: "renewal_due", env: LIVE_ENV }), "invalid_phone");
    assert.equal(sendBlocker({ gym: { id: GYM, settings: { ...ALL_ON, whatsapp_auto_enabled: false } }, member: member("x"), kind: "renewal_due", env: LIVE_ENV }), "auto_off");
    assert.equal(sendBlocker({ gym: { id: GYM, is_demo: true, settings: ALL_ON }, member: member("x"), kind: "renewal_due", env: {} }), "demo");
    assert.equal(sendBlocker({ gym: { id: GYM, settings: ALL_ON }, member: member("x"), kind: "renewal_due", env: { DEMO_GYM_ID: GYM } }), "demo");
});

test("dry run calls nothing and writes nothing, and logs the phone masked", async () => {
    const m = member("m1");
    const store = fakeStore({ gyms: [{ id: GYM, name: "Iron Den", settings: ALL_ON }], members: [m], statuses: { [GYM]: [expiring(m, "ms1")] } });
    const { calls, fetchImpl } = fakeFetch();
    const { lines, log } = captureLog();
    const summary = await createWhatsAppAuto({ store, fetchImpl, env: { WHATSAPP_DRY_RUN: "true" }, log, now: () => NOW }).runDaily();
    assert.equal(summary.dry_run, 1);
    assert.equal(calls.length, 0);
    assert.equal(store.rows.length, 0);
    assert.ok(lines.some((line) => line.includes("******3210")));
    assert.ok(lines.every((line) => !line.includes("9876543210")), "no full phone number in the log");
});

test("the per-gym daily cap stops sending", async () => {
    const m = member("m1");
    const store = fakeStore({ gyms: [{ id: GYM, name: "Iron Den", settings: ALL_ON }], members: [m] });
    for (let index = 0; index < GYM_DAILY_CAP; index += 1) store.rows.push({ id: `old-${index}`, gym_id: GYM, send_date: "2026-12-01", status: "sent" });
    const { calls, fetchImpl } = fakeFetch();
    const result = await createWhatsAppAuto({ store, fetchImpl, env: LIVE_ENV, log: captureLog().log, now: () => NOW }).sendTemplate({ id: GYM, name: "Iron Den", settings: ALL_ON }, m, "renewal_due", ["a", "b", "c"], { membershipId: "ms" });
    assert.equal(result.reason, "gym_cap");
    assert.equal(calls.length, 0);
});

test("a Meta error marks the message failed with its code only, and it is never retried", async () => {
    const m = member("m1");
    const store = fakeStore({ gyms: [{ id: GYM, name: "Iron Den", settings: ALL_ON }], members: [m], statuses: { [GYM]: [expiring(m, "ms1")] } });
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return new Response(JSON.stringify({ error: { code: 131026, message: "Message undeliverable to +919876543210" } }), { status: 400 }); };
    const auto = createWhatsAppAuto({ store, fetchImpl, env: LIVE_ENV, log: captureLog().log, now: () => NOW });
    await auto.runDaily();
    await auto.runDaily();
    assert.equal(calls, 1);
    assert.deepEqual([store.rows[0].status, store.rows[0].error_code], ["failed", "131026"]);
});

// ---------- Payments ----------

test("payment_received goes once per payment, and voided payments never send", async () => {
    const m = member("m1");
    const store = fakeStore({ gyms: [{ id: GYM, name: "Iron Den", settings: ALL_ON }], members: [m] });
    const { calls, fetchImpl } = fakeFetch();
    const auto = createWhatsAppAuto({ store, fetchImpl, env: LIVE_ENV, log: captureLog().log, now: () => NOW });
    const payment = { id: "p1", member_id: "m1", amount: 1800, receipt_number: "R-101" };
    assert.equal((await auto.queuePaymentReceived(GYM, payment)).sent, true);
    assert.equal((await auto.queuePaymentReceived(GYM, payment)).reason, "duplicate");
    assert.equal((await auto.queuePaymentReceived(GYM, { ...payment, id: "p2", status: "voided" })).sent, false);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body.template.components[0].parameters.map((p) => p.text), ["Member", "₹1,800", "Iron Den", "R-101"]);
});

// ---------- Webhook ----------

test("STOP (any case) and 'unsubscribe' remove consent in every gym with that phone; other replies do not", async () => {
    const a = member("a");
    const b = { ...member("b"), gym_id: "other-gym" };
    const c = member("c", { phone: "9000000001" });
    const store = fakeStore({ members: [a, b, c] });
    const auto = createWhatsAppAuto({ store, env: LIVE_ENV, log: captureLog().log, now: () => NOW });
    const reply = (from, body) => ({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { messages: [{ from, type: "text", text: { body } }] } }] }] });
    await auto.handleWebhook(reply("919000000001", "thanks"));
    assert.equal(c.whatsapp_opt_in, true);
    const result = await auto.handleWebhook(reply("919876543210", "  Stop. "));
    assert.equal(result.opted_out, 2);
    assert.deepEqual([a.whatsapp_opt_in, b.whatsapp_opt_in], [false, false]);
    await auto.handleWebhook(reply("919000000001", "UNSUBSCRIBE"));
    assert.equal(c.whatsapp_opt_in, false);
    assert.ok(isStopReply("stop") && isStopReply("STOP!") && !isStopReply("please stop calling") && !isStopReply("unstoppable"));
});

test("delivery updates move status forward only; failed keeps just the error code", async () => {
    const store = fakeStore();
    store.rows.push({ id: "r1", wa_message_id: "wamid.A", status: "sent" }, { id: "r2", wa_message_id: "wamid.B", status: "sent" });
    const auto = createWhatsAppAuto({ store, env: LIVE_ENV, log: captureLog().log, now: () => NOW });
    const update = (id, status, extra = {}) => ({ entry: [{ changes: [{ value: { statuses: [{ id, status, ...extra }] } }] }] });
    await auto.handleWebhook(update("wamid.A", "read"));
    await auto.handleWebhook(update("wamid.A", "delivered"));
    await auto.handleWebhook(update("wamid.B", "failed", { errors: [{ code: 131049, title: "Not delivered to +91 98765 43210" }] }));
    assert.equal(store.rows[0].status, "read");
    assert.deepEqual([store.rows[1].status, store.rows[1].error_code], ["failed", "131049"]);
});

test("signatures, secrets and masking", () => {
    const body = Buffer.from('{"object":"whatsapp_business_account"}');
    const good = `sha256=${createHmac("sha256", "s3cret").update(body).digest("hex")}`;
    assert.equal(validSignature(body, good, "s3cret"), true);
    assert.equal(validSignature(body, good, "other"), false);
    assert.equal(validSignature(Buffer.from(`${body} `), good, "s3cret"), false, "the raw bytes, not re-serialised JSON");
    assert.equal(validSignature(body, "", "s3cret"), false);
    assert.equal(validSignature(body, good, ""), false);
    assert.equal(secretMatches("abc", "abc"), true);
    assert.equal(secretMatches("abd", "abc"), false);
    assert.equal(secretMatches("abc", ""), false, "no secret configured: nothing matches");
    assert.equal(maskPhone("919876543210"), "******3210");
});

// ---------- Over HTTP ----------

let server;
let baseUrl;
before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

test("the webhook rejects a bad signature and accepts a good one on the raw body", async () => {
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
    const post = (signature) => fetch(`${baseUrl}/api/whatsapp/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signature }, body });
    assert.equal((await post("sha256=0000")).status, 401);
    assert.equal((await post(`sha256=${createHmac("sha256", "wrong").update(body).digest("hex")}`)).status, 401);
    assert.equal((await post(`sha256=${createHmac("sha256", "test-app-secret").update(body).digest("hex")}`)).status, 200);
});

test("the webhook verification answers Meta's challenge only with the right token", async () => {
    const verify = (token) => fetch(`${baseUrl}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=12345`);
    const ok = await verify("test-verify-token");
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "12345");
    assert.equal((await verify("nope")).status, 403);
});

test("the daily run needs the cron secret: 401 with no details otherwise", async () => {
    const run = (headers = {}) => fetch(`${baseUrl}/api/internal/whatsapp/run`, { method: "POST", headers });
    for (const response of [await run(), await run({ "X-Cron-Secret": "wrong" })]) {
        assert.equal(response.status, 401);
        assert.equal(await response.text(), "Unauthorized");
    }
    // With the secret it runs (here there is no database, so it fails cleanly, without details).
    const allowed = await run({ "X-Cron-Secret": "test-cron-secret" });
    assert.notEqual(allowed.status, 401);
    assert.deepEqual(await allowed.json(), { status: "error" });
});

// ---------- Migration 029: the gym switch, and members messaged unless they stopped ----------

test("switch on: members never asked are messaged (dry run), STOP keeps one off even after off/on; switch off: nobody", async () => {
    const neverAsked = member("new", { whatsapp_opt_in: false, whatsapp_opt_out_at: null });
    const willStop = member("stop", { whatsapp_opt_in: false, whatsapp_opt_out_at: null, phone: "9000000002" });
    const gym = { id: GYM, name: "Iron Den", settings: { ...ALL_ON } };
    const store = fakeStore({ gyms: [gym], members: [neverAsked, willStop], statuses: { [GYM]: [expiring(neverAsked, "n1"), expiring(willStop, "s1")] } });
    const dry = () => createWhatsAppAuto({ store, fetchImpl: fakeFetch().fetchImpl, env: { WHATSAPP_DRY_RUN: "true" }, log: captureLog().log, now: () => NOW });
    assert.equal((await dry().runDaily()).dry_run, 2);

    await createWhatsAppAuto({ store, env: LIVE_ENV, log: captureLog().log, now: () => NOW }).handleWebhook({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { messages: [{ from: "919000000002", type: "text", text: { body: "STOP" } }] } }] }] });
    gym.settings.whatsapp_auto_enabled = false;
    assert.equal((await dry().runDaily()).dry_run || 0, 0, "switch off: no automatic messages");
    gym.settings.whatsapp_auto_enabled = true;
    assert.equal((await dry().runDaily()).dry_run, 1, "on again: the member who sent STOP stays off");
    assert.equal(sendBlocker({ gym, member: willStop, kind: "renewal_due", env: LIVE_ENV }), "stopped");
});

/** A Supabase client stand-in for saveAutoSettings: records upserts and RPCs. */
function settingsClient({ enabled = false, rpcError = null } = {}) {
    const calls = [];
    return {
        calls,
        from: () => ({
            select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { whatsapp_auto_enabled: enabled }, error: null }) }) }),
            upsert: async (row) => { calls.push(["upsert", row]); return { error: null }; }
        }),
        rpc: async (name, args) => { calls.push(["rpc", name, args]); return { error: rpcError }; }
    };
}

test("saving: turning on needs the owner's confirmation; the switch goes through the owner-checked function", async () => {
    const values = { enabled: true, renewal_due: true, plan_ended: false, payment_received: true };
    const unconfirmed = settingsClient();
    await assert.rejects(saveAutoSettings(GYM, values, "owner-1", unconfirmed), (error) => error.status === 400 && /Confirm/.test(error.message));
    assert.deepEqual(unconfirmed.calls, [], "nothing saved without the confirmation");

    const confirmed = settingsClient();
    await saveAutoSettings(GYM, { ...values, confirmed: true }, "owner-1", confirmed);
    const [upsert, rpc] = confirmed.calls;
    assert.equal("whatsapp_auto_enabled" in upsert[1], false, "the switch is never written directly");
    assert.equal(upsert[1].whatsapp_auto_renewal_due, true);
    assert.deepEqual(rpc, ["rpc", "gympulse_set_whatsapp_auto", { p_gym_id: GYM, p_user_id: "owner-1", p_enabled: true }]);

    // Already on: saving the message kinds needs no new confirmation. Off is one tap.
    await saveAutoSettings(GYM, values, "owner-1", settingsClient({ enabled: true }));
    const off = settingsClient({ enabled: true });
    await saveAutoSettings(GYM, { ...values, enabled: false }, "owner-1", off);
    assert.equal(off.calls.at(-1)[2].p_enabled, false);

    // The database refuses someone who is not the owner.
    await assert.rejects(saveAutoSettings(GYM, { ...values, confirmed: true }, "staff-1", settingsClient({ rpcError: { code: "42501" } })), (error) => error.status === 403);
});
