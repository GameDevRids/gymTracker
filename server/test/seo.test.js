// The homepage's on-page SEO: title, description, headings, share tags and image, and JSON-LD that
// says only what the page shows (prices from site/config.js, the visible FAQ, no ratings or reviews).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import vm from "node:vm";

const read = (name, encoding = "utf8") => readFileSync(new URL(`../../${name}`, import.meta.url), encoding);
const html = read("site/index.html");
// As plain JSON: objects from another vm context fail deepEqual on their prototype alone.
const SITE = JSON.parse(vm.runInNewContext(`${read("site/config.js")}\n;JSON.stringify(SITE)`));
const text = (fragment) => fragment.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const meta = (key) => html.match(new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)">`))?.[1];

const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
const data = JSON.parse(blocks[0][1]);
const node = (type) => data["@graph"].find((item) => item["@type"] === type);

test("one title under 60 characters naming Gymffeine, one description under 155, one H1", () => {
    const titles = html.match(/<title>([^<]*)<\/title>/g);
    assert.equal(titles.length, 1);
    const title = text(titles[0]);
    assert.ok(title.length < 60, `${title.length}: ${title}`);
    assert.match(title, /^Gymffeine: gym management app/);
    const description = meta("description");
    assert.ok(description && description.length < 155, `${description?.length}`);
    assert.equal(html.match(/<h1[\s>]/g).length, 1);
});

test("headings never skip a level, and every image has alt text (empty only beside a visible name)", () => {
    let last = 1;
    for (const [, level] of html.slice(html.indexOf("<body")).matchAll(/<h([1-6])[\s>]/g)) {
        assert.ok(Number(level) <= last + 1, `h${level} after h${last}`);
        last = Number(level);
    }
    for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
        assert.match(tag, /\salt="/, tag);
        assert.match(tag, /\swidth="\d+" height="\d+"/, tag);
        if (/alt=""/.test(tag)) assert.match(tag, /mark-on-(light|dark)\.svg/, `only the logo beside the word Gymffeine is decorative: ${tag}`);
    }
});

test("Open Graph and Twitter tags point at the real 1200x630 share image on gymffeine.in", () => {
    for (const key of ["og:title", "og:description", "og:site_name", "og:image:alt", "twitter:title", "twitter:description", "twitter:image:alt"]) assert.ok(meta(key), key);
    assert.equal(meta("og:url"), "https://gymffeine.in/");
    assert.equal(meta("og:image"), "https://gymffeine.in/home/share.jpg");
    assert.equal(meta("twitter:image"), "https://gymffeine.in/home/share.jpg");
    assert.equal(meta("twitter:card"), "summary_large_image");
    assert.equal(meta("og:image:width"), "1200");
    assert.equal(meta("og:image:height"), "630");
    // The JPEG's own size, from its start-of-frame marker.
    const jpeg = read("site/share.jpg", null);
    let at = 2;
    while (!(jpeg[at] === 0xff && jpeg[at + 1] >= 0xc0 && jpeg[at + 1] <= 0xc2)) at += 2 + jpeg.readUInt16BE(at + 2);
    assert.deepEqual([jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)], [1200, 630]);
});

test("JSON-LD: one valid block with Organization, WebSite, SoftwareApplication and FAQPage; no ratings or reviews", () => {
    assert.equal(blocks.length, 1);
    assert.equal(data["@context"], "https://schema.org");
    assert.deepEqual(data["@graph"].map((item) => item["@type"]), ["Organization", "WebSite", "SoftwareApplication", "FAQPage"]);
    assert.doesNotMatch(blocks[0][1], /Rating|Review/, "there are no real reviews, so no review markup");
    const organization = node("Organization");
    assert.equal(organization.name, "Gymffeine");
    assert.equal(organization.url, "https://gymffeine.in/");
    assert.match(organization.logo, /^https:\/\/gymffeine\.in\/.+\.png$/);
    // Contact email only once the page shows one (site/config.js).
    assert.equal(organization.email, SITE.contact.email || undefined);
    assert.equal(node("SoftwareApplication").description, meta("description"));
});

test("JSON-LD offers are exactly the plans site/config.js shows on the page", () => {
    assert.deepEqual(node("SoftwareApplication").offers.map((offer) => ({
        name: offer.name, description: offer.description, price: Number(offer.price), currency: offer.priceCurrency,
        monthly: offer.priceSpecification ? Number(offer.priceSpecification.price) : 0
    })), SITE.pricing.plans.map((plan) => ({
        name: `${plan.name} plan`, description: plan.limit, price: plan.monthly, currency: "INR", monthly: plan.monthly
    })));
    // The page says these are planned prices until config.js marks them confirmed.
    assert.match(html, /<p id="price-draft"><strong>Planned prices, not final\.<\/strong>/);
});

test("JSON-LD FAQ is word for word the visible FAQ", () => {
    const visible = [...html.matchAll(/<summary><h3>([\s\S]*?)<\/h3><\/summary><p>([\s\S]*?)<\/p>/g)].map(([, q, a]) => [text(q), text(a)]);
    assert.ok(visible.length >= 5);
    assert.deepEqual(node("FAQPage").mainEntity.map((item) => [item.name, item.acceptedAnswer.text]), visible);
    assert.match(JSON.stringify(node("FAQPage")), /Automatic reminders, coming soon\./, "automatic WhatsApp is never claimed as available");
});

// ---------- The content pages (site/pages/*.html) and the links between public pages ----------

const slugs = readdirSync(new URL("../../site/pages/", import.meta.url)).filter((file) => file.endsWith(".html")).map((file) => file.slice(0, -5));
const pages = [["", html], ...slugs.map((slug) => [slug, read(`site/pages/${slug}.html`)])];
const metaOf = (page, key) => page.match(new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)">`))?.[1];
const wordsIn = (page) => text(page.match(/<main[\s\S]*?<\/main>/)[0].replace(/<[^>]+>/g, " ")).split(" ").filter((word) => /\w/.test(word)).length;

test("every public page has its own title, description and canonical on gymffeine.in", () => {
    assert.ok(slugs.length >= 4, "four or more content pages");
    for (const key of ["title", "description"]) {
        const values = pages.map(([, page]) => (key === "title" ? text(page.match(/<title>([^<]*)<\/title>/)[1]) : metaOf(page, "description")));
        assert.equal(new Set(values).size, values.length, `duplicate ${key}`);
    }
    for (const [slug, page] of pages.slice(1)) {
        const title = text(page.match(/<title>([^<]*)<\/title>/)[1]);
        assert.ok(title.length < 60, `${slug}: title ${title.length}`);
        assert.ok(metaOf(page, "description").length < 155, `${slug}: description`);
        assert.match(page, new RegExp(`<link rel="canonical" href="https://gymffeine\\.in/${slug}">`), slug);
        assert.equal(metaOf(page, "og:url"), `https://gymffeine.in/${slug}`);
        assert.equal(metaOf(page, "og:title"), title);
        assert.equal(metaOf(page, "og:image"), "https://gymffeine.in/home/share.jpg");
        assert.doesNotMatch(page, /noindex/, slug);
    }
});

test("content pages: one H1, headings in order, 400+ words, a Request access link and the shared footer", () => {
    for (const [slug, page] of pages.slice(1)) {
        assert.equal(page.match(/<h1[\s>]/g).length, 1, slug);
        let last = 1;
        for (const [, level] of page.slice(page.indexOf("<main")).matchAll(/<h([1-6])[\s>]/g)) {
            assert.ok(Number(level) <= last + 1, `${slug}: h${level} after h${last}`);
            last = Number(level);
        }
        assert.ok(wordsIn(page) >= 400, `${slug}: ${wordsIn(page)} words`);
        assert.match(page, /<a class="btn btn--primary" href="\/#contact-details">Request access/, slug);
        assert.doesNotMatch(page, /(?:src|href)="(?!#|\/|https?:|mailto:)/, `${slug}: no relative paths`);
        for (const tag of page.match(/<script[^>]*>/g)) assert.match(tag, /\ssrc="\/home\//, `${slug}: ${tag}`);
        assert.doesNotMatch(page, /<style|\sstyle=/, `${slug}: no inline styles`);
    }
    // Every public page links every content page from its footer, with descriptive text.
    for (const [slug, page] of pages) {
        const footer = page.match(/<footer[\s\S]*<\/footer>/)[0];
        for (const target of slugs) assert.match(footer, new RegExp(`<a href="/${target}">[A-Z][^<]{5,}</a>`), `${slug || "/"} footer -> ${target}`);
    }
    // Never "click here": link text says where it goes.
    for (const [slug, page] of pages) assert.doesNotMatch(page, />\s*(click here|here|read more|this page)\s*</i, slug || "/");
});

test("the pricing page shows exactly the plans in site/config.js, and says they are planned", () => {
    const pricing = read("site/pages/pricing.html");
    const rupees = (amount) => `₹${amount.toLocaleString("en-IN")}`;
    for (const plan of SITE.pricing.plans) {
        assert.match(pricing, new RegExp(`<h2 class="t-card">${plan.name} plan</h2><span class="t-stat">${rupees(plan.monthly)}${plan.monthly ? " a month" : ""}</span><p>${plan.limit}`), plan.name);
        if (plan.yearly) assert.ok(pricing.includes(`${rupees(plan.yearly)} a year`), `${plan.name} yearly`);
    }
    assert.equal(pricing.match(/<h2 class="t-card">/g).length, SITE.pricing.plans.length, "no other plan");
    for (const item of SITE.pricing.includes) assert.ok(pricing.includes(`<li>${item}</li>`), item);
    if (!SITE.pricing.confirmed) assert.match(pricing, /<strong>Planned prices, not final\.<\/strong>/);
    assert.match(metaOf(pricing, "description"), new RegExp(`₹${SITE.pricing.plans[1].monthly}`));
});

test("WhatsApp automation is never claimed as available on a public page", () => {
    for (const [slug, page] of pages) {
        // Each sentence (or heading) that pairs "automatic" with reminders or WhatsApp says it is not here yet.
        const sentences = text(page.slice(page.indexOf("<body")).replace(/<\/(h\d|li|p|summary)>/g, ". ")).split(/(?<=[.!?])\s+/);
        for (const sentence of sentences.filter((line) => /automatic/i.test(line) && /remind|whatsapp|messag/i.test(line) && !/\?\.?$/.test(line))) {
            assert.match(sentence, /coming soon|not automatic yet|not available yet|Not yet/i, `${slug || "/"}: ${sentence}`);
        }
    }
});

process.env.NODE_ENV = "test";
process.env.HOST = "127.0.0.1";
process.env.SUPABASE_URL ||= "https://your-project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "your_service_role_key";
const { app } = await import("../server.js");
let server;
let baseUrl;
before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

test("content pages are served at /<name>, indexable; /<name>/ redirects once", async () => {
    for (const slug of slugs) {
        const response = await fetch(`${baseUrl}/${slug}`, { redirect: "manual" });
        assert.equal(response.status, 200, slug);
        assert.equal(response.headers.get("x-robots-tag"), null, slug);
        assert.match(response.headers.get("content-security-policy"), /script-src 'self'(;|$)/);
        assert.equal(await response.text(), read(`site/pages/${slug}.html`));
        const slash = await fetch(`${baseUrl}/${slug}/`, { redirect: "manual" });
        assert.equal(slash.status, 301, `${slug}/`);
        assert.equal(slash.headers.get("location"), `/${slug}`);
    }
    assert.equal((await fetch(`${baseUrl}/pages/pricing.html`, { headers: { Accept: "text/html" } })).status, 404, "one address per page");
});

test("crawl: every internal link and file on every public page answers 200 with no redirect", async () => {
    const seen = new Map();
    for (const [slug, page] of pages) {
        for (const [, link] of page.matchAll(/(?:href|src|srcset)="(\/[^"#]*)/g)) {
            if (link === "" || seen.has(link)) continue;
            const response = await fetch(`${baseUrl}${link}`, { redirect: "manual", headers: { Accept: "text/html,*/*" } });
            seen.set(link, response.status);
            assert.equal(response.status, 200, `${slug || "/"} -> ${link}`);
        }
    }
    assert.ok(seen.size > 30);
});
test("cache: fonts and versioned files for a year, images for a week, other CSS and JS revalidated", async () => {
    const cache = async (path) => (await fetch(`${baseUrl}${path}`)).headers.get("cache-control");
    assert.equal(await cache("/home/assets/fonts/mukta-400-latin.woff2"), "public, max-age=31536000, immutable");
    assert.equal(await cache("/home/assets/vendor/gsap-3.15.1.min.js"), "public, max-age=31536000, immutable");
    assert.equal(await cache("/home/img/members-phone.webp"), "public, max-age=604800");
    assert.equal(await cache("/home/share.jpg"), "public, max-age=604800");
    assert.equal(await cache("/home/assets/page.css"), "public, max-age=0");
    assert.equal(await cache("/home/assets/home.js"), "public, max-age=0");
});
test("no redirect chains: every old or alternate address lands on a 200 page in one hop", async () => {
    for (const from of ["/home", "/home/", "/home/index.html", "/home/?utm_source=x", "/app/", "/?signin", "/?code=abc", ...slugs.map((slug) => `/${slug}/`)]) {
        const first = await fetch(`${baseUrl}${from}`, { redirect: "manual" });
        assert.ok([301, 302].includes(first.status), `${from}: ${first.status}`);
        const second = await fetch(new URL(first.headers.get("location"), baseUrl), { redirect: "manual" });
        assert.equal(second.status, 200, `${from} -> ${first.headers.get("location")} -> ${second.status}`);
    }
});