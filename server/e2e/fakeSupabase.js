// A stand-in for Supabase (Auth + PostgREST) so the real Gymffeine server can run in a browser
// test with no real project and no real data. Auth behaves like Supabase's: refresh tokens
// rotate, and a used token sent again after the reuse interval revokes the whole session.
// Every table is empty except the signed-in owner's demo gym and their Terms acceptance.
import http from "node:http";
import { randomBytes } from "node:crypto";

export const DEMO_EMAIL = "owner@demo.test";
export const DEMO_PASSWORD = "demo-password-1234";
const USER = { id: "00000000-0000-4000-8000-0000000000e1", email: DEMO_EMAIL };
const GYM = { id: "00000000-0000-4000-8000-0000000000e2", name: "Demo Gym", deletion_requested_at: null, deletion_scheduled_for: null };

const token = () => randomBytes(24).toString("base64url");

// Supabase's default reuse interval is 10 s; the test uses 1 s so it does not have to wait.
export async function startFakeSupabase({ reuseIntervalMs = 1000 } = {}) {
    const accessTokens = new Set();
    // refresh token -> { session, usedAt }
    const refreshTokens = new Map();
    const revokedSessions = new Set();
    const log = [];
    // How long Auth takes to answer (ms), so a test can see what the app shows meanwhile.
    let authDelayMs = 0;

    function issue(session) {
        const access = token();
        const refresh = token();
        accessTokens.add(access);
        refreshTokens.set(refresh, { session, usedAt: 0 });
        return { access_token: access, refresh_token: refresh, token_type: "bearer", expires_in: 3600, user: USER };
    }

    const send = (response, status, body, headers = {}) => {
        response.writeHead(status, { "Content-Type": "application/json", ...headers });
        response.end(body === undefined ? "" : JSON.stringify(body));
    };

    function auth(request, response, url, body) {
        const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.authorization || "")?.[1];
        if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
            if (body.email !== DEMO_EMAIL || body.password !== DEMO_PASSWORD) return send(response, 400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
            log.push("login");
            return send(response, 200, issue(token()));
        }
        if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
            const entry = refreshTokens.get(body.refresh_token);
            if (!entry || revokedSessions.has(entry.session)) {
                log.push("refresh:not_found");
                return send(response, 400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token: Refresh Token Not Found" });
            }
            if (entry.usedAt && Date.now() - entry.usedAt > reuseIntervalMs) {
                revokedSessions.add(entry.session);
                log.push("refresh:reused");
                return send(response, 400, { error_code: "refresh_token_already_used", msg: "Invalid Refresh Token: Already Used" });
            }
            entry.usedAt = entry.usedAt || Date.now();
            log.push("refresh:ok");
            return send(response, 200, issue(entry.session));
        }
        if (url.pathname === "/auth/v1/user") {
            if (!bearer || !accessTokens.has(bearer)) return send(response, 401, { error_code: "bad_jwt", msg: "invalid JWT" });
            return send(response, 200, USER);
        }
        if (url.pathname === "/auth/v1/logout") {
            accessTokens.delete(bearer);
            log.push("logout");
            return send(response, 204);
        }
        return send(response, 404, { msg: "not found" });
    }

    function rest(request, response, url) {
        const table = url.pathname.replace(/^\/rest\/v1\//, "");
        // Sign-in and refresh limits (migration 028): always the first attempt.
        if (table === "rpc/gympulse_rate_limit_hit") return send(response, 200, [{ hits: 1, reset_at: new Date(Date.now() + 900000).toISOString() }]);
        let rows = [];
        if (table === "gym_users") rows = [{ gym_id: GYM.id, user_id: USER.id, role: "owner", gyms: GYM }];
        if (table === "gyms") rows = [GYM];
        if (table === "terms_acceptances") {
            const version = (url.searchParams.get("terms_version") || "").replace(/^eq\./, "");
            rows = [{ user_id: USER.id, terms_version: version, accepted_at: "2026-11-01T00:00:00Z" }];
        }
        const headers = { "Content-Range": rows.length ? `0-${rows.length - 1}/${rows.length}` : "*/0" };
        if (request.method === "HEAD") return send(response, 200, undefined, headers);
        if (/vnd\.pgrst\.object/.test(request.headers.accept || "")) {
            return rows.length ? send(response, 200, rows[0], headers) : send(response, 406, { code: "PGRST116", message: "No rows" });
        }
        return send(response, request.method === "POST" ? 201 : 200, rows, headers);
    }

    const server = http.createServer((request, response) => {
        let raw = "";
        request.on("data", (chunk) => { raw += chunk; });
        request.on("end", () => {
            const url = new URL(request.url, "http://fake");
            let body = {};
            try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
            if (url.pathname.startsWith("/auth/v1/")) return setTimeout(() => auth(request, response, url, body), authDelayMs);
            if (url.pathname.startsWith("/rest/v1/")) return rest(request, response, url);
            if (url.pathname.startsWith("/storage/v1/")) return send(response, 200, []);
            return send(response, 404, { message: "not found" });
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return {
        url: `http://127.0.0.1:${server.address().port}`,
        log,
        reuseIntervalMs,
        // Signed out everywhere (password changed, session revoked): every token stops working.
        setAuthDelay(ms) {
            authDelayMs = ms;
        },
        revokeAll() {
            accessTokens.clear();
            for (const entry of refreshTokens.values()) revokedSessions.add(entry.session);
        },
        close: () => new Promise((resolve) => server.close(resolve))
    };
}
