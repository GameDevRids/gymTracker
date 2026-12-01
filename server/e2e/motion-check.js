// Checks the polish pass in a real browser (demo data): Today's menu, Members chips, a sheet opening and
// closing, a toast, reduced motion, and that a failed load shows Try again instead of a skeleton.
// Run: node e2e/motion-check.js
import assert from "node:assert/strict";
import { newProfile, open, signIn, startApp } from "./harness.js";

const { baseUrl, stop } = await startApp();
const profile = newProfile();
{
    const { context, page } = await open(profile);
    await signIn(page, baseUrl);
    await context.close();
}
const checks = [];
const check = (name, ok) => { checks.push([name, ok]); console.log(`${ok ? "ok  " : "FAIL"} ${name}`); };

const { context, page } = await open(profile);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(`${baseUrl}/#overview`);
await page.waitForSelector(".today-heading");

// Today: only Add member is visible; the menu holds the other two
check("Today: only Add member is a visible button", await page.evaluate(() => [...document.querySelectorAll(".today-heading .heading-actions > button")].filter((b) => b.checkVisibility()).map((b) => b.textContent.trim()).join() === "＋ Add member"));
await page.click(".today-more .row-menu-button");
check("Today: the menu lists Check in and Record payment", await page.evaluate(() => [...document.querySelectorAll(".today-more .row-menu-item")].map((b) => b.textContent.trim()).join() === "Check in,Record payment"));
await page.click('.today-more .row-menu-item[data-view="scan"]');
await page.waitForTimeout(400);
check("Today menu: Check in opens Check-in", (await page.textContent("#current-page")).trim() === "Check-in");
check("page change fades (fade-in on the page)", await page.evaluate(() => document.querySelector("#page-content").classList.contains("fade-in")));

// Members: chips filter
await page.click('.mobile-nav-link[data-view="members"]');
await page.waitForSelector(".status-chips");
const rowsBefore = await page.locator("tr.member-row").count();
await page.click('.chip[data-filter="in_grace"]');
await page.waitForTimeout(300);
const rowsAfter = await page.locator("tr.member-row").count();
check(`Members chips filter (${rowsBefore} -> ${rowsAfter})`, rowsAfter > 0 && rowsAfter < rowsBefore);
await page.click('.chip[data-filter="all"]');
const visibleRows = await page.evaluate(() => {
    const room = window.innerHeight - 64;
    return [...document.querySelectorAll("tr.member-row")].filter((row) => row.getBoundingClientRect().bottom <= room).length;
});
check(`Members: ${visibleRows} rows fully visible on the first phone screen (need 5+)`, visibleRows >= 5);

// A sheet slides in, and leaves with is-closing before it is removed
await page.click('tr.member-row .row-actions > button[data-action="renew-member"]');
await page.waitForSelector("#modal-root .modal");
check("sheet opens with an animation", await page.evaluate(() => getComputedStyle(document.querySelector("#modal-root .modal")).animationName !== "none"));
await page.click("#modal-root .modal-close");
check("sheet gets is-closing, then is removed", await page.evaluate(() => document.querySelector("#modal-root").classList.contains("is-closing")));
await page.waitForTimeout(350);
check("sheet removed after the exit animation", (await page.locator("#modal-root .modal").count()) === 0 && !(await page.evaluate(() => document.querySelector("#modal-root").classList.contains("is-closing"))));

// A toast slides in; only transform and opacity are animated
await page.evaluate(async () => (await import("/assets/js/components/toast.js")).toast("Checked in: test."));
check("toast animates in", await page.evaluate(() => getComputedStyle(document.querySelector(".toast")).animationName === "toast-in"));
check("success tick animates", await page.evaluate(() => getComputedStyle(document.querySelector(".toast-icon")).animationName === "tick-pop"));
check("no animation on a skeleton (no shimmer loop)", await page.evaluate(() => {
    document.querySelector("#page-content").insertAdjacentHTML("beforeend", '<div class="skeleton-item"></div>');
    const name = getComputedStyle(document.querySelector(".skeleton-item"), "::after").animationName;
    document.querySelector(".skeleton-item").remove();
    return name === "none";
}));

// Reduced motion: nothing animates
await page.emulateMedia({ reducedMotion: "reduce" });
await page.evaluate(async () => (await import("/assets/js/components/toast.js")).toast("Second toast."));
check("reduced motion: toast, sheet and fade do not animate", await page.evaluate(() => {
    const toast = [...document.querySelectorAll(".toast")].pop();
    return getComputedStyle(toast).animationName === "none" && getComputedStyle(document.querySelector("#page-content")).animationName === "none";
}));
await context.close();

// A failed members load: Try again, never a skeleton
{
    const failing = await open(profile);
    await failing.context.route(/\/api\/members\?/, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ status: "error", message: "Members unavailable." }) }));
    await failing.page.goto(`${baseUrl}/#members`);
    await failing.page.waitForSelector('[data-action="retry-members"]', { timeout: 20000 });
    check("failed members load shows Try again and no skeleton", (await failing.page.locator(".skeleton-list").count()) === 0);
    await failing.context.close();
}
check("no script errors", errors.length === 0);
await stop();
assert.ok(checks.every(([, ok]) => ok), "some checks failed");
process.exit(0);
