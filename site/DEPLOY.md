# The Gymffeine homepage

A plain static site: no framework and no build step. It ships with the app: the app's Express
server serves this page at `/` (the canonical address is `https://gymffeine.in/`) and this
folder's files at `/home/`, so there is nothing separate to deploy. Push the app as usual and
the homepage goes with it.

- `/` is the homepage as real HTML for everyone, search engines included. `owner.js` sends a
  signed-in owner, the installed app, or a sign-in link's answer after `#` on to the app at `/app`.
- Links that used to open the app on `/` (`/?signin`, `/?signup`, confirm links with `?code=`)
  are sent to `/app` by the server. The old `/home/` address redirects permanently to `/`.
- Every file this page loads is under `/home/` (`/assets/` is the app's). Use `/home/...`
  paths in the HTML; module scripts load their neighbours relative to themselves.
- "Sign in" opens `/app?signin`. "Request access" goes to the Contact block, since accounts are
  opened by invitation (the app has no sign-up screen).
- The homepage loads none of the app's CSS or JS, and the app's service worker leaves it to the
  network. Everything here is self-hosted and has no inline script or style, because the app's
  Content Security Policy forbids them (the JSON-LD data block is not a script that runs). Keep it that way.
- `pages/<name>.html` is served at `/<name>` (for example `pages/pricing.html` at `/pricing`). A new
  page needs a unique title and description, a canonical link, at least 400 words, the shared footer
  (with a link to it added on every page) and a line in `sitemap.xml`; `server/test/seo.test.js` checks all of it.
  `pages/pricing.html` repeats the prices in `config.js` as plain text; the test fails until they match.
- `404.html` is the page the server sends, with status 404, for any unknown page address.

## Before you publish

1. In `site/config.js`, fill in `contact.whatsapp` (digits with country code) and `contact.email`.
   "Request access" points at the Contact block, which shows nothing to reach you until these are set.
   Also `about.founderName`, `about.city`, `about.founderNote`. Empty values stay hidden.
2. In `site/config.js`, confirm or change the proposed plans. Set `pricing.confirmed: true` to remove
   "Planned prices, not final". Set `pricing.noSetupFeeCancelAnytime: true` only if both are true.
3. Fill in the highlighted blanks in the app's `terms.html` and `privacy.html`. The homepage links to them.

## The address

The public address is fixed at `https://gymffeine.in`: `CANONICAL_ORIGIN` in `server/server.js`,
the canonical link and sharing image in `index.html`, and the root `robots.txt` and `sitemap.xml`.
The server permanently redirects `www.gymffeine.in` and the old `gym-tracker-fawn-rho.vercel.app` and `gym-pulse-fz99.onrender.com`
pages there (not `/api` or `/c`), and marks other `*.vercel.app` / `*.onrender.com` hosts noindex.
When you add a public page, add it to `sitemap.xml` with its `lastmod`.

Caching under `/home/`: fonts and files with a version in their name (`gsap-3.15.1.min.js`) for a year,
images for a week, other CSS and JS revalidated each time. When you update a vendored library, put its
new version in the file name; when you replace an image, a week-old copy may still be shown.

## Updating screenshots

The images in `site/img/` are screenshots of the real app with made-up demo members and masked phone
numbers. Replace them with files of the same name and size.
