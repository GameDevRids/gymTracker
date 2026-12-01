// Measures what a phone sees on each main page: API requests, time to first useful content and
// console errors, on Slow 4G with a 4x slower CPU. Real Gymffeine server + fake Supabase + demo
// data (no real data). Run: node e2e/measure.js [label]   (writes e2e/measure-<label>.json)
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { newProfile, open, signIn, startApp, throttle } from "./harness.js";

const label = process.argv[2] || "run";
const PAGES = { Today: "overview", Members: "members", "Check-in": "scan", "Check-in (poster)": "scan", Renewals: "renewals" };
const { baseUrl, stop } = await startApp();
const profile = newProfile();
{
    const { context, page } = await open(profile);
    await signIn(page, baseUrl);
    await context.close();
}

const watch = (page) => {
    const log = { requests: [], errors: [] };
    page.on("request", (request) => { const url = new URL(request.url()); if (url.pathname.startsWith("/api/")) log.requests.push(`${request.method()} ${url.pathname}${url.search}`); });
    page.on("console", (message) => { if (message.type() === "error") log.errors.push(message.text()); });
    page.on("pageerror", (error) => log.errors.push(`pageerror: ${error.message}`));
    return log;
};
const byEndpoint = (list) => list.reduce((counts, entry) => ({ ...counts, [entry]: (counts[entry] || 0) + 1 }), {});

// A page is useful once it has text and no skeleton or "Loading" placeholder left on it.
const usefulNow = (page) => page.evaluate(() => {
    const root = document.querySelector("#page-content");
    return Boolean(root && root.textContent.trim().length > 20 && !root.querySelector(".skeleton-list, .skeleton-block") && !/Loading/.test(root.textContent));
}).catch(() => false);

const results = {};
// "expired": the saved access token has run out, so the app must restore the session first.
const RUNS = [...Object.entries(PAGES).map(([name, view]) => [name, view, false]), ["Today (expired token)", "overview", true]];
for (const [name, view, expired] of RUNS) {
    const { context, page } = await open(profile, undefined, { method: name.includes("poster") ? "entrance_poster" : undefined });
    if (expired) await context.addInitScript(() => {
        try {
            const note = JSON.parse(localStorage.getItem("gympulse.session-hint") || "null");
            if (note) { note.expiresAt = 1; localStorage.setItem("gympulse.session-hint", JSON.stringify(note)); }
        } catch { /* no note */ }
    });
    await throttle(page);
    const log = watch(page);
    const started = Date.now();
    await page.goto(`${baseUrl}/#${view}`, { waitUntil: "commit" });
    let usefulMs = null;
    while (Date.now() - started < 60000) {
        if (await usefulNow(page)) { usefulMs = Date.now() - started; break; }
        await page.waitForTimeout(50);
    }
    await page.waitForTimeout(name.includes("poster") ? 70000 : 6000);
    results[name] = { requests: log.requests.length, usefulMs, errors: log.errors.length, errorTexts: [...new Set(log.errors)], byEndpoint: byEndpoint(log.requests) };
    await context.close();
}

// Tapping through the four bottom tabs and back to Today: requests made by the page views alone.
{
    const { context, page } = await open(profile);
    await throttle(page);
    await page.goto(`${baseUrl}/#overview`);
    await page.waitForTimeout(5000);
    const log = watch(page);
    for (const view of ["members", "scan", "renewals", "overview"]) {
        await page.click(`.mobile-nav-link[data-view="${view}"]`);
        await page.waitForTimeout(1500);
    }
    await page.waitForTimeout(6000);
    results["Tab tour (4 taps)"] = { requests: log.requests.length, usefulMs: null, errors: log.errors.length, errorTexts: [...new Set(log.errors)], byEndpoint: byEndpoint(log.requests) };
    await context.close();
}
await stop();
writeFileSync(fileURLToPath(new URL(`measure-${label}.json`, import.meta.url)), JSON.stringify(results, null, 2));
console.log(`\n${label}: page | API requests | first useful content (ms) | console errors`);
for (const [name, r] of Object.entries(results)) console.log(`${name.padEnd(22)} | ${String(r.requests).padStart(3)} | ${String(r.usefulMs).padStart(6)} | ${r.errors}`);
process.exit(0);
