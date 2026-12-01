export function resolveApiOrigin(
    location = globalThis.window?.location,
    configuredBase = globalThis.window?.GYMPULSE_API_BASE || globalThis.document?.querySelector('meta[name="api-base"]')?.content
) {
    if (configuredBase?.trim()) {
        return new URL(configuredBase.trim(), location?.origin || "http://localhost:3001").origin;
    }
    if (!location?.origin) return "http://localhost:3001";
    return location.origin;
}

export const API_BASE_URL = resolveApiOrigin();

// The access token lives only in memory. The refresh token is kept by the server in an
// HttpOnly cookie that page scripts cannot read; it is sent automatically to /api/auth.
let accessToken = "";
// When the access token runs out (ms), so a reopened app can refresh before using it.
let sessionExpiresAt = 0;
let refreshTimer;
let refreshPromise;
let unauthorizedHandler = () => {};
// Older versions stored the refresh token here; it is removed whenever the session changes.
const LEGACY_REFRESH_TOKEN_KEY = "gympulse.refresh-token";

function removeLegacyRefreshToken() {
    try {
        globalThis.sessionStorage?.removeItem(LEGACY_REFRESH_TOKEN_KEY);
    } catch {
        // Storage can be blocked; there is nothing to remove then.
    }
}

function isAuthEndpoint(path) {
    try {
        const pathname = new URL(path, `${API_BASE_URL.replace(/\/$/, "")}/`).pathname;
        return pathname === "/api/auth/login" || pathname === "/api/auth/refresh";
    } catch {
        return false;
    }
}

// status 401: the saved session is gone (revoked, expired, signed out). Anything else (0 = no
// network, 5xx = the server is down or still waking up) is temporary, and never signs out.
// code/reason: the server's word for why (no_session, or session_rejected and Supabase's reason).
class SessionError extends Error {
    constructor(message, status, { code = "", reason = "" } = {}) {
        super(message);
        this.status = status;
        this.code = code;
        this.reason = reason;
    }
}

// Why the last refresh was refused, for the sign-in screen's report ({ code, reason }).
let lastRejection = { code: "", reason: "" };
export function lastSessionRejection() {
    return { ...lastRejection };
}

const SHORT_CODE = /^[a-z_]{1,60}$/;

/** True for a refresh failure worth retrying: the session itself may still be fine. */
export function isSessionRetryable(error) {
    return error instanceof SessionError && error.status !== 401;
}

// Long, because giving up early is what loses a session: a sleeping server (Render's free plan
// takes up to a minute to wake) can still swap the refresh token after the page stopped
// listening, and the old one is then refused. Better to wait for the answer.
const REFRESH_TIMEOUT_MS = 120000;
// Between retries while the server wakes up or the connection is down.
export const RESTORE_RETRY_DELAYS_MS = [2000, 4000, 8000, 15000, 30000];
// One refresh at a time across every tab and the installed app (they share the cookie): a
// second one waits, then sends the token the first one just received.
const REFRESH_LOCK = "gympulse-auth-refresh";

async function requestNewSession() {
    let response;
    try {
        response = await fetch(new URL("/api/auth/refresh", `${API_BASE_URL.replace(/\/$/, "")}/`), {
            method: "POST",
            credentials: "same-origin",
            cache: "no-store",
            ...(typeof AbortSignal?.timeout === "function" ? { signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS) } : {})
        });
    } catch {
        throw new SessionError("Gymffeine could not reach the server to restore your session.", 0);
    }
    const payload = await response.json().catch(() => null);
    if (response.ok && payload?.data?.access_token) {
        setAuthSession(payload.data);
        return payload.data;
    }
    // Only our server saying 401 ends the session. A 401 or 200 without our JSON (a proxy, a
    // captive Wi-Fi page, a server still waking up) is treated like no network: try again.
    if (response.status === 401 && payload?.status === "error") {
        clearAuthSession();
        lastRejection = {
            code: SHORT_CODE.test(payload.code || "") ? payload.code : "",
            reason: SHORT_CODE.test(payload.reason || "") ? payload.reason : ""
        };
        throw new SessionError(payload.message || "Your session has expired. Sign in again.", 401, lastRejection);
    }
    const status = response.ok || response.status === 401 ? 502 : response.status;
    throw new SessionError(payload?.message || "Gymffeine could not restore your session yet.", status);
}

// Exchanges the refresh cookie for a new access token. Callers in this page share one request.
async function refreshSession() {
    if (refreshPromise) return refreshPromise;
    const locks = globalThis.navigator?.locks;
    refreshPromise = typeof locks?.request === "function"
        ? locks.request(REFRESH_LOCK, requestNewSession)
        : requestNewSession();
    try {
        return await refreshPromise;
    } finally {
        refreshPromise = null;
    }
}

function scheduleRefresh(delayMs) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
        refreshSession().catch((error) => {
            // Only a rejected session signs out; an outage tries again shortly.
            if (isSessionRetryable(error)) scheduleRefresh(30000);
            else unauthorizedHandler("session_rejected_in_background");
        });
    }, delayMs);
    refreshTimer.unref?.();
}

export function setAuthSession(session) {
    removeLegacyRefreshToken();
    accessToken = session?.access_token || "";
    clearTimeout(refreshTimer);
    sessionExpiresAt = 0;
    if (accessToken && Number.isFinite(session?.expires_in)) {
        sessionExpiresAt = Date.now() + session.expires_in * 1000;
        scheduleRefresh(Math.max(1000, (session.expires_in - 60) * 1000));
    }
    sessionListener(accessToken && sessionExpiresAt ? { accessToken, expiresAt: sessionExpiresAt } : null);
}

let sessionListener = () => {};
/** listener({ accessToken, expiresAt }) on every new token, listener(null) when it is cleared. */
export function onSessionChange(listener) {
    sessionListener = typeof listener === "function" ? listener : () => {};
}

/** When the current access token runs out (ms since 1970), or 0 without one. */
export function sessionExpiry() {
    return accessToken ? sessionExpiresAt : 0;
}

/**
 * Refreshes now if the access token has run out or is about to (a phone pauses timers while
 * the app is in the background). Call when the app comes back into view.
 */
export async function ensureFreshSession({ withinMs = 2 * 60 * 1000 } = {}) {
    if (!accessToken || !sessionExpiresAt) return null;
    if (sessionExpiresAt - Date.now() > withinMs) return null;
    return refreshSession();
}

/** Forgets the in-memory session. The server clears the refresh cookie on logout. */
export function clearAuthSession() {
    cache.clear();
    accessToken = "";
    sessionExpiresAt = 0;
    clearTimeout(refreshTimer);
    removeLegacyRefreshToken();
    sessionListener(null);
}

/**
 * Restores the session after a page load from the refresh cookie.
 * Resolves to null when there is no saved session, and throws for other failures.
 */
export async function restoreAuthSession() {
    removeLegacyRefreshToken();
    lastRejection = { code: "", reason: "" };
    try {
        return await refreshSession();
    } catch (error) {
        if (error instanceof SessionError && error.status === 401) return null;
        throw error;
    }
}

// While the session is being restored on app open, API requests wait for it instead of going
// out without a token (the app's screens can be drawn from the saved note meanwhile).
let sessionRestoring = null;

/**
 * Restores the session on app open, waiting out a sleeping server or a dropped connection:
 * onWaiting(attempt, error) is called before each retry (show "Connecting…"). Resolves to the
 * session, or null when there is no saved session. Only gives up after maxAttempts.
 * After SLOW_MS the page shows "Waking up the server…" until it is done.
 */
export function restoreAuthSessionWithRetry({
    onWaiting = () => {},
    delays = RESTORE_RETRY_DELAYS_MS,
    maxAttempts = Infinity,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
} = {}) {
    let slow = false;
    const slowTimer = setTimeout(() => { slow = true; markSlow(1); }, SLOW_MS);
    slowTimer.unref?.();
    const restoring = (async () => {
        for (let attempt = 1; ; attempt += 1) {
            try {
                return await restoreAuthSession();
            } catch (error) {
                if (!isSessionRetryable(error) || attempt >= maxAttempts) throw error;
                onWaiting(attempt, error);
                await sleep(delays[Math.min(attempt - 1, delays.length - 1)]);
            }
        }
    })();
    const done = restoring.finally(() => {
        clearTimeout(slowTimer);
        if (slow) markSlow(-1);
        if (sessionRestoring === done) sessionRestoring = null;
    });
    sessionRestoring = done;
    return done;
}

/**
 * handler(reason): called when Supabase refused the session while the app was in use, with
 * "session_rejected_in_use" (a request's refresh) or "session_rejected_in_background" (the timer).
 */
export function setUnauthorizedHandler(handler) {
    unauthorizedHandler = typeof handler === "function" ? handler : () => {};
}

// While any request has been waiting more than SLOW_MS (a sleeping server waking up), the page gets
// data-server-slow, which shows "Waking up the server…". It goes away when the request ends.
// 4 s: a normal open never shows it, only a server that is really waking up.
const SLOW_MS = 4000;
let slowRequests = 0;
function markSlow(delta) {
    slowRequests = Math.max(0, slowRequests + delta);
    globalThis.document?.documentElement?.toggleAttribute?.("data-server-slow", slowRequests > 0);
}

// Sign-in, refresh, sign-out and error reports never wait for a restore.
function waitsForRestore(url) {
    return url.origin === new URL(API_BASE_URL).origin
        && !url.pathname.startsWith("/api/auth/")
        && !url.pathname.startsWith("/api/client-errors");
}

// GET answers are shared and reused for CACHE_MS: callers asking for the same URL while one request
// is in flight share it, and a page view within 30 s of the last one reuses the answer. Any
// successful change (POST, PUT, DELETE: a payment, renewal, check-in) forgets every saved answer, so the
// next read is fresh. Pollers pass { fresh: true } to always ask the server.
const CACHE_MS = 30000;
const cache = new Map();
const copy = (payload) => (payload && typeof structuredClone === "function" ? structuredClone(payload) : payload);
export function clearApiCache() {
    cache.clear();
}

export const apiClient = {
    async request(path, { method = "GET", body, params = {}, headers = {}, timeoutMs = 15000, responseType = "json" } = {}) {
        const url = new URL(path, `${API_BASE_URL.replace(/\/$/, "")}/`);
        for (const [key, value] of Object.entries(params)) {
            if (value === undefined || value === null || value === "") continue;
            url.searchParams.set(key, String(value));
        }
        if (sessionRestoring && waitsForRestore(url)) await sessionRestoring.catch(() => null);

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        let slow = false;
        const slowTimer = setTimeout(() => { slow = true; markSlow(1); }, SLOW_MS);

        const rawBody = typeof Blob !== "undefined" && body instanceof Blob;
        const send = async (retry = false) => {
            const response = await fetch(url, {
                method,
                headers: {
                    ...(!rawBody ? { "Content-Type": "application/json" } : {}),
                    ...(accessToken && url.origin === new URL(API_BASE_URL).origin ? { Authorization: `Bearer ${accessToken}` } : {}),
                    ...headers
                },
                body: body === undefined ? undefined : rawBody ? body : JSON.stringify(body),
                signal: controller.signal
            });

            const contentType = response.headers.get("content-type") || "";
            // A file download (for example the gym's Excel export): the bytes and the file name.
            if (responseType === "blob" && response.ok) {
                const disposition = response.headers.get("content-disposition") || "";
                return { blob: await response.blob(), filename: /filename="([^"]+)"/.exec(disposition)?.[1] || "" };
            }
            const payload = contentType.includes("application/json") ? await response.json() : {};
            if (response.status === 401 && url.origin === new URL(API_BASE_URL).origin
                && !retry && accessToken && !isAuthEndpoint(path)) {
                try {
                    await refreshSession();
                    return send(true);
                } catch (error) {
                    // A rejected session signs out. No network or a sleeping server does not: the
                    // request simply fails this time, and the session is still there for the next.
                    if (!isSessionRetryable(error)) {
                        clearAuthSession();
                        unauthorizedHandler("session_rejected_in_use");
                    }
                    throw error;
                }
            }
            if (!response.ok) {
                const message = payload?.message || payload?.error || `The API request failed with status ${response.status}.`;
                // The server already knows about these, so the error reporter skips them.
                // details: the rest of the reply, e.g. which member a duplicate phone belongs to.
                throw Object.assign(new Error(message), { status: response.status, isApiError: true, details: payload || {}, ...(typeof payload?.code === "string" ? { code: payload.code } : {}) });
            }
            return payload;
        };
        try {
            const payload = await send();
            if (method !== "GET") cache.clear();
            return payload;
        } catch (error) {
            if (error?.name === "AbortError") {
                throw new Error("The API request timed out. Please try again.");
            }
            if (error instanceof Error) {
                throw error;
            }
            throw new Error("The API request could not be completed.");
        } finally {
            clearTimeout(timeout);
            clearTimeout(slowTimer);
            if (slow) markSlow(-1);
        }
    },

    get(path, options = {}) {
        if (options.fresh || options.responseType === "blob" || isAuthEndpoint(path) || path.startsWith("/api/client-errors")) {
            return this.request(path, { ...options, method: "GET" });
        }
        const key = `${path}${JSON.stringify(options.params || {})}`;
        const hit = cache.get(key);
        if (hit && Date.now() - hit.at < CACHE_MS) return hit.promise.then(copy);
        const entry = { at: Date.now(), promise: this.request(path, { ...options, method: "GET" }) };
        cache.set(key, entry);
        // A failed read is never reused: the next caller asks again.
        entry.promise.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
        return entry.promise.then(copy);
    },

    post(path, body, options = {}) {
        return this.request(path, { ...options, method: "POST", body });
    },

    put(path, body, options = {}) {
        return this.request(path, { ...options, method: "PUT", body });
    },

    delete(path, options = {}) {
        return this.request(path, { ...options, method: "DELETE" });
    }
};
