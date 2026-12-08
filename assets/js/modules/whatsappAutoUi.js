// Settings › Messages: automatic WhatsApp messages from the shared Gymffeine number (migration 027).
// One switch for the gym, one per message kind, and the last 7 days' counts. Every login sees it; only
// the owner can change it. Turning the gym switch on asks the owner to confirm members agreed
// (recorded with who and when, migration 029); turning it off is one tap. The one-tap WhatsApp
// buttons work either way.
import { apiClient } from "../api/apiClient.js";
import { toast } from "../components/toast.js";
import { closeModal, openModal } from "../components/modal.js";
import { escapeHTML } from "../utils.js";

export const whatsappAuto = { status: "idle", data: null, message: "" };

export const AUTO_CONFIRM_TEXT = "I confirm my members have agreed to receive WhatsApp reminders from this gym, for example on our joining form. Members can stop them by replying STOP.";

const KINDS = [
    ["renewal_due", "Renewal reminder", "3 days before a plan ends, if the member has not renewed"],
    ["plan_ended", "Plan ended", "The day after a plan ends, while grace is running"],
    ["payment_received", "Payment received", "Right after a payment is recorded"]
];

export async function loadWhatsAppAuto() {
    if (whatsappAuto.status === "loading") return whatsappAuto;
    whatsappAuto.status = "loading";
    try {
        whatsappAuto.data = (await apiClient.get("/api/gym-settings/whatsapp-auto"))?.data || null;
        whatsappAuto.status = "ready";
        whatsappAuto.message = "";
    } catch (error) {
        whatsappAuto.status = "error";
        whatsappAuto.message = error.message || "Automatic message settings could not be loaded.";
    }
    return whatsappAuto;
}

const toggle = (name, label, hint, checked) => `<label class="checkbox-line auto-toggle"><input type="checkbox" name="${name}" ${checked ? "checked" : ""}><span><strong>${escapeHTML(label)}</strong>${hint ? `<small class="helper-text">${escapeHTML(hint)}</small>` : ""}</span></label>`;

export function renderWhatsAppAutoSettings() {
    const head = `<h2>Automatic WhatsApp reminders</h2><p class="helper-text">Members get messages from the Gymffeine number. Members who reply STOP are removed for good.</p>`;
    const data = whatsappAuto.data;
    if (whatsappAuto.status !== "ready" || !data) {
        const body = whatsappAuto.status === "error"
            ? `<div class="empty-state" role="alert"><p>${escapeHTML(whatsappAuto.message)}</p><button class="button button-secondary" type="button" data-action="retry-whatsapp-auto">Try again</button></div>`
            : `<div class="empty-state" role="status">Loading…</div>`;
        return `<section class="card settings-section" id="whatsapp-auto-settings">${head}${body}</section>`;
    }
    const counts = data.last_7_days || {};
    const stats = `<p class="auto-stats" aria-label="Last 7 days">Last 7 days: <strong>${Number(counts.sent) || 0}</strong> sent / <strong>${Number(counts.delivered) || 0}</strong> delivered / <strong>${Number(counts.failed) || 0}</strong> failed</p>`;
    const note = data.demo
        ? `<div class="note-box" role="note">This is a demo gym: nothing is ever sent automatically.</div>`
        : data.can_edit ? "" : `<div class="note-box" role="note">Only the gym owner can change these settings.</div>`;
    const editable = data.can_edit === true && !data.demo;
    return `<section class="card settings-section" id="whatsapp-auto-settings">${head}${note}
        <form id="whatsapp-auto-form" class="form-grid" novalidate>
            <fieldset class="field full plain-fieldset" ${editable ? "" : "disabled"}>
                ${toggle("enabled", "Automatic WhatsApp reminders", data.enabled && data.confirmed_at ? `On since ${new Date(data.confirmed_at).toLocaleDateString("en-IN", { dateStyle: "medium" })}. The WhatsApp buttons still work.` : "Off: use the WhatsApp buttons on Renewals, Payments and the member's profile.", data.enabled)}
                <div class="auto-kinds">${KINDS.map(([key, label, hint]) => toggle(key, label, hint, data[key])).join("")}</div>
            </fieldset>
            ${editable ? `<div class="field full"><span class="helper-text field-error" id="whatsapp-auto-form-error" role="alert" hidden></span><button class="button button-primary" type="submit">Save automatic messages</button></div>` : ""}
        </form>
        ${stats}
    </section>`;
}

const formValues = (form) => Object.fromEntries(["enabled", ...KINDS.map(([key]) => key)].map((key) => [key, form.elements[key]?.checked === true]));

/** The gym switch saves at once: off in one tap, on only after the owner confirms members agreed. */
export function toggleWhatsAppAuto(input, onChange = () => {}) {
    const send = async (extra, done) => {
        try {
            whatsappAuto.data = (await apiClient.put("/api/gym-settings/whatsapp-auto", { ...formValues(input.form), ...extra }))?.data || whatsappAuto.data;
            toast(done);
        } catch (problem) {
            toast(problem.message || "The setting could not be saved.", "error");
        }
        onChange();
    };
    if (!input.checked) return send({ enabled: false }, "Automatic reminders are off.");
    input.checked = false; // stays off until confirmed
    openModal({
        title: "Turn on automatic reminders?",
        body: `<p class="confirm-copy">${escapeHTML(AUTO_CONFIRM_TEXT)}</p>`,
        footer: `<button class="button button-secondary" type="button" data-action="close-modal">Cancel</button><button class="button button-primary" type="button" data-auto-confirm>I confirm, turn on</button>`
    });
    document.querySelector("[data-auto-confirm]").addEventListener("click", (event) => {
        event.currentTarget.disabled = true;
        closeModal();
        send({ enabled: true, confirmed: true }, "Automatic reminders are on.");
    });
}

export async function saveWhatsAppAuto(form, onChange = () => {}) {
    const body = formValues(form);
    const error = form.querySelector("#whatsapp-auto-form-error");
    if (error) error.hidden = true;
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try {
        whatsappAuto.data = (await apiClient.put("/api/gym-settings/whatsapp-auto", body))?.data || whatsappAuto.data;
        toast(body.enabled ? "Automatic messages saved." : "Automatic messages are off.");
        onChange();
    } catch (problem) {
        if (error) { error.textContent = problem.message || "The settings could not be saved."; error.hidden = false; }
    } finally {
        if (submit?.isConnected) submit.disabled = false;
    }
}
