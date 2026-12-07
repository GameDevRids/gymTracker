import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createMigratedDatabase } from "./helpers/database.js";
import { startFakePostgrest } from "./helpers/pgRpc.js";

// Sign-in and refresh attempts are counted by migration 028's function (PGlite behind a fake
// PostgREST); every other Supabase request gets a 404.
const postgrest = await startFakePostgrest(await createMigratedDatabase());
process.env.NODE_ENV = "test";
process.env.HOST = "127.0.0.1";
process.env.SUPABASE_URL = postgrest.url;
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_test";
delete process.env.DEMO_PASSWORD;

const { app } = await import("../server.js");
let server;
let baseUrl;

before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await postgrest.close();
});

// Invalid bodies are rejected by validation before any Supabase sign-in call; only the attempt counter is reached.
async function post(path, ip) {
    return fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
        body: JSON.stringify({})
    });
}

// Password sign-in is strict; restoring a session (one per page load) has more room because
// several staff phones on one gym Wi-Fi share an IP.
for (const [path, limit] of [["/api/auth/login", 10], ["/api/auth/refresh", 60]]) {
    test(`${path} allows ${limit} requests per IP per 15 minutes, then returns a JSON 429`, async () => {
        const ip = path.endsWith("login") ? "203.0.113.10" : "203.0.113.20";
        const statuses = [];
        for (let index = 0; index < limit; index += 1) statuses.push((await post(path, ip)).status);
        assert.ok(statuses.every((status) => status !== 429), `unexpected 429 within limit: ${statuses}`);

        const limited = await post(path, ip);
        assert.equal(limited.status, 429);
        assert.equal(limited.headers.get("ratelimit-limit"), String(limit));
        assert.deepEqual(await limited.json(), {
            status: "error",
            message: "Too many sign-in attempts. Please wait 15 minutes and try again."
        });

        // The limit is per client IP, so another address is unaffected.
        assert.notEqual((await post(path, "203.0.113.99")).status, 429);
    });
}

test("the strict limit applies only to login and refresh, not other auth routes", async () => {
    const statuses = [];
    for (let index = 0; index < 12; index += 1) {
        const response = await fetch(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { "X-Forwarded-For": "203.0.113.30" } });
        statuses.push(response.status);
    }
    assert.ok(statuses.every((status) => status !== 429), `logout was rate limited: ${statuses}`);
});
