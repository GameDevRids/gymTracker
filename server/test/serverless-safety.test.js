// Safe on serverless hosts: sign-in, refresh and mobile-number lockouts counted in the database
// (migration 028), the daily maintenance endpoint, and the hourly timer only on a long-running server.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import express from "express";
import { createMigratedDatabase } from "./helpers/database.js";
import { callRpc, pgRpcClient } from "./helpers/pgRpc.js";
import { createAuthRateLimit } from "../middleware/authRateLimit.js";
import { createNumberLockout } from "../middleware/validateCheckin.js";
import { createInternalRouter } from "../routes/internal.js";
import { runMaintenance } from "../services/accountService.js";

const db = await createMigratedDatabase();
const client = pgRpcClient(db);
const clear = () => db.exec("DELETE FROM public.rate_limit_hits");
const expireAll = () => db.exec("UPDATE public.rate_limit_hits SET expires_at = now() - interval '1 second'");
const downClient = { rpc: async () => ({ data: null, error: { message: "connection refused" } }) };

async function serve(app) {
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function loginApp(limiterClient) {
    const app = express();
    app.set("trust proxy", 1);
    app.post("/login", createAuthRateLimit({ client: limiterClient }), (_request, response) => response.sendStatus(200));
    return serve(app);
}

const login = (base, ip = "203.0.113.7") => fetch(`${base}/login`, { method: "POST", headers: { "X-Forwarded-For": ip } });

// ---------- Migration 028 ----------

test("only the service role can read the counters or run the functions", async () => {
    for (const role of ["anon", "authenticated"]) {
        await db.exec(`SET ROLE ${role}`);
        try {
            await assert.rejects(db.query("SELECT * FROM public.rate_limit_hits"), /permission denied/, role);
            await assert.rejects(db.query("SELECT * FROM public.gympulse_rate_limit_hit('x', 60)"), /permission denied/, role);
            await assert.rejects(db.query("SELECT public.gympulse_purge_rate_limit_hits()"), /permission denied/, role);
        } finally {
            await db.exec("RESET ROLE");
        }
    }
    await db.exec("SET ROLE service_role");
    try {
        const { rows } = await db.query("SELECT hits FROM public.gympulse_rate_limit_hit('role-check', 60)");
        assert.equal(rows[0].hits, 1);
    } finally {
        await db.exec("RESET ROLE");
        await clear();
    }
});

// ---------- Mobile-number lockout ----------

test("5 attempts lock a number; the lock survives a restart and ends after the window", async () => {
    await clear();
    const lockout = createNumberLockout({ client });
    for (let attempt = 1; attempt <= 5; attempt += 1) assert.equal(await lockout.attempt("9876543210"), true, `attempt ${attempt}`);
    assert.equal(await lockout.attempt("9876543210"), false, "the 6th is refused");

    const afterRestart = createNumberLockout({ client });
    assert.equal(await afterRestart.attempt("9876543210"), false, "a new server instance still sees the lock");
    assert.equal(await afterRestart.attempt("9000000001"), true, "other numbers are not affected");

    await expireAll();
    assert.equal(await afterRestart.attempt("9876543210"), true, "unlocked once the 15 minutes are over");
    const { rows } = await db.query("SELECT hits FROM public.rate_limit_hits ORDER BY hits");
    assert.ok(rows.some((row) => row.hits === 1), "counting starts again from 1");
});

test("the lock lasts 15 minutes from the 5th attempt, not from the first", async () => {
    await clear();
    const lockout = createNumberLockout({ client });
    for (let attempt = 1; attempt <= 4; attempt += 1) await lockout.attempt("9876543210");
    // The window started 14 minutes ago; the 5th attempt moves the end 15 minutes ahead.
    await db.exec("UPDATE public.rate_limit_hits SET expires_at = now() + interval '1 minute'");
    await lockout.attempt("9876543210");
    const { rows } = await db.query("SELECT extract(epoch FROM expires_at - now()) AS seconds FROM public.rate_limit_hits");
    assert.ok(rows[0].seconds > 14 * 60 && rows[0].seconds <= 15 * 60, `locked for ${rows[0].seconds}s`);
});

test("two attempts at the same moment count as two", async () => {
    await clear();
    const lockout = createNumberLockout({ client });
    await Promise.all([lockout.attempt("9876543210"), lockout.attempt("9876543210")]);
    const { rows } = await db.query("SELECT hits FROM public.rate_limit_hits");
    assert.deepEqual(rows.map((row) => row.hits), [2]);
});

test("numbers and IPs are stored only as keyed hashes", async () => {
    await clear();
    await createNumberLockout({ client }).attempt("9876543210");
    const { base, close } = await loginApp(client);
    try {
        await login(base, "203.0.113.7");
    } finally {
        await close();
    }
    const { rows } = await db.query("SELECT key FROM public.rate_limit_hits ORDER BY key");
    assert.equal(rows.length, 2);
    for (const { key } of rows) {
        assert.match(key, /^(login|number):[0-9a-f]{64}$/);
        assert.ok(!key.includes("9876543210") && !key.includes("203.0.113.7"), key);
    }
});

test("if the database cannot be reached, a number attempt is refused", async () => {
    assert.equal(await createNumberLockout({ client: downClient }).attempt("9876543210"), false);
    assert.equal(await createNumberLockout({ client: null }).attempt("9876543210"), false);
});

// ---------- Sign-in limit ----------

test("the sign-in limit holds across a restart and gives the usual 429 message", async () => {
    await clear();
    const first = await loginApp(client);
    try {
        for (let index = 0; index < 10; index += 1) assert.equal((await login(first.base)).status, 200, `attempt ${index + 1}`);
    } finally {
        await first.close();
    }
    const second = await loginApp(client);
    try {
        const limited = await login(second.base);
        assert.equal(limited.status, 429, "a new server instance still counts the earlier attempts");
        assert.equal(limited.headers.get("ratelimit-limit"), "10");
        assert.deepEqual(await limited.json(), { status: "error", message: "Too many sign-in attempts. Please wait 15 minutes and try again." });
        assert.equal((await login(second.base, "203.0.113.99")).status, 200, "another IP is unaffected");
        await expireAll();
        assert.equal((await login(second.base)).status, 200, "allowed again after the window");
    } finally {
        await second.close();
    }
});

test("if the database cannot be reached, sign-in is refused with the usual message", async () => {
    for (const limiterClient of [downClient, null]) {
        const { base, close } = await loginApp(limiterClient);
        try {
            const response = await login(base);
            assert.equal(response.status, 429);
            assert.deepEqual(await response.json(), { status: "error", message: "Too many sign-in attempts. Please wait 15 minutes and try again." });
        } finally {
            await close();
        }
    }
});

// ---------- Maintenance ----------

const owner = "00000000-0000-4000-8000-0000000000a1";
const dueGym = "00000000-0000-4000-8000-0000000000d1";
const waitingGym = "00000000-0000-4000-8000-0000000000d2";

/** The parts of supabase-js that the gym deletion sweep uses, answered by PGlite. */
function maintenanceClient() {
    return {
        rpc: (name, args) => callRpc(db, name, args),
        from(table) {
            const filters = [];
            let limit = null;
            const builder = {
                select: () => builder,
                order: () => builder,
                lte(column, value) { filters.push([column, "<=", value]); return builder; },
                eq(column, value) { filters.push([column, "=", value]); return builder; },
                limit(count) { limit = count; return builder; },
                then(resolve, reject) {
                    const where = filters.map(([column, op], index) => `${column} ${op} $${index + 1}`).join(" AND ");
                    return db.query(`SELECT * FROM public.${table}${where ? ` WHERE ${where}` : ""}${limit ? ` LIMIT ${limit}` : ""}`, filters.map((filter) => filter[2]))
                        .then((result) => ({ data: result.rows, count: result.rows.length, error: null }))
                        .then(resolve, reject);
                }
            };
            return builder;
        },
        storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
        auth: { admin: { deleteUser: async () => ({ error: null }) } }
    };
}

async function seedGyms() {
    await db.exec(`
        DELETE FROM public.gyms WHERE id IN ('${dueGym}', '${waitingGym}');
        INSERT INTO auth.users (id, email) VALUES ('${owner}', 'owner@example.test') ON CONFLICT DO NOTHING;
        INSERT INTO public.gyms (id, name, owner_user_id, deletion_requested_at, deletion_requested_by, deletion_scheduled_for) VALUES
            ('${dueGym}', 'Due Gym', '${owner}', now() - interval '8 days', '${owner}', now() - interval '1 day'),
            ('${waitingGym}', 'Waiting Gym', '${owner}', now() - interval '6 days', '${owner}', now() + interval '1 day');
    `);
    await clear();
    await db.exec("INSERT INTO public.rate_limit_hits (key, hits, expires_at) VALUES ('login:old', 3, now() - interval '1 hour'), ('login:live', 1, now() + interval '10 minutes')");
}

async function maintenanceApp(env = { CRON_SECRET: "test-cron-secret" }) {
    const app = express();
    app.use("/api/internal", createInternalRouter({ maintenance: () => runMaintenance(maintenanceClient()), env }));
    return serve(app);
}

const run = (base, secret) => fetch(`${base}/api/internal/maintenance/run`, { method: "POST", headers: secret === undefined ? {} : { "X-Cron-Secret": secret } });

test("the maintenance endpoint answers 401 without the right secret and does nothing", async () => {
    await seedGyms();
    const { base, close } = await maintenanceApp();
    try {
        assert.equal((await run(base)).status, 401);
        assert.equal((await run(base, "wrong")).status, 401);
        assert.equal((await run(base, "")).status, 401);
    } finally {
        await close();
    }
    const unset = await maintenanceApp({});
    try {
        assert.equal((await run(unset.base, "")).status, 401, "no CRON_SECRET on the server: always 401");
        assert.equal((await run(unset.base, "anything")).status, 401);
    } finally {
        await unset.close();
    }
    const { rows } = await db.query(`SELECT id FROM public.gyms WHERE id IN ('${dueGym}', '${waitingGym}')`);
    assert.equal(rows.length, 2, "nothing was erased");
});

test("maintenance erases only gyms past 7 days, returns counts only, and a second run is a no-op", async () => {
    await seedGyms();
    const { base, close } = await maintenanceApp();
    try {
        const first = await run(base, "test-cron-secret");
        assert.equal(first.status, 200);
        const text = await first.text();
        assert.deepEqual(JSON.parse(text), { status: "success", data: { gyms_erased: 1, enquiries_deleted: 0, rate_limit_rows_deleted: 1 } });
        assert.ok(!/Due Gym|Waiting Gym|owner@|login:|0000-4000/.test(text), "no names, emails, keys or ids");

        const { rows } = await db.query(`SELECT id FROM public.gyms WHERE id IN ('${dueGym}', '${waitingGym}')`);
        assert.deepEqual(rows.map((row) => row.id), [waitingGym], "the gym at 6 days stays");
        const live = await db.query("SELECT key FROM public.rate_limit_hits");
        assert.deepEqual(live.rows.map((row) => row.key), ["login:live"], "only expired counters go");

        const second = await run(base, "test-cron-secret");
        assert.deepEqual(await second.json(), { status: "success", data: { gyms_erased: 0, enquiries_deleted: 0, rate_limit_rows_deleted: 0 } });
    } finally {
        await close();
    }
});

test("two maintenance runs at once erase a due gym once, without errors", async () => {
    await seedGyms();
    const results = await Promise.all([runMaintenance(maintenanceClient()), runMaintenance(maintenanceClient())]);
    assert.equal(results[0].gyms_erased + results[1].gyms_erased, 1);
    assert.equal(results[0].rate_limit_rows_deleted + results[1].rate_limit_rows_deleted, 1);
    const { rows } = await db.query(`SELECT id FROM public.gyms WHERE id IN ('${dueGym}', '${waitingGym}')`);
    assert.deepEqual(rows.map((row) => row.id), [waitingGym]);
});

// ---------- The hourly timer: Render only ----------

// Prints HOURLY_TIMER when the hourly maintenance timer is set, then exits; otherwise exits after 3 s.
const watchTimer = `data:text/javascript,${encodeURIComponent(`
const original = globalThis.setInterval;
globalThis.setInterval = (fn, ms, ...rest) => {
    if (ms === 3600000) { console.log("HOURLY_TIMER"); setTimeout(() => process.exit(0), 500); }
    return original(fn, ms, ...rest);
};
setTimeout(() => process.exit(0), 3000);
`)}`;

/** A port nothing is listening on (PORT=0 would mean the default, 3001). */
async function freePort() {
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    return String(port);
}

async function startLikeHost(extraEnv) {
    const env = { ...process.env, PORT: await freePort(), HOST: "127.0.0.1", SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "", SENTRY_DSN: "", DEMO_PASSWORD: "", ...extraEnv };
    delete env.RENDER;
    if (!extraEnv.VERCEL) delete env.VERCEL;
    const result = spawnSync(process.execPath, ["--import", watchTimer, "server.js"], { cwd: new URL("..", import.meta.url), env, encoding: "utf8", timeout: 20000 });
    return result.stdout;
}

test("started as on Render, the server listens and sets the hourly maintenance timer", async () => {
    const output = await startLikeHost({});
    assert.match(output, /HOURLY_TIMER/);
    assert.match(output, /listening on 127\.0\.0\.1/);
});

test("with VERCEL=1 the server neither listens nor sets the timer", async () => {
    const output = await startLikeHost({ VERCEL: "1" });
    assert.doesNotMatch(output, /HOURLY_TIMER/);
    assert.doesNotMatch(output, /listening on/);
});
