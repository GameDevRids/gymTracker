// The homepage at /home/ and the "/" decision in assets/js/boot.js (who goes to the homepage).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

process.env.NODE_ENV = "test";
process.env.HOST = "127.0.0.1";
process.env.SUPABASE_URL = "https://your-project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "your_service_role_key";

const bootSource = readFileSync(new URL("../../assets/js/boot.js", import.meta.url), "utf8");
const validNote = JSON.stringify({ userId: "u1", gym: { id: "g1" } });

/** Runs boot.js as the browser would, on a fake page; returns what it did. */
function runBoot({ url = "http://x/", local = {}, session = {}, standalone = false, iosStandalone = false, blocked = false } = {}) {
    const classes = new Set();
    const replaced = [];
    const where = new URL(url);
    const storage = (values) => ({ getItem: (key) => (key in values ? values[key] : null) });
    const window = {
        matchMedia: (query) => ({ matches: standalone && query === "(display-mode: standalone)" }),
        navigator: { standalone: iosStandalone }
    };
    for (const [name, values] of [["localStorage", local], ["sessionStorage", session]]) {
        Object.defineProperty(window, name, { get: () => { if (blocked) throw new Error("SecurityError"); return storage(values); } });
    }
    const context = vm.createContext({
        window,
        document: { documentElement: { classList: { add: (...names) => names.forEach((name) => classes.add(name)), contains: (name) => classes.has(name) }, style: {} } },
        location: { pathname: where.pathname, search: where.search, hash: where.hash, replace: (to) => replaced.push(to) }
    });
    vm.runInContext(bootSource, context);
    return { classes, replaced, decide: context.gymffeineHomeRedirect };
}

const decide = runBoot({ url: "http://x/?app" }).decide;
const visit = (overrides) => ({ path: "/", search: "", hash: "", standalone: false, hasSession: false, ...overrides });

test("the decision: only a bare / with no session, outside the installed app, goes to the homepage", () => {
    assert.equal(decide(visit()), "/home/", "no session");
    assert.equal(decide(visit({ hasSession: true })), "", "valid (or later refused) saved session opens the app");
    assert.equal(decide(visit({ standalone: true })), "", "installed app");
    for (const search of ["?signin", "?signup", "?app", "?code=abc", "?token_hash=abc&type=signup", "?utm_source=x"]) {
        assert.equal(decide(visit({ search })), "", search);
    }
    for (const hash of ["#members", "#auth-check", "#access_token=a&type=recovery", "#error=access_denied"]) {
        assert.equal(decide(visit({ hash })), "", hash);
    }
    for (const path of ["/reset-password", "/index.html", "/home/", "/home", "/c/abc"]) {
        assert.equal(decide(visit({ path })), "", path);
    }
});

test("boot.js: no session sends / to /home/ and starts nothing; a saved session paints the app", () => {
    const visitor = runBoot();
    assert.deepEqual(visitor.replaced, ["/home/"]);
    assert.ok(visitor.classes.has("leaving") && !visitor.classes.has("booting"));

    const kept = runBoot({ local: { "gympulse.session-hint": validNote } });
    assert.deepEqual(kept.replaced, []);
    assert.ok(kept.classes.has("has-session") && kept.classes.has("booting"));

    const tab = runBoot({ session: { "gympulse.session-hint": validNote } });
    assert.deepEqual(tab.replaced, [], "a session for this tab only (Keep me signed in unticked)");

    // A broken or incomplete note is no session: the same rule as before.
    assert.deepEqual(runBoot({ local: { "gympulse.session-hint": "{oops" } }).replaced, ["/home/"]);
});

test("boot.js: storage blocked (private mode) means no session and never throws", () => {
    const blocked = runBoot({ blocked: true });
    assert.deepEqual(blocked.replaced, ["/home/"]);
});

test("boot.js: the installed app and sign-in links always get the app", () => {
    assert.deepEqual(runBoot({ standalone: true }).replaced, []);
    assert.deepEqual(runBoot({ iosStandalone: true }).replaced, []);
    for (const url of ["http://x/?signin", "http://x/?signup", "http://x/?app", "http://x/#members", "http://x/reset-password#access_token=a&type=recovery"]) {
        const result = runBoot({ url });
        assert.deepEqual(result.replaced, [], url);
        assert.ok(result.classes.has("booting"), url);
    }
});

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

after(() => new Promise((resolve) => server.close(resolve)));

test("/home/ is the homepage from site/, under the strict CSP, with none of the app", async () => {
    const bare = await fetch(`${baseUrl}/home`, { redirect: "manual" });
    assert.equal(bare.status, 301);
    assert.equal(bare.headers.get("location"), "/home/");

    const response = await fetch(`${baseUrl}/home/`, { headers: { "Accept-Encoding": "gzip" } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-security-policy"), /script-src 'self'(;|$)/);
    assert.equal(response.headers.get("content-encoding"), "gzip");
    const html = await response.text();
    assert.equal(html, readFileSync(new URL("../../site/index.html", import.meta.url), "utf8"), "served from site/, not a copy");
    assert.doesNotMatch(html, /\/assets\/(js|css)\//, "no app JS or CSS");
    assert.doesNotMatch(html, /boot\.js/, "no redirect script on /home/: /home/ -> / -> /home/ cannot loop");
    assert.doesNotMatch(html, /<style|\sstyle=/, "no inline styles");
    // Only the JSON-LD data block may be inline; it is data, never run.
    for (const tag of html.match(/<script[^>]*>/g)) assert.ok(/\ssrc=|type="application\/ld\+json"/.test(tag), tag);
    assert.match(html, /<link rel="canonical" href="https:\/\/[^"]+\/home\/">/);
    assert.match(html, /<meta property="og:title"/);
    assert.match(html, /href="#contact-details">Request access/);
    assert.match(html, /data-app="\/\?signin">Sign in/);

    assert.equal((await fetch(`${baseUrl}/home/assets/page.css`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/home/DEPLOY.md`)).status, 404);
});

test("robots.txt and sitemap.xml list /home/; the app's page is noindex", async () => {
    const robots = await (await fetch(`${baseUrl}/robots.txt`)).text();
    assert.match(robots, /Sitemap: https:\/\/[^\s]+\/sitemap\.xml/);
    const sitemap = await (await fetch(`${baseUrl}/sitemap.xml`)).text();
    assert.match(sitemap, /<loc>https:\/\/[^<]+\/home\/<\/loc>/);
    assert.match(await (await fetch(`${baseUrl}/`)).text(), /<meta name="robots" content="noindex">/);
});

test("the app, health and the API are unchanged around /home", async () => {
    assert.match(await (await fetch(`${baseUrl}/`)).text(), /<script src="\/assets\/js\/boot\.js"><\/script>/);
    assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/members`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/homepage`)).status, 404);
});

test("the service worker leaves /home to the network and has a new cache", () => {
    const sw = readFileSync(new URL("../../sw.js", import.meta.url), "utf8");
    assert.match(sw, /url\.pathname === "\/home" \|\| url\.pathname\.startsWith\("\/home\/"\)\) return;/);
    assert.doesNotMatch(sw, /gympulse-shell-v38"/);
});
