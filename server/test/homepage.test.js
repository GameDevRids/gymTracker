// The homepage at / (site/), the app at /app, the canonical host, robots, sitemap and the 404 page.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import vm from "node:vm";

process.env.NODE_ENV = "test";
process.env.HOST = "127.0.0.1";
process.env.SUPABASE_URL = "https://your-project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "your_service_role_key";

const read = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), "utf8");
const validNote = JSON.stringify({ userId: "u1", gym: { id: "g1" } });

/** Runs a <head> script (boot.js or owner.js) as the browser would, on a fake page. */
function runScript(source, { url = "http://x/", local = {}, session = {}, standalone = false, iosStandalone = false, blocked = false } = {}) {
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
    vm.runInContext(source, vm.createContext({
        window,
        document: { documentElement: { classList: { add: (...names) => names.forEach((name) => classes.add(name)) }, style: {} } },
        location: { pathname: where.pathname, search: where.search, hash: where.hash, replace: (to) => replaced.push(to) }
    }));
    return { classes, replaced };
}

const owner = (options) => runScript(read("site/owner.js"), options);
const boot = (options) => runScript(read("assets/js/boot.js"), { url: "http://x/app", ...options });

test("owner.js: a visitor stays on the homepage; an owner, the installed app or a sign-in answer goes to /app", () => {
    assert.deepEqual(owner().replaced, [], "no session: the homepage");
    assert.deepEqual(owner({ url: "http://x/#features" }).replaced, [], "the homepage's own anchors");
    assert.deepEqual(owner({ blocked: true }).replaced, [], "storage blocked (private mode) never throws");
    assert.deepEqual(owner({ local: { "gympulse.session-hint": "{oops" } }).replaced, [], "a broken note is no session");
    assert.deepEqual(owner({ local: { "gympulse.session-hint": validNote } }).replaced, ["/app"]);
    assert.deepEqual(owner({ session: { "gympulse.session-hint": validNote }, url: "http://x/#members" }).replaced, ["/app#members"]);
    assert.deepEqual(owner({ standalone: true }).replaced, ["/app"]);
    assert.deepEqual(owner({ iosStandalone: true }).replaced, ["/app"]);
    for (const hash of ["#access_token=a&type=recovery", "#error=access_denied&error_description=x"]) {
        assert.deepEqual(owner({ url: `http://x/${hash}` }).replaced, [`/app${hash}`], hash);
    }
});

test("boot.js never leaves the app; a saved session paints the app shell", () => {
    const visitor = boot();
    assert.deepEqual(visitor.replaced, []);
    assert.ok(visitor.classes.has("booting") && !visitor.classes.has("has-session"));
    assert.ok(boot({ local: { "gympulse.session-hint": validNote } }).classes.has("has-session"));
    assert.ok(boot({ session: { "gympulse.session-hint": validNote } }).classes.has("has-session"));
    assert.deepEqual(boot({ blocked: true }).replaced, []);
});

const { app, canonicalHost } = await import("../server.js");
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

const get = (path, options = {}) => fetch(`${baseUrl}${path}`, { redirect: "manual", ...options });

test("/ is the homepage as real HTML, under the strict CSP, with none of the app and indexable", async () => {
    const response = await get("/", { headers: { "Accept-Encoding": "gzip" } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-security-policy"), /script-src 'self'(;|$)/);
    assert.equal(response.headers.get("content-encoding"), "gzip");
    assert.equal(response.headers.get("x-robots-tag"), null);
    const html = await response.text();
    assert.equal(html, read("site/index.html"), "served from site/, not a copy");
    assert.doesNotMatch(html, /noindex/);
    assert.doesNotMatch(html, /\/assets\/(js|css)\//, "no app JS or CSS");
    assert.doesNotMatch(html, /<style|\sstyle=/, "no inline styles");
    // Only the JSON-LD data block may be inline; it is data, never run.
    for (const tag of html.match(/<script[^>]*>/g)) assert.ok(/\ssrc=|type="application\/ld\+json"/.test(tag), tag);
    assert.match(html, /<link rel="canonical" href="https:\/\/gymffeine\.in\/">/);
    assert.match(html, /<meta property="og:url" content="https:\/\/gymffeine\.in\/">/);
    assert.match(html, /<h1/);
    assert.match(html, /<a class="nav__link" href="\/app\?signin" data-app="\/app\?signin">Sign in/);
    // Every file the page loads is under /home/ (/assets/ is the app's) and is served.
    const files = [...html.matchAll(/(?:src|href|srcset)="(\/home\/[^"]+)"/g)].map((match) => match[1]);
    assert.ok(files.length > 20);
    for (const file of new Set(files)) assert.equal((await get(file)).status, 200, file);
    assert.doesNotMatch(html, /(?:src|href|srcset)="(?!#|\/|https?:|mailto:)/, "no relative paths: they would resolve under /");
});

test("old addresses redirect permanently; app links on / go to /app", async () => {
    for (const [from, to] of [["/home", "/"], ["/home/", "/"], ["/home/index.html", "/"], ["/home/?utm_source=x", "/?utm_source=x"], ["/app/", "/app"], ["/app/?signin", "/app?signin"]]) {
        const response = await get(from);
        assert.equal(response.status, 301, from);
        assert.equal(response.headers.get("location"), to, from);
    }
    for (const query of ["?signin", "?signup", "?app", "?code=abc", "?token_hash=abc&type=signup", "?error=access_denied"]) {
        const response = await get(`/${query}`);
        assert.equal(response.status, 302, query);
        assert.equal(response.headers.get("location"), `/app${query}`, query);
    }
    assert.equal((await get("/?utm_source=whatsapp")).status, 200, "tracking queries keep the homepage");
});

test("the app's pages are noindex and still work at /app, /index.html and /reset-password", async () => {
    for (const path of ["/app", "/index.html", "/reset-password"]) {
        const response = await get(path);
        assert.equal(response.status, 200, path);
        assert.equal(response.headers.get("x-robots-tag"), "noindex", path);
        const html = await response.text();
        assert.match(html, /<meta name="robots" content="noindex">/, path);
        assert.match(html, /<script src="\/assets\/js\/boot\.js"><\/script>/, path);
    }
    assert.equal(JSON.parse(read("manifest.webmanifest")).start_url, "/app");
    assert.equal((await get("/api/members")).status, 401);
    assert.equal((await get("/api/members")).headers.get("x-robots-tag"), "noindex");
    assert.equal((await get("/health")).status, 200);
});

test("robots.txt and sitemap.xml name only gymffeine.in public pages", async () => {
    const robots = await (await get("/robots.txt")).text();
    assert.match(robots, /^Disallow: \/api\/$/m);
    assert.match(robots, /^Disallow: \/c\/$/m);
    assert.match(robots, /^Sitemap: https:\/\/gymffeine\.in\/sitemap\.xml$/m);
    const sitemap = await (await get("/sitemap.xml")).text();
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    const pages = readdirSync(new URL("../../site/pages/", import.meta.url)).filter((file) => file.endsWith(".html")).map((file) => `https://gymffeine.in/${file.slice(0, -5)}`);
    assert.deepEqual(locs.sort(), ["https://gymffeine.in/", ...pages].sort(), "the homepage and every content page, nothing else");
    assert.equal(sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g).length, locs.length, "every URL has a lastmod");
});

test("unknown pages get the 404 page with status 404; the API keeps its JSON 404", async () => {
    const page = await get("/no-such-page", { headers: { Accept: "text/html" } });
    assert.equal(page.status, 404);
    assert.match(page.headers.get("content-type"), /text\/html/);
    const html = await page.text();
    assert.equal(html, read("site/404.html"));
    assert.match(html, /<meta name="robots" content="noindex">/);
    assert.match(html, /<h1>/);
    assert.equal((await get("/homepage", { headers: { Accept: "text/html" } })).status, 404);
    assert.equal((await get("/home/DEPLOY.md", { headers: { Accept: "text/html" } })).status, 404);
    assert.equal((await get("/home/404.html", { headers: { Accept: "text/html" } })).status, 404);
    const api = await get("/api/no-such-thing", { headers: { Accept: "text/html" } });
    assert.equal(api.status, 404);
    assert.deepEqual(await api.json(), { error: "Not found." });
    assert.deepEqual(await (await get("/no-such-page")).json(), { error: "Not found." }, "non-browser callers still get JSON");
});

/** Runs canonicalHost on a fake request; returns the redirect, if any, and the headers set. */
function onHost(hostname, path, method = "GET") {
    const result = { headers: {}, redirect: null, next: false };
    canonicalHost(
        { hostname, path: path.split("?")[0], originalUrl: path, method },
        { redirect: (status, to) => { result.redirect = [status, to]; }, setHeader: (name, value) => { result.headers[name] = value; } },
        () => { result.next = true; }
    );
    return result;
}

test("canonical host: old addresses 301 to gymffeine.in except the API and entrance pages; other hosts are noindex", () => {
    assert.deepEqual(onHost("gym-tracker-fawn-rho.vercel.app", "/").redirect, [301, "https://gymffeine.in/"]);
    assert.deepEqual(onHost("gym-tracker-fawn-rho.vercel.app", "/app?signin").redirect, [301, "https://gymffeine.in/app?signin"]);
    // The old homepage goes straight to the new one, in one redirect.
    assert.deepEqual(onHost("www.gymffeine.in", "/home/").redirect, [301, "https://gymffeine.in/"]);
    assert.deepEqual(onHost("gym-tracker-fawn-rho.vercel.app", "/home?utm_source=x").redirect, [301, "https://gymffeine.in/?utm_source=x"]);
    assert.deepEqual(onHost("gym-pulse-fz99.onrender.com", "/home/index.html").redirect, [301, "https://gymffeine.in/"]);
    assert.deepEqual(onHost("gym-pulse-fz99.onrender.com", "/pricing").redirect, [301, "https://gymffeine.in/pricing"]);
    assert.deepEqual(onHost("gym-tracker-fawn-rho.vercel.app", "/home/img/members-phone.webp").redirect, [301, "https://gymffeine.in/home/img/members-phone.webp"], "files keep their path");
    assert.deepEqual(onHost("WWW.GYMFFEINE.IN", "/").redirect, [301, "https://gymffeine.in/"]);
    for (const path of ["/api/auth/login", "/api/whatsapp/webhook", "/c/abc", "/c"]) {
        const stays = onHost("gym-tracker-fawn-rho.vercel.app", path);
        assert.equal(stays.redirect, null, path);
        assert.ok(stays.next, path);
        assert.equal(stays.headers["X-Robots-Tag"], "noindex", path);
    }
    assert.equal(onHost("gym-tracker-fawn-rho.vercel.app", "/", "POST").redirect, null, "never a 301 on a POST");
    assert.equal(onHost("gym-tracker-git-seo-x.vercel.app", "/").headers["X-Robots-Tag"], "noindex", "previews");
    assert.equal(onHost("gym-pulse-fz99.onrender.com", "/api/members").headers["X-Robots-Tag"], "noindex", "Render's API stays, unindexed");
    assert.equal(onHost("other-app.onrender.com", "/").headers["X-Robots-Tag"], "noindex", "any other Render host");
    const canonical = onHost("gymffeine.in", "/");
    assert.equal(canonical.redirect, null);
    assert.deepEqual(canonical.headers, {});
    assert.deepEqual(onHost("gymffeine.in", "/api/members").headers, { "X-Robots-Tag": "noindex" });
});

test("the service worker keeps only the app's pages offline and leaves the homepage to the network", () => {
    const sw = read("sw.js");
    assert.match(sw, /const APP_PAGES = \["\/app", "\/index\.html", "\/reset-password"\];/);
    assert.match(sw, /if \(request\.mode === "navigate" && !APP_PAGES\.includes\(url\.pathname\)\) return;/);
    assert.match(sw, /const APP_SHELL = \[\s*"\/app",/);
    assert.doesNotMatch(sw, /^\s*"\/",$/m, "the homepage is never pre-cached as the app");
});
