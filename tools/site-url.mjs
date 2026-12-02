// Writes the marketing site's public address into the places that need an absolute URL:
// canonical, og:url, the sharing image, sitemap.xml and robots.txt. Safe to run again.
// Usage: node tools/site-url.mjs https://example.onrender.com
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const base = new URL(process.argv[2] ?? "");
if (base.protocol !== "https:") throw new Error("Give the site's https:// address.");
const url = `${base.origin}/`;
const site = (name) => fileURLToPath(new URL(`../site/${name}`, import.meta.url));

const marker = /<!-- canonical: [^>]*-->|<link rel="canonical"[^>]*>\n<meta property="og:url"[^>]*>/;
let html = readFileSync(site("index.html"), "utf8");
if (!marker.test(html)) throw new Error("The canonical line is missing from site/index.html.");
html = html
    .replace(marker, `<link rel="canonical" href="${url}">\n<meta property="og:url" content="${url}">`)
    .replace(/(<meta (?:property="og:image"|name="twitter:image") content=")[^"]*(")/g, `$1${url}share.jpg$2`);
writeFileSync(site("index.html"), html);
writeFileSync(site("sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${url}</loc></url>\n</urlset>\n`);
writeFileSync(site("robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${url}sitemap.xml\n`);
console.log(`Site address set to ${url}`);
