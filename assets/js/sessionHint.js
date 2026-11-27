// What this browser keeps so a reopened app starts signed in, without asking the server first.
//
// With "Keep me signed in" ticked it is in localStorage, like the 60-day refresh cookie;
// unticked, it is in sessionStorage and goes when the app or browser closes (as intended).
// It holds the remember choice, the user id (for the saved workspace), what the app shows about
// the gym, and the short-lived access token with its expiry. The refresh token is never here: it
// stays in the HttpOnly cookie that page scripts cannot read. No email or other personal data.
//
// Why the access token: every refresh swaps the refresh cookie for a new one. If the phone
// kills the app before the new cookie is saved, only the spent one is left, and Supabase revokes
// the session the next time it is sent. Reopening with a still-valid access token needs no
// refresh at all, so there is no cookie write to lose.
const HINT_KEY = "gympulse.session-hint";
// The last time the app sent this device to Sign in, and why (shown on #auth-check).
const LAST_SIGN_IN_KEY = "gympulse.auth.last-sign-in";
const TOKEN = /^[\w.-]{20,4096}$/;

function stores() {
    const read = (name) => {
        try {
            return globalThis[name] || null;
        } catch {
            return null;
        }
    };
    return { local: read("localStorage"), session: read("sessionStorage") };
}

function write(storage, key, value) {
    try {
        storage?.setItem(key, JSON.stringify(value));
    } catch {
        // Storage can be full or blocked; the app then restores from the cookie on open.
    }
}

function remove(storage, key) {
    try {
        storage?.removeItem(key);
    } catch {
        // Nothing to remove when storage is blocked.
    }
}

function tokenFields(accessToken, expiresAt) {
    return TOKEN.test(accessToken || "") && Number.isFinite(expiresAt) ? { accessToken, expiresAt } : {};
}

/**
 * Saves the note from a session the server just gave (sign-in, restore, or reopening with the
 * saved token). session.persistent is the "Keep me signed in" choice.
 */
export function saveSessionHint(session, { local, session: perSession } = stores(), now = Date.now()) {
    if (!session?.user?.id || !session.gym?.id) return;
    const gym = session.gym;
    const remember = session.persistent !== false;
    const expiresAt = Number.isFinite(session.expires_in) ? now + session.expires_in * 1000 : NaN;
    const hint = {
        remember,
        userId: session.user.id,
        gym: {
            id: gym.id,
            name: String(gym.name || ""),
            role: gym.role || "owner",
            is_demo: gym.is_demo === true,
            ...(gym.language ? { language: gym.language } : {}),
            ...(gym.date_format ? { date_format: gym.date_format } : {})
        },
        ...tokenFields(session.access_token, expiresAt)
    };
    const keep = remember ? local : perSession;
    write(keep, HINT_KEY, hint);
    remove(keep === local ? perSession : local, HINT_KEY);
}

/** The saved note and where it was kept ("local" or "session"), or null. */
export function readSessionHint({ local, session } = stores()) {
    for (const [kept, storage] of [["local", local], ["session", session]]) {
        try {
            const hint = JSON.parse(storage?.getItem(HINT_KEY) || "null");
            if (hint?.userId && hint.gym?.id && typeof hint.gym.name === "string") {
                return { ...hint, remember: hint.remember ?? kept === "local", kept };
            }
        } catch {
            // A damaged note is ignored.
        }
    }
    return null;
}

/** Keeps the saved access token in step after a refresh (null: forget it, keep the rest). */
export function saveSessionToken(token, storage = stores()) {
    const hint = readSessionHint(storage);
    if (!hint) return;
    const { kept, accessToken: _old, expiresAt: _oldExpiry, ...rest } = hint;
    write(storage[kept], HINT_KEY, { ...rest, ...(token ? tokenFields(token.accessToken, token.expiresAt) : {}) });
}

/**
 * The session to start with on app open, from the saved note, when its access token is still
 * good for more than minValidMs. Otherwise null, and the app restores from the cookie.
 */
export function savedSession(hint, now = Date.now(), minValidMs = 2 * 60 * 1000) {
    if (!hint?.accessToken || !Number.isFinite(hint.expiresAt) || hint.expiresAt - now <= minValidMs) return null;
    return {
        access_token: hint.accessToken,
        expires_in: Math.floor((hint.expiresAt - now) / 1000),
        user: { id: hint.userId },
        gym: hint.gym,
        persistent: hint.remember
    };
}

/** Forgets the note (sign out, or the session was refused). */
export function clearSessionHint({ local, session } = stores()) {
    remove(local, HINT_KEY);
    remove(session, HINT_KEY);
}

/** Remembers why the app last sent this device to Sign in (codes and a time only). */
export function saveLastSignIn({ reason, detail = "" }, { local } = stores(), now = Date.now()) {
    write(local, LAST_SIGN_IN_KEY, { reason, ...(/^[a-z_]{1,60}$/.test(detail) ? { detail } : {}), at: now });
}

export function readLastSignIn({ local } = stores()) {
    try {
        const value = JSON.parse(local?.getItem(LAST_SIGN_IN_KEY) || "null");
        return value?.reason ? value : null;
    } catch {
        return null;
    }
}
