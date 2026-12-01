// Shared by measure.js and screenshots.js: the real Gymffeine server on a free port, backed by the
// fake Supabase and the demo data in demoFixtures.js, driven by installed Chrome (or Chromium).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { DEMO_EMAIL, DEMO_PASSWORD, startFakeSupabase } from "./fakeSupabase.js";
import { installDemoApi } from "./demoFixtures.js";

const serverDir = fileURLToPath(new URL("..", import.meta.url));
const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";

export async function startApp() {
    const probe = createServer();
    await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    const baseUrl = `http://127.0.0.1:${port}`;
    const fake = await startFakeSupabase();
    const app = spawn(process.execPath, ["server.js"], {
        cwd: serverDir,
        env: { ...process.env, DOTENV_CONFIG_PATH: join(tmpdir(), "gymffeine-harness-no-env"), NODE_ENV: "development", HOST: "127.0.0.1", PORT: String(port), SUPABASE_URL: fake.url, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_harness_fake_key", SENTRY_DSN: "", DEMO_PASSWORD: "", LOG_LEVEL: "silent" },
        stdio: ["ignore", "ignore", "inherit"]
    });
    for (let tries = 0; ; tries += 1) {
        try { if ((await fetch(`${baseUrl}/health`)).ok) break; } catch { /* starting */ }
        if (tries > 100) throw new Error("server did not start");
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { baseUrl, stop: async () => { app.kill(); await fake.close(); } };
}

export const newProfile = () => mkdtempSync(join(tmpdir(), "gymffeine-harness-"));

/** A browser on this profile with demo data and no web fonts; viewport = { width, height }. */
export async function open(profile, viewport = { width: 390, height: 800 }, { method } = {}) {
    const context = await chromium.launchPersistentContext(profile, {
        headless: true, viewport,
        ...(process.platform === "win32" && existsSync(chrome) ? { channel: "chrome" } : {})
    });
    await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: "text/css", body: "" }));
    await installDemoApi(context, { method });
    return { context, page: context.pages()[0] || await context.newPage() };
}

export async function signIn(page, baseUrl) {
    await page.goto(baseUrl);
    await page.fill("#login-email", DEMO_EMAIL);
    await page.fill("#login-password", DEMO_PASSWORD);
    await page.click('#login-form button[type="submit"]');
    await page.waitForFunction(() => document.querySelector("#current-page")?.textContent.trim() === "Today", null, { timeout: 30000 });
    await page.waitForTimeout(1500);
}

/** Lighthouse's "Slow 4G" (150 ms round trip, 1.6 Mbit/s down, 750 kbit/s up) and a 4x slower CPU. */
export async function throttle(page) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
}
