// A note that this browser is signed in, so a reopened app can draw its screens at once while
// the session is restored from the HttpOnly cookie (which can take a minute while the server
// wakes up). It holds no token and no email: only the user id (for the saved workspace) and
// what the app shows about the gym. "Keep me signed in" keeps it in localStorage, like the
// cookie; unticked, it is in sessionStorage and goes when the browser session ends.
const HINT_KEY = "gympulse.session-hint";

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

/** Saves the note from a session the server just gave (sign-in or restore). */
export function saveSessionHint(session, { local, session: perSession } = stores()) {
    if (!session?.user?.id || !session.gym?.id) return;
    const gym = session.gym;
    const hint = {
        userId: session.user.id,
        gym: {
            id: gym.id,
            name: String(gym.name || ""),
            role: gym.role || "owner",
            is_demo: gym.is_demo === true,
            ...(gym.language ? { language: gym.language } : {}),
            ...(gym.date_format ? { date_format: gym.date_format } : {})
        }
    };
    const keep = session.persistent === false ? perSession : local;
    const other = keep === local ? perSession : local;
    try {
        keep?.setItem(HINT_KEY, JSON.stringify(hint));
        other?.removeItem(HINT_KEY);
    } catch {
        // Storage can be full or blocked; the app then simply shows "Connecting…" on open.
    }
}

/** The saved note and where it was kept ("local" or "session"), or null. */
export function readSessionHint({ local, session } = stores()) {
    for (const [kept, storage] of [["local", local], ["session", session]]) {
        try {
            const hint = JSON.parse(storage?.getItem(HINT_KEY) || "null");
            if (hint?.userId && hint.gym?.id && typeof hint.gym.name === "string") return { ...hint, kept };
        } catch {
            // A damaged note is ignored.
        }
    }
    return null;
}

/** Forgets the note (sign out, or the session was refused). */
export function clearSessionHint({ local, session } = stores()) {
    for (const storage of [local, session]) {
        try {
            storage?.removeItem(HINT_KEY);
        } catch {
            // Nothing to remove when storage is blocked.
        }
    }
}
