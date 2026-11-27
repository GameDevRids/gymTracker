// Staying signed in on the installed app: only Supabase refusing the refresh token (or Sign out)
// sends the owner to Sign in. No network, a 5xx, a sleeping Render server or an odd reply never
// does; an expired access token is refreshed once and the request retried; one refresh runs at a
// time; and every trip to Sign in is recorded with its reason.
import test, { after, afterEach, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import express from "express";
import {
    apiClient,
    clearAuthSession,
    lastSessionRejection,
    restoreAuthSession,
    restoreAuthSessionWithRetry,
    setAuthSession,
    setUnauthorizedHandler
} from "../../assets/js/api/apiClient.js";
import { clearSessionHint, readLastSignIn, readSessionHint, saveLastSignIn, saveSessionHint, saveSessionToken, savedSession } from "../../assets/js/sessionHint.js";
import { authCheckLines } from "../../assets/js/modules/authCheck.js";
import { refresh } from "../services/authService.js";
import { createAuthRouter } from "../routes/auth.js";
import { createClientErrorsRouter } from "../routes/clientErrors.js";
import { requireAuth } from "../middleware/requireAuth.js";

const originalFetch = globalThis.fetch;
let signOuts;
let requests;

const jsonResponse = (status, value) => ({ status, ok: status >= 200 && status < 300, headers: { get: () => "application/json" }, json: async () => value });
// What a proxy, a captive Wi-Fi page or a waking server may answer instead of our JSON.
const htmlResponse = (status) => ({ status, ok: status >= 200 && status < 300, headers: { get: () => "text/html" }, json: async () => { throw new SyntaxError("Unexpected token <"); } });
const restored = (token = "restored") => jsonResponse(200, { status: "success", data: { access_token: token, expires_in: 3600, user: { id: "u1" }, gym: { id: "g1", name: "Gym A" } } });
const rejected = (reason = "refresh_token_already_used") => jsonResponse(401, { status: "error", code: "session_rejected", reason, message: "Your session has expired. Sign in again." });

/** Answers /api/auth/refresh from `refreshAnswers` in turn (the last one repeats); the API with `api`. */
function serve(refreshAnswers, api = () => jsonResponse(200, { status: "success" })) {
    const answers = [...refreshAnswers];
    globalThis.fetch = async (url, options = {}) => {
        const path = new URL(url).pathname;
        requests.push({ path, authorization: options.headers?.Authorization || "" });
        const answer = path === "/api/auth/refresh" ? (answers.length > 1 ? answers.shift() : answers[0]) : api;
        const result = typeof answer === "function" ? answer() : answer;
        if (result instanceof Error) throw result;
        return result;
    };
}

const noWait = { sleep: async () => {} };

beforeEach(() => {
    signOuts = [];
    requests = [];
    setUnauthorizedHandler((reason) => signOuts.push(reason));
});

afterEach(() => {
    clearAuthSession();
    setUnauthorizedHandler(() => {});
    globalThis.fetch = originalFetch;
});

// ---------- App open ----------

test("a network error on app open keeps the owner signed in: it retries until the server answers", async () => {
    serve([new TypeError("Failed to fetch"), new TypeError("Failed to fetch"), restored()]);
    const waits = [];
    const session = await restoreAuthSessionWithRetry({ ...noWait, onWaiting: (attempt) => waits.push(attempt) });
    assert.equal(session.access_token, "restored");
    assert.deepEqual(waits, [1, 2]);
    assert.deepEqual(signOuts, []);
});

test("a 5xx or a waking server on app open keeps the owner signed in, including replies that are not ours", async () => {
    // 502/503 from Render while it wakes, a 200 HTML page, and a 401 that is not our server's JSON.
    serve([jsonResponse(503, { status: "error", message: "Authentication service is unavailable." }), htmlResponse(502), htmlResponse(200), htmlResponse(401), restored()]);
    const session = await restoreAuthSessionWithRetry(noWait);
    assert.equal(session.access_token, "restored");
    assert.equal(requests.filter((request) => request.path === "/api/auth/refresh").length, 5);
    assert.deepEqual(signOuts, []);
});

test("requests made while the session restores wait for it, then carry the restored token", async () => {
    let answerRefresh;
    serve([() => new Promise((resolve) => { answerRefresh = resolve; })]);
    const restoring = restoreAuthSessionWithRetry(noWait);
    const loading = apiClient.get("/api/members");
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(requests.map((request) => request.path), ["/api/auth/refresh"], "the members request must wait");
    answerRefresh(restored("fresh"));
    await restoring;
    await loading;
    assert.deepEqual(requests.at(-1), { path: "/api/members", authorization: "Bearer fresh" });
});

test("an invalid refresh token on app open goes to Sign in, with Supabase's reason recorded", async () => {
    serve([rejected("refresh_token_already_used")]);
    const waits = [];
    assert.equal(await restoreAuthSessionWithRetry({ ...noWait, onWaiting: () => waits.push(1) }), null);
    assert.deepEqual(waits, [], "a refused session is not retried");
    assert.deepEqual(lastSessionRejection(), { code: "session_rejected", reason: "refresh_token_already_used" });

    serve([jsonResponse(401, { status: "error", code: "no_session", message: "No saved session. Sign in again." })]);
    assert.equal(await restoreAuthSession(), null);
    assert.equal(lastSessionRejection().code, "no_session");
});

// ---------- While the app is open ----------

test("an expired access token is refreshed once and the request retried; parallel 401s share that refresh", async () => {
    setAuthSession({ access_token: "expired", expires_in: 3600 });
    serve([restored("renewed")], () => (requests.at(-1).authorization === "Bearer renewed"
        ? jsonResponse(200, { status: "success" })
        : jsonResponse(401, { status: "error", message: "Access token is invalid or expired." })));
    await Promise.all([apiClient.get("/api/members"), apiClient.get("/api/plans"), apiClient.get("/api/summary")]);
    assert.equal(requests.filter((request) => request.path === "/api/auth/refresh").length, 1);
    assert.equal(requests.filter((request) => request.authorization === "Bearer renewed").length, 3);
    assert.deepEqual(signOuts, []);
});

test("a 401 whose refresh fails only for a network error or 5xx keeps the owner signed in", async () => {
    for (const failure of [new TypeError("Failed to fetch"), jsonResponse(503, { status: "error", message: "Authentication service is unavailable." })]) {
        setAuthSession({ access_token: "expired", expires_in: 3600 });
        serve([failure], () => jsonResponse(401, { status: "error", message: "Access token is invalid or expired." }));
        await assert.rejects(apiClient.get("/api/members"));
    }
    assert.deepEqual(signOuts, []);
});

test("a 401 whose refresh is refused goes to Sign in, marked as happening in use", async () => {
    setAuthSession({ access_token: "expired", expires_in: 3600 });
    serve([rejected("session_expired")], () => jsonResponse(401, { status: "error", message: "Access token is invalid or expired." }));
    await assert.rejects(apiClient.get("/api/members"), /expired/);
    assert.deepEqual(signOuts, ["session_rejected_in_use"]);
    assert.equal(lastSessionRejection().reason, "session_expired");
});

test("refreshes take a lock shared by every tab and the installed app", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const names = [];
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { locks: { request: async (name, callback) => { names.push(name); return callback(); } } }
    });
    try {
        serve([restored()]);
        await restoreAuthSession();
        assert.deepEqual(names, ["gympulse-auth-refresh"]);
    } finally {
        Object.defineProperty(globalThis, "navigator", original);
    }
});

test("signing out clears the session: no token on later requests and no saved note", async () => {
    const storage = fakeStorages();
    serve([restored("live")]);
    await restoreAuthSession();
    saveSessionHint({ user: { id: "u1" }, gym: { id: "g1", name: "Gym A" }, persistent: true }, storage);
    clearAuthSession();
    clearSessionHint(storage);
    await apiClient.get("/api/members");
    assert.equal(requests.at(-1).authorization, "");
    assert.equal(readSessionHint(storage), null);
});

// ---------- The saved note ----------

function fakeStorage() {
    const values = new Map();
    return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
}
const fakeStorages = () => ({ local: fakeStorage(), session: fakeStorage() });

const ACCESS = "access-token-value-0000000001";

test("the saved note follows Keep me signed in: localStorage when ticked, sessionStorage when not", () => {
    const storage = fakeStorages();
    const session = { access_token: ACCESS, expires_in: 3600, user: { id: "u1", email: "owner@example.test" }, gym: { id: "g1", name: "Gym A", role: "owner", language: "hi" } };
    saveSessionHint({ ...session, persistent: true }, storage, 1000);
    const hint = readSessionHint(storage);
    assert.deepEqual([hint.kept, hint.remember, hint.gym.name, hint.accessToken, hint.expiresAt], ["local", true, "Gym A", ACCESS, 1000 + 3600 * 1000]);
    assert.equal(storage.session.values.size, 0);

    saveSessionHint({ ...session, persistent: false }, storage);
    assert.deepEqual([readSessionHint(storage).kept, readSessionHint(storage).remember], ["session", false]);
    assert.equal(storage.local.values.size, 0, "unticked: nothing left in localStorage");
});

test("the note never holds the refresh token or the email", () => {
    const storage = fakeStorages();
    saveSessionHint({ access_token: ACCESS, refresh_token: "refresh-token-value-000000001", expires_in: 3600, user: { id: "u1", email: "owner@example.test" }, gym: { id: "g1", name: "Gym A" } }, storage);
    assert.doesNotMatch([...storage.local.values.values()].join(""), /refresh-token-value|owner@example/);
});

test("reopening uses the saved access token only while it has more than 2 minutes left", () => {
    const hint = { userId: "u1", gym: { id: "g1", name: "Gym A" }, remember: true, accessToken: ACCESS, expiresAt: 10 * 60 * 1000 };
    assert.deepEqual(savedSession(hint, 0), { access_token: ACCESS, expires_in: 600, user: { id: "u1" }, gym: hint.gym, persistent: true });
    assert.equal(savedSession(hint, 8 * 60 * 1000 + 1), null, "nearly expired: restore from the cookie instead");
    assert.equal(savedSession({ ...hint, accessToken: undefined }, 0), null);
    assert.equal(savedSession(null, 0), null);
});

test("a refreshed token replaces the saved one where the note is, and clearing the session drops it", () => {
    const storage = fakeStorages();
    saveSessionHint({ access_token: ACCESS, expires_in: 3600, user: { id: "u1" }, gym: { id: "g1", name: "Gym A" }, persistent: false }, storage);
    saveSessionToken({ accessToken: "access-token-value-0000000002", expiresAt: 5 }, storage);
    assert.deepEqual([readSessionHint(storage).kept, readSessionHint(storage).accessToken], ["session", "access-token-value-0000000002"]);
    saveSessionToken(null, storage);
    assert.equal(readSessionHint(storage).accessToken, undefined);
    assert.equal(readSessionHint(storage).gym.name, "Gym A", "the rest of the note stays");
});

test("the API client reports every new token and the cleared session", async () => {
    const seen = [];
    const { onSessionChange } = await import("../../assets/js/api/apiClient.js");
    onSessionChange((token) => seen.push(token && token.accessToken));
    setAuthSession({ access_token: ACCESS, expires_in: 3600 });
    clearAuthSession();
    onSessionChange(() => {});
    assert.deepEqual(seen, [ACCESS, null]);
});

test("#auth-check says where the session is, whether remember is on, when it expires and why Sign in was last shown", () => {
    const storage = fakeStorages();
    saveLastSignIn({ reason: "session_rejected_on_open", detail: "refresh_token_already_used" }, storage, Date.UTC(2026, 10, 27, 6, 0));
    const lines = Object.fromEntries(authCheckLines({
        hint: { kept: "local", remember: true, userId: "u1", gym: { id: "g1", name: "Gym A" }, accessToken: ACCESS, expiresAt: 3_600_000 },
        lastSignIn: readLastSignIn(storage),
        expiry: 3_600_000,
        cookies: { refresh_cookie: true, remember_cookie: true },
        cacheName: "gympulse-shell-v37",
        now: 0
    }));
    assert.match(lines["Saved session"], /localStorage/);
    assert.equal(lines["Keep me signed in"], "On.");
    assert.match(lines["Sign-in cookie"], /Present, and kept for 60 days/);
    assert.match(lines["Session expires"], /in 60 minutes/);
    assert.match(lines["Last sent to Sign in"], /Supabase refused the saved session.*already been used/);
    assert.equal(JSON.stringify(lines).includes(ACCESS), false, "never the token");

    const none = Object.fromEntries(authCheckLines({ hint: null, lastSignIn: null, expiry: 0, cookies: { refresh_cookie: false, remember_cookie: false }, now: 0 }));
    assert.equal(none["Saved session"], "None found on this device.");
    assert.match(none["Sign-in cookie"], /^Missing/);
});

// ---------- Server: only Supabase refusing the token ends the session ----------

test("the server turns a Supabase outage into 503 and a refused token into 401 with its reason", async () => {
    process.env.SUPABASE_URL = "https://auth.example.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "server-only-test-key";
    const answer = (status, body) => { globalThis.fetch = async () => ({ ok: status < 300, status, json: async () => body }); };
    const client = {};
    try {
        answer(502, { message: "Bad gateway" });
        await assert.rejects(refresh("refresh-token-value-at-least-twenty", client), (error) => error.status === 503);
        answer(500, {});
        await assert.rejects(refresh("refresh-token-value-at-least-twenty", client), (error) => error.status === 503);
        answer(400, { error_code: "refresh_token_already_used", msg: "Invalid Refresh Token: Already Used" });
        await assert.rejects(refresh("refresh-token-value-at-least-twenty", client), (error) => error.status === 401 && error.reason === "refresh_token_already_used");
        answer(400, { error: "invalid_grant", error_description: "Invalid Refresh Token: Session Expired" });
        await assert.rejects(refresh("refresh-token-value-at-least-twenty", client), (error) => error.status === 401 && error.reason === "session_expired");
    } finally {
        globalThis.fetch = originalFetch;
    }
});

let server;
let baseUrl;
const behaviour = {};
before(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/auth", createAuthRouter({
        async refresh() {
            if (behaviour.refreshError) throw behaviour.refreshError;
            return { access_token: "a", refresh_token: "rotated-refresh-token-0000001", expires_in: 3600, user: { id: "u1" }, gym: null };
        }
    }));
    app.use("/api/client-errors", createClientErrorsRouter({ capture: () => {}, captureSignIn: (report) => behaviour.signIns.push(report) }));
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const postRefresh = () => originalFetch(`${baseUrl}/api/auth/refresh`, {
    method: "POST",
    headers: { Cookie: "gympulse_refresh=old-refresh-token-value-00000; gympulse_remember=1" }
});

test("when the gym lookup fails after Supabase rotated the token, the new token still reaches the cookie", async () => {
    behaviour.refreshError = Object.assign(new Error("Gym membership could not be loaded."), { status: 503, rotatedRefreshToken: "rotated-refresh-token-0000002" });
    const response = await postRefresh();
    assert.equal(response.status, 503);
    const cookie = response.headers.getSetCookie().find((header) => header.startsWith("gympulse_refresh="));
    assert.match(cookie, /^gympulse_refresh=rotated-refresh-token-0000002;.*Max-Age=5184000/);
});

test("a refused refresh answers 401 with code and reason, clears the cookie; success says whether it is kept", async () => {
    behaviour.refreshError = Object.assign(new Error("Your session has expired. Sign in again."), { status: 401, code: "session_rejected", reason: "refresh_token_not_found" });
    const refused = await postRefresh();
    assert.equal(refused.status, 401);
    assert.deepEqual(await refused.json(), { status: "error", message: "Your session has expired. Sign in again.", code: "session_rejected", reason: "refresh_token_not_found" });
    assert.match(refused.headers.getSetCookie().find((header) => header.startsWith("gympulse_refresh=")), /Max-Age=0/);

    delete behaviour.refreshError;
    const ok = await postRefresh();
    assert.equal((await ok.json()).data.persistent, true);
});

test("GET /api/auth/session-check says only whether the cookies are there", async () => {
    const check = (cookie) => originalFetch(`${baseUrl}/api/auth/session-check`, { headers: cookie ? { Cookie: cookie } : {} }).then((response) => response.json());
    assert.deepEqual((await check("gympulse_refresh=old-refresh-token-value-00000; gympulse_remember=1")).data, { refresh_cookie: true, remember_cookie: true });
    const none = await check("");
    assert.deepEqual(none.data, { refresh_cookie: false, remember_cookie: false });
    assert.doesNotMatch(JSON.stringify(none), /old-refresh-token/);
});

test("the API answers 503, not 401, when Supabase cannot check the token", async () => {
    const client = { auth: { getUser: async () => ({ data: { user: null }, error: Object.assign(new Error("fetch failed"), { name: "AuthRetryableFetchError", status: 0 }) }) } };
    const response = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await requireAuth({ client })({ get: () => "Bearer some-token" }, response, () => assert.fail("must not continue"));
    assert.equal(response.statusCode, 503);
});

test("every trip to Sign in can be recorded with fixed codes only", async () => {
    behaviour.signIns = [];
    const send = (body) => originalFetch(`${baseUrl}/api/client-errors/sign-in`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await send({ reason: "session_rejected_on_open", detail: "refresh_token_already_used", kept: "local", version: "1.0.0-beta.1" })).status, 204);
    // Free text, an unknown reason or extra fields (personal data) are dropped.
    await send({ reason: "session_rejected_on_open", detail: "owner@example.test" });
    await send({ reason: "anything" });
    await send({ reason: "signed_out", email: "owner@example.test" });
    assert.deepEqual(behaviour.signIns, [{ reason: "session_rejected_on_open", detail: "refresh_token_already_used", kept: "local", version: "1.0.0-beta.1" }]);
});

// ---------- The service worker ----------

test("the service worker's activate step only deletes old caches", () => {
    const worker = readFileSync(new URL("../../sw.js", import.meta.url), "utf8");
    const activate = /addEventListener\("activate"[\s\S]*?\n\}\);/.exec(worker)[0];
    assert.match(activate, /caches\.delete/);
    assert.doesNotMatch(worker, /localStorage|sessionStorage|indexedDB|cookieStore|document\.cookie|clearSiteData|Clear-Site-Data/);
});
