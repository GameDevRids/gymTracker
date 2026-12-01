// Screenshots of Today, Members, Check-in and Renewals at 360 px and 1280 px (demo data), plus a
// layout check on each: sideways overflow, buttons whose text wraps onto two lines, and touch
// targets under 44 px. Run: node e2e/screenshots.js <outDir>
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { newProfile, open, signIn, startApp } from "./harness.js";

const out = process.argv[2] || "screenshots";
mkdirSync(out, { recursive: true });
const PAGES = { today: "overview", members: "members", checkin: "scan", renewals: "renewals" };
const SIZES = { "360": { width: 360, height: 740 }, "1280": { width: 1280, height: 800 } };

const { baseUrl, stop } = await startApp();
const profile = newProfile();
{
    const { context, page } = await open(profile);
    await signIn(page, baseUrl);
    await context.close();
}

function layoutProblems() {
    const problems = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth + 1) problems.push(`page scrolls sideways (${root.scrollWidth} > ${root.clientWidth})`);
    const visible = (element) => element.checkVisibility() && element.getBoundingClientRect().width > 0;
    for (const element of document.querySelectorAll("#page-content button, #page-content .button, #page-content a.button")) {
        if (!visible(element)) continue;
        const label = element.textContent.trim().slice(0, 30);
        const range = document.createRange();
        range.selectNodeContents(element);
        const lines = element.children.length ? 1 : new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
        if (lines > 1 && !element.matches(".attention-item, .tab-button")) problems.push(`wrapped button: "${label}"`);
        const box = element.getBoundingClientRect();
        if (window.innerWidth < 600 && Math.min(box.width, box.height) < 44 && !element.matches(".text-button")) problems.push(`small target ${Math.round(box.width)}x${Math.round(box.height)}: "${label}"`);
        if (box.right > window.innerWidth + 1 && !element.closest(".status-chips")) problems.push(`off-screen button: "${label}"`);
    }
    return [...new Set(problems)];
}

for (const [size, viewport] of Object.entries(SIZES)) {
    const { context, page } = await open(profile, viewport);
    const errors = [];
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${baseUrl}/#overview`);
    await page.waitForTimeout(2500);
    for (const [name, view] of Object.entries(PAGES)) {
        await page.evaluate((hash) => { location.hash = hash; }, view);
        await page.evaluate((id) => document.querySelector(`[data-view="${id}"]`)?.click(), view);
        await page.waitForTimeout(1500);
        await page.screenshot({ path: join(out, `${name}-${size}.png`), fullPage: false });
        const problems = await page.evaluate(layoutProblems);
        console.log(`${name}-${size}: ${problems.length ? problems.join("; ") : "ok"}`);
    }
    if (errors.length) console.log(`console errors at ${size}: ${[...new Set(errors)].join(" | ")}`);
    await context.close();
}
await stop();
process.exit(0);
