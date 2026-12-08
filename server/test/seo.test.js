// The homepage's on-page SEO: title, description, headings, share tags and image, and JSON-LD that
// says only what the page shows (prices from site/config.js, the visible FAQ, no ratings or reviews).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
