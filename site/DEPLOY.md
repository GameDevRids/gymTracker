# The Gymffeine homepage

A plain static site: no framework and no build step. It ships with the app: the app's Express
server serves this folder at `/home/` on Render, so there is nothing separate to deploy. Push the
app as usual and the homepage goes with it.

- A visitor to `/` with no saved session is sent to `/home/` by the app's `assets/js/boot.js`.
  Signed-in owners, the installed app, and any link with `?` or `#` (for example `/?signin`) open
  the app instead.
- "Sign in" opens `/?signin`. "Request access" goes to the Contact block, since accounts are
  opened by invitation (the app has no sign-up screen).
- The homepage loads none of the app's CSS or JS, and the app's service worker leaves `/home/`
  to the network. Everything here is self-hosted and has no inline script or style, because the
  app's Content Security Policy forbids them. Keep it that way when you edit.

## Before you publish

1. In `site/config.js`, fill in `contact.whatsapp` (digits with country code) and `contact.email`.
   "Request access" points at the Contact block, which shows nothing to reach you until these are set.
   Also `about.founderName`, `about.city`, `about.founderNote`. Empty values stay hidden.
2. In `site/config.js`, confirm or change the proposed plans. Set `pricing.confirmed: true` to remove
   "Planned prices, not final". Set `pricing.noSetupFeeCancelAnytime: true` only if both are true.
3. Fill in the highlighted blanks in the app's `terms.html` and `privacy.html`. The homepage links to them.

## The address (canonical, sharing image, sitemap)

If the app's address changes, run this once with the new homepage address, then commit:

```
node tools/site-url.mjs https://YOUR-APP-ADDRESS/home/
```

It writes the canonical link and sharing image into `site/index.html`, and the app's root
`robots.txt` and `sitemap.xml`.

## Later: the homepage on its own domain

If you want the homepage at, say, `https://gymffeine.in/` and the app elsewhere:

1. In Render: **New** > **Static Site** on this repository, **Publish Directory** `site`, no build command.
2. Add the custom domain there (**Settings** > **Custom Domains**) and create the DNS records it shows.
3. In `site/config.js`, set `APP_URL` to the app's full `https://` address, so Sign in, Terms and
   Privacy point at it.
4. Run `node tools/site-url.mjs https://gymffeine.in/` and put a `robots.txt` and `sitemap.xml` in
   `site/` for that host.
5. In the app, change `gymffeineHomeRedirect` in `assets/js/boot.js` to send visitors to the new
   address, and remove the `/home` lines from `server/server.js` and `sw.js`.

## Updating screenshots

The images in `site/img/` are screenshots of the real app with made-up demo members and masked phone
numbers. Replace them with files of the same name and size.
