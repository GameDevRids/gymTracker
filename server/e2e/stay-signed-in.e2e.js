// Browser test: "Keep me signed in" survives closing the whole browser, the way Android closes
// the installed app (sessionStorage and in-memory state are gone, the profile stays).
// Runs the real Gymffeine server against a fake Supabase (./fakeSupabase.js): no real project,
// no real data. Run with: npm run test:e2e  (uses installed Chrome, or Playwright's Chromium).
// Logs, at each step, the names (never values) of localStorage/sessionStorage keys and cookies.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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
const launch = (userDataDir) => chromium.launchPersistentContext(userDataDir, {
    headless: true,
    ...(process.platform === "win32" && existsSync(chrome) ? { channel: "chrome" } : {})
});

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
        const shown = (selector) => { const element = document.querySelector(selector); return element && !element.hidden && element.offsetParent !== null; };
        const today = shown("#app-shell") && !shown("#auth-screen") && document.querySelector("#current-page")?.textContent.trim() === "Today";
        return today || shown("#login-form");
    }, null, { timeout: 30000 });
    return page.evaluate(() => (document.querySelector("#login-form")?.offsetParent ? "sign-in" : "today"));
}

function newProfile() {
    const userDataDir = mkdtempSync(join(tmpdir(), "gymffeine-profile-"));
    profiles.push(userDataDir);
    return userDataDir;
}

/** Opens the app in a fresh browser on this profile; prepare(context) runs before the page loads. */
async function openApp(userDataDir, prepare = async () => {}) {
    const context = await launch(userDataDir);
    await prepare(context);
    const page = context.pages()[0] || await context.newPage();
    await page.goto(baseUrl);
    return { context, page };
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
}

/** The screen once the app has finished restoring (any late sign-out would show by then). */
async function finalScreen(page) {
    await settledScreen(page);
    await page.waitForTimeout(3000);
    return settledScreen(page);
}

test("Keep me signed in: closing and reopening the browser opens Today, not Sign in", async () => {
    const profile = newProfile();
    fake.log.length = 0;
    let { context, page } = await openApp(profile);
    try {
        console.log("step 1, before sign-in:", JSON.stringify(await storageReport(context, page)));
        await signIn(page);
        console.log("step 1, signed in:", JSON.stringify(await storageReport(context, page)));
        // 2. Close the whole browser: sessionStorage and memory go, like Android closing the app.
        await context.close();
        console.log("step 2, browser closed");
        // 3. Reopen with the same profile.
        ({ context, page } = await openApp(profile));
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

// Android can kill the app before Chrome writes a new cookie to disk. Each app open used to
// spend the refresh token for a new one, so a lost write left only a spent token, and sending
// it again later makes Supabase revoke the whole session: signed out on the next open.
test("Keep me signed in survives a reopen whose new refresh cookie was never saved", async () => {
    const profile = newProfile();
    fake.log.length = 0;
    let { context, page } = await openApp(profile);
    let firstCookies;
    try {
        await signIn(page);
        firstCookies = await context.cookies();
        await context.close();
        // Reopen once (this used to swap the refresh token)...
        ({ context, page } = await openApp(profile));
        assert.equal(await finalScreen(page), "today");
        await context.close();
        // ...but the phone lost that cookie write: the browser still has the first cookie.
        await new Promise((resolve) => setTimeout(resolve, fake.reuseIntervalMs + 500));
        ({ context, page } = await openApp(profile, (browser) => browser.addCookies(firstCookies)));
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
