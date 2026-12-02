# Deploying the Gymffeine website

A plain static site: no framework and no build step. It is separate from the app.

## Before you publish

1. In `site/config.js`, fill in what you want shown: `contact.whatsapp` (digits with country code),
   `contact.email`, and `about.founderName`, `about.city`, `about.founderNote`. Empty values stay hidden.
2. In `site/config.js`, confirm or change the proposed plans. Set `pricing.confirmed: true` to remove
   "Planned prices, not final". Set `pricing.noSetupFeeCancelAnytime: true` only if both are true.
3. Fill in the highlighted blanks in the app's `terms.html` and `privacy.html`. The website links to them.
4. Check how a new gym gets an account. "Create free account" opens the app, which has no sign-up screen.

## Render Static Site (free)

1. Push the `website` branch to GitHub.
2. In Render: **New** > **Static Site**, and choose this repository.
3. **Branch:** `website` (or `main` after you merge it).
4. **Root Directory:** leave empty.
5. **Build Command:** leave empty.
6. **Publish Directory:** `site`
7. **Create Static Site**, and note the address Render gives it.

## Add the address (canonical, sharing image, sitemap)

Run this once with the real address, then commit and push:

```
node tools/site-url.mjs https://YOUR-SITE.onrender.com
```

Until then the page has no canonical link or sitemap, and link previews may show no image.

## Your own domain

1. In the static site: **Settings** > **Custom Domains** > **Add Custom Domain**.
2. Create the DNS records Render shows at your domain registrar, then wait for **Verified**.
3. Run `node tools/site-url.mjs https://yourdomain` again, commit and push.

## Changing the app's address

Edit `APP_URL` in `site/config.js`. It is the only place.

## Updating screenshots

The images in `site/img/` are screenshots of the real app with made-up demo members and masked phone
numbers. Replace them with files of the same name and size.
