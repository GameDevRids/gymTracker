// A hidden page at #auth-check that says, in plain words, what this device keeps to stay signed
// in, so it can be checked on a phone. It works on the sign-in screen too. It never shows a
// token, an email or anything else personal: only yes/no, where, when, and reason codes.
import { readLastSignIn, readSessionHint } from "../sessionHint.js";
import { sessionExpiry } from "../api/apiClient.js";
import { APP_VERSION } from "../version.js";

const REASONS = {
    signed_out: "You tapped Sign out.",
    session_rejected_on_open: "When the app opened, Supabase refused the saved session (revoked, expired or already used).",
    saved_session_missing: "When the app opened, this phone no longer had its sign-in cookie.",
    session_rejected_in_use: "While the app was open, Supabase refused the session.",
    session_rejected_in_background: "While the app was in the background, Supabase refused the session.",
    restore_failed: "The saved session could not be restored because of an error in the app."
};
const DETAILS = {
    refresh_token_already_used: "the sign-in token had already been used (usually a lost cookie update or two refreshes at once)",
    refresh_token_not_found: "the sign-in token is unknown to Supabase (signed out elsewhere, or the password was changed)",
    session_expired: "the session reached its time limit in Supabase's settings",
    session_not_found: "the session no longer exists in Supabase",
    malformed_cookie: "the sign-in cookie was damaged"
};

const when = (ms) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms));

function minutesFromNow(ms, now) {
    const minutes = Math.round((ms - now) / 60000);
    if (minutes > 0) return `in ${minutes} minute${minutes === 1 ? "" : "s"}`;
    if (minutes === 0) return "now";
    return `${-minutes} minute${minutes === -1 ? "" : "s"} ago`;
}

/** The page's lines as [label, plain words]; cookies and cache are filled in by the caller. */
export function authCheckLines({ hint = readSessionHint(), lastSignIn = readLastSignIn(), expiry = sessionExpiry(), cookies, cacheName = "", now = Date.now() } = {}) {
    const lines = [];
    lines.push(["Saved session", hint
        ? `Found, in ${hint.kept === "local" ? "this phone's long-term storage (localStorage)" : "this visit's storage only (sessionStorage), which ends when the app closes"}.`
        : "None found on this device."]);
    lines.push(["Keep me signed in", hint ? (hint.remember ? "On." : "Off: you will be signed out when the app closes.") : "Unknown (not signed in)."]);
    if (cookies) {
        lines.push(["Sign-in cookie", cookies.refresh_cookie
            ? `Present${cookies.remember_cookie ? ", and kept for 60 days" : ", until the app closes"}.`
            : "Missing: the server will ask you to sign in when this session runs out."]);
    } else {
        lines.push(["Sign-in cookie", "Could not ask the server (offline?)."]);
    }
    const expiresAt = expiry || hint?.expiresAt || 0;
    lines.push(["Session expires", expiresAt
        ? `${when(expiresAt)} (${minutesFromNow(expiresAt, now)}). The app renews it by itself before then.`
        : "No active session on this page."]);
    lines.push(["Last sent to Sign in", lastSignIn
        ? `${when(lastSignIn.at)}: ${REASONS[lastSignIn.reason] || lastSignIn.reason}${lastSignIn.detail ? ` Supabase said ${DETAILS[lastSignIn.detail] || lastSignIn.detail}.` : ""}`
        : "Never, on this device (since this check was added)."]);
    lines.push(["App version", `${APP_VERSION}${cacheName ? `, ${cacheName}` : ""}`]);
    return lines;
}

const escape = (text) => String(text).replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]);

async function render() {
    let panel = document.querySelector("#auth-check");
    if (location.hash !== "#auth-check") {
        panel?.remove();
        return;
    }
    if (!panel) {
        panel = document.createElement("section");
        panel.id = "auth-check";
        panel.className = "auth-check-page";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-label", "Sign-in check");
        document.body.append(panel);
    }
    const [cookies, cacheName] = await Promise.all([
        fetch("/api/auth/session-check", { credentials: "same-origin", cache: "no-store" })
            .then((response) => (response.ok ? response.json() : null)).then((body) => body?.data || null).catch(() => null),
        globalThis.caches?.keys().then((keys) => keys.filter((key) => key.startsWith("gympulse-shell-")).join(", ")).catch(() => "") ?? ""
    ]);
    panel.innerHTML = `<h1>Sign-in check</h1>
        <dl>${authCheckLines({ cookies, cacheName }).map(([label, text]) => `<dt>${escape(label)}</dt><dd>${escape(text)}</dd>`).join("")}</dl>
        <p class="auth-check-note">No passwords, tokens or personal details are shown here.</p>
        <button class="button button-secondary" type="button" data-auth-check-close>Close</button>`;
    panel.querySelector("[data-auth-check-close]").addEventListener("click", () => {
        history.replaceState(null, "", location.pathname + location.search);
        panel.remove();
    });
}

/** Shows the page whenever the address ends in #auth-check. */
export function watchAuthCheck() {
    window.addEventListener("hashchange", () => { render(); });
    render();
}
