// Browser tests for startup and staying signed in, the way Android closes and reopens the
// installed app (sessionStorage and in-memory state are gone, the profile stays).
// Runs the real Gymffeine server against a fake Supabase (./fakeSupabase.js): no real project,
// no real data. Run with: npm run test:e2e  (uses installed Chrome, or Playwright's Chromium).
// Logs, at each step, the names (never values) of localStorage/sessionStorage keys and cookies.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { DEMO_EMAIL, DEMO_PASSWORD, startFakeSupabase } from "./fakeSupabase.js";

const serverDir = fileURLToPath(new URL("..", import.meta.url));
let fake;
let app;
let baseUrl;
const profiles = [];

async function freePort() {
    const probe = createServer();
    await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    return port;
}

before(async () => {
    fake = await startFakeSupabase();
    const port = await freePort();
    baseUrl = `http://127.0.0.1:${port}`;
    app = spawn(process.execPath, ["server.js"], {
        cwd: serverDir,
        env: {
            ...process.env,
            // Never the developer's server/.env: nothing here may reach a real Supabase project.
            DOTENV_CONFIG_PATH: join(tmpdir(), "gymffeine-e2e-no-env"),
            NODE_ENV: "development",
            HOST: "127.0.0.1",
            PORT: String(port),
            SUPABASE_URL: fake.url,
            SUPABASE_SERVICE_ROLE_KEY: "sb_secret_e2e_fake_key",
            SENTRY_DSN: "",
            DEMO_PASSWORD: "",
            LOG_LEVEL: "silent"
        },
        stdio: ["ignore", "ignore", "inherit"]
    });
    for (let tries = 0; ; tries += 1) {
        try {
            if ((await fetch(`${baseUrl}/health`)).ok) break;
        } catch {
            // Still starting.
        }
        if (tries > 100) throw new Error("The Gymffeine server did not start.");
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
});

after(async () => {
    app?.kill();
    await fake?.close();
    // Chrome can hold the profile for a moment after closing; a leftover temp folder is harmless.
    for (const dir of profiles) {
        try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* left in temp */ }
    }
});

const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
// A phone-sized screen, so the bottom bar is part of what is checked.
const launch = (userDataDir) => chromium.launchPersistentContext(userDataDir, {
    headless: true,
    viewport: { width: 390, height: 800 },
    ...(process.platform === "win32" && existsSync(chrome) ? { channel: "chrome" } : {})
});
// Screenshots of the first second after reopening, kept for a look when a test fails.
const shotsDir = join(tmpdir(), "gymffeine-e2e-screenshots");
mkdirSync(shotsDir, { recursive: true });
// The Google Fonts stylesheet is outside this test's control; blocked so the first paint
// never waits on the internet.
const blockFonts = (context) => context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());

/** Key and cookie names only, plus whether each cookie outlives the browser. Never values. */
async function storageReport(context, page) {
    const keys = await page.evaluate(() => ({ local: Object.keys(localStorage).sort(), session: Object.keys(sessionStorage).sort() }));
    const cookies = (await context.cookies()).map((cookie) => `${cookie.name}${cookie.expires > 0 ? " (kept after close)" : " (ends with browser)"}`).sort();
    const remember = (await context.cookies()).some((cookie) => cookie.name === "gympulse_remember" && cookie.value === "1");
    return { localStorage: keys.local, sessionStorage: keys.session, cookies, rememberCookie: remember };
}

/** Waits until the page settles on the app (Today) or the Sign in form. */
async function settledScreen(page) {
    await page.waitForFunction(() => {
        const shown = (selector) => Boolean(document.querySelector(selector)?.checkVisibility());
        const today = shown("#app-shell") && !shown("#auth-screen") && document.querySelector("#current-page")?.textContent.trim() === "Today";
        return today || shown("#login-form");
    }, null, { timeout: 30000 });
    return page.evaluate(() => (document.querySelector("#login-form").checkVisibility() ? "sign-in" : "today"));
}

function newProfile() {
    const userDataDir = mkdtempSync(join(tmpdir(), "gymffeine-profile-"));
    profiles.push(userDataDir);
    return userDataDir;
}

/**
 * Opens the app in a fresh browser on this profile; prepare(context) runs before the page loads.
 * At /app?signin by default: the app lives at /app, the homepage at /.
 */
async function openApp(userDataDir, prepare = async () => {}, path = "/app?signin") {
    const context = await launch(userDataDir);
    await blockFonts(context);
    await prepare(context);
    const page = context.pages()[0] || await context.newPage();
    await page.goto(baseUrl + path);
    return { context, page };
}

/**
 * Reopens the app and records its first second: at 0, 200, 500 and 1000 ms after the page
 * starts loading, whether Sign in and the app shell are visible, the page title, and a screenshot.
 */
async function openAndWatch(userDataDir, name, path = "/app") {
    const context = await launch(userDataDir);
    await blockFonts(context);
    const page = context.pages()[0] || await context.newPage();
    // Every address the tab shows, to prove it never passed through the homepage.
    const urls = [];
    page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) urls.push(frame.url()); });
    const started = Date.now();
    await page.goto(baseUrl + path, { waitUntil: "commit" });
    const frames = [];
    for (const at of [0, 200, 500, 1000]) {
        const wait = at - (Date.now() - started);
        if (wait > 0) await page.waitForTimeout(wait);
        const path = join(shotsDir, `${name}-${at}ms.png`);
        await page.screenshot({ path }).catch(() => {});
        frames.push({
            at,
            signIn: await page.isVisible("#login-form").catch(() => false),
            shell: await page.isVisible("#app-shell").catch(() => false),
            title: ((await page.textContent("#current-page").catch(() => "")) || "").trim(),
            path
        });
    }
    console.log(`${name}, first second:`, JSON.stringify(frames.map(({ path: _path, ...frame }) => frame)));
    return { context, page, frames, urls };
}

async function signIn(page, { remember = true } = {}) {
    assert.equal(await settledScreen(page), "sign-in");
    await page.fill("#login-email", DEMO_EMAIL);
    await page.fill("#login-password", DEMO_PASSWORD);
    await page.setChecked("#login-form input[name=remember]", remember);
    await page.click("#login-form button[type=submit]");
    await page.waitForFunction(() => document.querySelector("#auth-screen").hidden || !document.querySelector("#auth-error").hidden, null, { timeout: 30000 });
    assert.equal(await page.evaluate(() => (document.querySelector("#auth-error").hidden ? "" : document.querySelector("#auth-error").textContent)), "", "sign-in failed");
    assert.equal(await settledScreen(page), "today");
    // Chrome saves localStorage to disk in batches; closing straight away can lose the write
    // (on a phone: the app killed within a second of signing in, which then restores from the
    // cookie instead). Give it a moment, as a person would.
    await page.waitForTimeout(2000);
}

/** The screen once the app has finished restoring (any late sign-out would show by then). */
async function finalScreen(page) {
    await settledScreen(page);
    await page.waitForTimeout(3000);
    return settledScreen(page);
}

async function expectSignInAgain(page) {
    await page.waitForFunction(() => document.querySelector("#login-form").checkVisibility() && !document.querySelector("#auth-error").hidden, null, { timeout: 30000 });
    assert.equal((await page.textContent("#auth-error")).trim(), "Please sign in again.");
}

test("Keep me signed in: reopening shows the app from the first frame, on Today, never Sign in", async () => {
    const profile = newProfile();
    fake.log.length = 0;
    let { context, page } = await openApp(profile);
    try {
        console.log("step 1, before sign-in:", JSON.stringify(await storageReport(context, page)));
        await signIn(page);
        // The last page used is Renewals; reopening still lands on Today, with no jump.
        await page.click('.mobile-nav-link[data-view="renewals"]');
        await page.waitForFunction(() => document.querySelector("#current-page").textContent.trim() === "Renewals");
        console.log("step 1, signed in:", JSON.stringify(await storageReport(context, page)));
        // 2. Close the whole browser: sessionStorage and memory go, like Android closing the app.
        await context.close();
        console.log("step 2, browser closed");
        // 3. Reopen with the same profile.
        let frames;
        let urls;
        ({ context, page, frames, urls } = await openAndWatch(profile, "signed-in"));
        assert.deepEqual(urls.filter((url) => new URL(url).pathname !== "/app"), [], "a signed-in owner never sees the homepage");
        for (const frame of frames) assert.equal(frame.signIn, false, `Sign in was visible at ${frame.at} ms (${frame.path})`);
        const at500 = frames.find((frame) => frame.at === 500);
        assert.equal(at500.shell, true, `the app shell was not visible by 500 ms (${at500.path})`);
        for (const frame of frames.filter((item) => item.shell)) assert.equal(frame.title, "Today", `the app showed ${frame.title} at ${frame.at} ms`);
        const screen = await finalScreen(page);
        console.log("step 3, reopened:", JSON.stringify({ screen, ...(await storageReport(context, page)) }));
        console.log("fake Supabase auth calls:", fake.log.join(", "));
        assert.equal(screen, "today", "reopening the app must not show Sign in");

        // The hidden #auth-check page says where the session is, in plain words, with no token.
        await page.evaluate(() => { location.hash = "auth-check"; });
        await page.waitForSelector("#auth-check dl");
        const check = await page.textContent("#auth-check");
        const token = await page.evaluate(() => JSON.parse(localStorage.getItem("gympulse.session-hint")).accessToken);
        console.log("auth-check page:", check.replace(/\s+/g, " ").trim());
        assert.match(check, /Found, in this phone's long-term storage \(localStorage\)/);
        assert.match(check, /Keep me signed in\s*On\./);
        assert.match(check, /Sign-in cookie\s*Present, and kept for 60 days/);
        assert.equal(check.includes(token) || check.includes(DEMO_EMAIL), false, "no token or email on the page");
    } finally {
        await context.close().catch(() => {});
    }
});

test("no saved session: Sign in shows at once, and the app shell never does", async () => {
    const { context, frames } = await openAndWatch(newProfile(), "no-session", "/app?signin");
    try {
        for (const frame of frames) assert.equal(frame.shell, false, `the app shell was visible at ${frame.at} ms (${frame.path})`);
        const at500 = frames.find((frame) => frame.at === 500);
        assert.equal(at500.signIn, true, `Sign in was not visible by 500 ms (${at500.path})`);
    } finally {
        await context.close().catch(() => {});
    }
});

test("a revoked session: the app shell shows first, then Sign in with 'Please sign in again.'", async () => {
    const profile = newProfile();
    let { context, page } = await openApp(profile);
    try {
        await signIn(page);
        await context.close();
        fake.revokeAll();
        // A real server takes a moment to answer; the app must show its shell meanwhile.
        fake.setAuthDelay(1500);
        let frames;
        ({ context, page, frames } = await openAndWatch(profile, "revoked"));
        for (const frame of frames) assert.equal(frame.signIn, false, `Sign in showed at ${frame.at} ms, before the server had answered`);
        assert.equal(frames.find((frame) => frame.at === 500).shell, true, "the app shell shows first");
        await expectSignInAgain(page);
    } finally {
        fake.setAuthDelay(0);
        await context.close().catch(() => {});
    }
});

test("an expired saved session whose refresh is refused: the app shell, then Sign in with the message", async () => {
    const profile = newProfile();
    let { context, page } = await openApp(profile);
    try {
        await signIn(page);
        // The saved access token ran out while the app was closed...
        await page.evaluate(() => {
            const note = JSON.parse(localStorage.getItem("gympulse.session-hint"));
            localStorage.setItem("gympulse.session-hint", JSON.stringify({ ...note, expiresAt: Date.now() - 1000 }));
        });
        await context.close();
        // ...and the refresh token was revoked too.
        fake.revokeAll();
        // A real server takes a moment to answer; the app must show its shell meanwhile.
        fake.setAuthDelay(1500);
        let frames;
        ({ context, page, frames } = await openAndWatch(profile, "expired"));
        for (const frame of frames) assert.equal(frame.signIn, false, `Sign in showed at ${frame.at} ms, before the server had answered`);
        assert.equal(frames.find((frame) => frame.at === 500).shell, true, "the app shell shows first");
        await expectSignInAgain(page);
    } finally {
        fake.setAuthDelay(0);
        await context.close().catch(() => {});
    }
});

// Android can kill the app before Chrome writes a new cookie to disk. Each app open used to
// spend the refresh token for a new one, so a lost write left only a spent token, and sending
// it again later makes Supabase revoke the whole session: signed out on the next open.
test("Keep me signed in survives a reopen whose new refresh cookie was never saved", async () => {
    const profile = newProfile();
    fake.log.length = 0;
    let { context, page } = await openApp(profile);
    try {
        await signIn(page);
        const firstCookies = await context.cookies();
        await context.close();
        // Reopen once (this used to swap the refresh token)...
        ({ context, page } = await openApp(profile, undefined, "/"));
        assert.equal(await finalScreen(page), "today");
        await context.close();
        // ...but the phone lost that cookie write: the browser still has the first cookie.
        await new Promise((resolve) => setTimeout(resolve, fake.reuseIntervalMs + 500));
        ({ context, page } = await openApp(profile, (browser) => browser.addCookies(firstCookies), "/"));
        const screen = await finalScreen(page);
        console.log("lost cookie write, reopened:", JSON.stringify({ screen, ...(await storageReport(context, page)) }));
        console.log("fake Supabase auth calls:", fake.log.join(", "));
        assert.equal(screen, "today", "a lost cookie write must not sign the owner out");
    } finally {
        await context.close().catch(() => {});
    }
});

test("Keep me signed in unticked: closing the browser signs out (as intended)", async () => {
    const profile = newProfile();
    let { context, page } = await openApp(profile);
    try {
        await signIn(page, { remember: false });
        console.log("unticked, signed in:", JSON.stringify(await storageReport(context, page)));
        await context.close();
        ({ context, page } = await openApp(profile));
        const screen = await finalScreen(page);
        console.log("unticked, reopened:", JSON.stringify({ screen, ...(await storageReport(context, page)) }));
        assert.equal(screen, "sign-in");
    } finally {
        await context.close().catch(() => {});
    }
});

// ---- The homepage at / (site/owner.js sends a signed-in owner or the installed app to /app) ----

const homeShotsDir = join(tmpdir(), "gymffeine-e2e-homepage");
mkdirSync(homeShotsDir, { recursive: true });

test("a fresh visitor on / gets the homepage and stays there, with no app shown and no API call", async () => {
    const context = await launch(newProfile());
    const page = context.pages()[0] || await context.newPage();
    const api = [];
    page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/api/auth")) api.push(request.url()); });
    try {
        await page.goto(baseUrl);
        await page.waitForSelector("#hero-h");
        await page.screenshot({ path: join(homeShotsDir, "visitor-home.png") });
        assert.equal(await page.locator("#login-form, #app-shell").count(), 0, "the homepage has none of the app");
        assert.deepEqual(api, [], "no session restore was attempted");
        await page.waitForTimeout(1500);
        assert.equal(page.url(), `${baseUrl}/`, "no redirect for a visitor");
    } finally {
        await context.close().catch(() => {});
    }
});

test("the installed app (standalone) on / goes to /app and shows Sign in, never the homepage", async () => {
    const context = await launch(newProfile());
    await blockFonts(context);
    // Playwright cannot install a PWA; this is what owner.js sees inside one installed before the move.
    await context.addInitScript(() => {
        const real = window.matchMedia.bind(window);
        window.matchMedia = (query) => (query === "(display-mode: standalone)" ? { matches: true, media: query } : real(query));
    });
    const page = context.pages()[0] || await context.newPage();
    try {
        await page.goto(baseUrl);
        await page.waitForURL(`${baseUrl}/app`);
        assert.equal(await settledScreen(page), "sign-in");
        await page.screenshot({ path: join(homeShotsDir, "standalone-sign-in.png") });
    } finally {
        await context.close().catch(() => {});
    }
});

test("homepage: 200 with the strict CSP, no console errors; Sign in and Request access go to the right place", async () => {
    const context = await launch(newProfile());
    await blockFonts(context);
    const page = context.pages()[0] || await context.newPage();
    const errors = [];
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    page.on("pageerror", (error) => errors.push(error.message));
    try {
        const response = await page.goto(`${baseUrl}/`);
        assert.equal(response.status(), 200);
        assert.match(response.headers()["content-security-policy"], /script-src 'self'(;|$)/);
        await page.waitForSelector("#hero-h");
        await page.waitForTimeout(1500);
        await page.screenshot({ path: join(homeShotsDir, "home-phone.png"), fullPage: true });
        assert.deepEqual(errors, [], "no console errors on the homepage");

        await page.locator('a:visible:text-is("Request access")').first().click();
        await page.waitForURL(`${baseUrl}/#contact-details`);

        await page.locator('a[href="/app?signin"]:visible').first().click();
        await page.waitForURL(`${baseUrl}/app?signin`);
        assert.equal(await settledScreen(page), "sign-in");
        await page.screenshot({ path: join(homeShotsDir, "sign-in-from-home.png") });
    } finally {
        await context.close().catch(() => {});
    }
});

test("a signed-in owner on / goes to /app; the service worker installs; Sign out stays on Sign in", async () => {
    const { context, page } = await openApp(newProfile());
    try {
        await signIn(page);
        const worker = await page.evaluate(() => Promise.race([
            navigator.serviceWorker.ready.then((registration) => registration.scope),
            new Promise((resolve) => setTimeout(() => resolve("not ready after 10 s"), 10000))
        ]));
        assert.equal(worker, `${baseUrl}/`, "the service worker installed with scope /");
        assert.ok((await page.evaluate(() => caches.keys())).includes("gympulse-shell-v42"));
        // An old bookmark of "/" (the homepage now) still opens the app for a signed-in owner.
        await page.goto(baseUrl);
        await page.waitForURL(`${baseUrl}/app`);
        assert.equal(await settledScreen(page), "today");
        await page.evaluate(() => document.querySelector('[data-action="sign-out"]').click());
        await page.waitForURL((url) => url.pathname === "/app" && url.search === "?signin");
        assert.equal(await settledScreen(page), "sign-in");
        await page.reload();
        assert.equal(await settledScreen(page), "sign-in");
        await page.screenshot({ path: join(homeShotsDir, "signed-out.png") });
    } finally {
        await context.close().catch(() => {});
    }
});
