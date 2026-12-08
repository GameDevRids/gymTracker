// Writes the homepage's public address into the places that need an absolute URL: canonical,
// og:url and the sharing image in site/index.html, and the app's root sitemap.xml and robots.txt
// (the homepage ships with the app, so those two live at the app's root). Safe to run again.
// Usage: node tools/site-url.mjs https://your-app.onrender.com/home/
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const page = new URL(process.argv[2] ?? "");
if (page.protocol !== "https:") throw new Error("Give the homepage's https:// address, e.g. https://example.com/home/.");
if (!page.pathname.endsWith("/")) page.pathname += "/";
const url = page.href;
const file = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));

const marker = /<!-- canonical: [^>]*-->|<link rel="canonical"[^>]*>\n<meta property="og:url"[^>]*>/;
let html = readFileSync(file("site/index.html"), "utf8");
if (!marker.test(html)) throw new Error("The canonical line is missing from site/index.html.");
html = html
    .replace(marker, `<link rel="canonical" href="${url}">\n<meta property="og:url" content="${url}">`)
    .replace(/(<meta (?:property="og:image"|name="twitter:image") content=")[^"]*(")/g, `$1${url}share.jpg$2`);
writeFileSync(file("site/index.html"), html);
writeFileSync(file("sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${url}</loc></url>\n</urlset>\n`);
// The app's screens carry <meta name="robots" content="noindex">; the API and entrance pages are skipped.
writeFileSync(file("robots.txt"), `User-agent: *\nDisallow: /api/\nDisallow: /c/\nAllow: /\n\nSitemap: ${page.origin}/sitemap.xml\n`);
console.log(`Homepage address set to ${url}`);
