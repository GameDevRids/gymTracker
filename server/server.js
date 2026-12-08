import "dotenv/config";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import compression from "compression";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { httpLogger, logger } from "./config/logger.js";
import { captureException, flushQueued } from "./config/monitoring.js";
import databaseRouter from "./routes/database.js";
import membersRouter from "./routes/members.js";
import plansRouter from "./routes/plans.js";
import membershipsRouter from "./routes/memberships.js";
import paymentsRouter from "./routes/payments.js";
import messageTemplatesRouter from "./routes/messageTemplates.js";
import gymSettingsRouter from "./routes/gymSettings.js";
import summaryRouter from "./routes/summary.js";
import enquiriesRouter from "./routes/enquiries.js";
import exportRouter from "./routes/export.js";
import clientErrorsRouter from "./routes/clientErrors.js";
import accountRouter from "./routes/account.js";
import { startGymDeletionSweep, warnIfNoSupportWhatsApp } from "./services/accountService.js";
import attendanceRouter from "./routes/attendance.js";
import memberDevicesRouter from "./routes/memberDevices.js";
import memberPhotosRouter from "./routes/memberPhotos.js";
import { createEntranceRouter } from "./routes/entrance.js";
import whatsappRouter from "./routes/whatsapp.js";
import internalRouter from "./routes/internal.js";
import authRouter from "./routes/auth.js";
import { requireAuth } from "./middleware/requireAuth.js";
import { requireDemoAuth } from "./middleware/demoAuth.js";
import { createAuthRateLimit, createRefreshRateLimit } from "./middleware/authRateLimit.js";
import { supabaseClient, supabaseConfigured, supabaseConfigurationError } from "./config/database.js";
import { whatsappConfig } from "./config/whatsappConfig.js";
import { resolveListenAddress } from "./config/listen.js";

export const app = express();
const { host, port, hostSource, portSource } = resolveListenAddress();
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const currentFile = fileURLToPath(import.meta.url);
const projectDir = path.resolve(currentDir, "..");
const allowedOrigins = new Set(whatsappConfig.allowedOrigins);
// Not fatal: the API answers 503 naming the variable, and /health still works.
if (supabaseConfigurationError) logger.warn(`Database not configured: ${supabaseConfigurationError}`);

/** The Supabase project's origin, where member photos' signed URLs point; "" if not configured. */
export function photoImageOrigin(value = process.env.SUPABASE_URL) {
    try {
        const url = new URL(String(value || "").trim());
        return ["https:", "http:"].includes(url.protocol) ? url.origin : "";
    } catch {
        return "";
    }
}

export const CANONICAL_ORIGIN = "https://gymffeine.in";
// Old public addresses: pages move to gymffeine.in for good. The API and the entrance pages stay
// (a 301 breaks a POST, and cron jobs, Meta's webhook and printed QR posters may use the old host).
const MOVED_HOSTS = new Set(["gym-tracker-fawn-rho.vercel.app", "gym-pulse-fz99.onrender.com", "www.gymffeine.in"]);
const STAYS_ON_HOST = /^\/(api|c)(\/|$)/;
// The old homepage address goes straight to the new one: one redirect, not two.
const OLD_HOMEPAGE = /^\/home(\/|\/index\.html)?$/;

/** 301s old hosts to gymffeine.in; marks the API, entrance pages and any other host noindex. */
export function canonicalHost(request, response, next) {
    const hostname = String(request.hostname || "").toLowerCase();
    const stays = STAYS_ON_HOST.test(request.path);
    if (MOVED_HOSTS.has(hostname) && !stays && (request.method === "GET" || request.method === "HEAD")) {
        const at = request.originalUrl.indexOf("?");
        const target = OLD_HOMEPAGE.test(request.path) ? `/${at === -1 ? "" : request.originalUrl.slice(at)}` : request.originalUrl;
        return response.redirect(301, CANONICAL_ORIGIN + target);
    }
    // Vercel previews, Render, and the old hosts' API: reachable, never in search.
    if (stays || MOVED_HOSTS.has(hostname) || /\.(vercel\.app|onrender\.com)$/.test(hostname)) {
        response.setHeader("X-Robots-Tag", "noindex");
    }
    return next();
}

app.set("trust proxy", 1);
app.disable("x-powered-by");
// Vercel may freeze the function as soon as the response ends, so Sentry events captured during
// the request are sent first. Render keeps running, so it does not wait.
if (process.env.VERCEL) {
    app.use((_request, response, next) => {
        const end = response.end;
        response.end = function endAfterFlush(...args) {
            flushQueued().catch(() => {}).finally(() => end.apply(this, args));
            return this;
        };
        next();
    });
}
app.use(httpLogger);
app.use(canonicalHost);
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
            styleSrcAttr: ["'unsafe-inline'"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            // Member photos are shown from short-lived signed Supabase Storage URLs.
            imgSrc: ["'self'", "data:", "blob:", ...(photoImageOrigin() ? [photoImageOrigin()] : [])],
            connectSrc: ["'self'"]
        }
    }
}));
app.use(compression());
app.use(requireDemoAuth());
// Every phone on the gym Wi-Fi shares one IP and the front desk polls for check-ins, so the
// general limit is generous; sign-in keeps its own strict limit below.
// shortcut: counted in memory, so per instance on serverless hosts; move to SupabaseRateLimitStore if abused there.
app.use("/api", rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 1000,
    // Entrance scans have their own per-user limit (routes/attendance.js); every device on
    // the gym Wi-Fi shares one IP, so a busy morning must not lock the whole gym out.
    skip: (request) => request.path === "/attendance/scan",
    standardHeaders: true,
    legacyHeaders: false
}));
// shortcut: counted in memory, so per instance on serverless hosts; move to SupabaseRateLimitStore if abused there.
app.use("/api/whatsapp/send", rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false
}));
// Meta's webhook (delivery updates, replies) and the daily scheduler call have their own limits.
app.use("/api/whatsapp/webhook", rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));
app.use("/api/internal", rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false }));
app.use("/api/auth/login", createAuthRateLimit());
app.use("/api/auth/refresh", createRefreshRateLimit());
app.use((request, response, next) => {
    const origin = request.get("Origin");
    if (origin && allowedOrigins.has(origin)) {
        response.setHeader("Access-Control-Allow-Origin", origin);
        response.setHeader("Vary", "Origin");
        response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Hub-Signature-256, X-WhatsApp-To, X-WhatsApp-Caption");
    }
    if (request.method === "OPTIONS") {
        return origin && allowedOrigins.has(origin) ? response.sendStatus(204) : response.sendStatus(403);
    }
    if (request.path.startsWith("/api/whatsapp/send") && (!origin || !allowedOrigins.has(origin))) {
        return response.status(403).json({ error: "WhatsApp sends require a browser origin listed in WHATSAPP_ALLOWED_ORIGINS." });
    }
    next();
});

app.use("/api/whatsapp/webhook", express.raw({ type: "application/json", limit: "1mb" }));
app.use(express.json({ limit: "1mb" }));
app.use("/api/auth", authRouter);
// Browser errors for Sentry; no sign-in, so errors on the sign-in screen are reported too.
app.use("/api/client-errors", clientErrorsRouter);
// Daily jobs (maintenance, automatic WhatsApp), called by an outside scheduler with X-Cron-Secret (no sign-in).
app.use("/api/internal", internalRouter);
app.use("/api", databaseRouter);
app.use("/api/members", requireAuth(), membersRouter);
app.use("/api/plans", requireAuth(), plansRouter);
app.use("/api/memberships", requireAuth(), membershipsRouter);
app.use("/api/payments", requireAuth(), paymentsRouter);
app.use("/api/message-templates", requireAuth(), messageTemplatesRouter);
app.use("/api/gym-settings", requireAuth(), gymSettingsRouter);
app.use("/api/summary", requireAuth(), summaryRouter);
app.use("/api/enquiries", requireAuth(), enquiriesRouter);
// The account page and the full data download still work while a gym waits to be erased.
app.use("/api/account", requireAuth({ allowNoGym: true, allowPendingDeletion: true }), accountRouter);
app.use("/api/export", requireAuth({ allowPendingDeletion: true }), exportRouter);
app.use("/api/attendance", requireAuth(), attendanceRouter);
app.use("/api/member-devices", requireAuth(), memberDevicesRouter);
app.use("/api/member-photos", requireAuth(), memberPhotosRouter);
// The public entrance poster page and its check-in calls (no login; own rate limits).
app.use("/c", createEntranceRouter());
app.use("/api/whatsapp", (request, response, next) => {
    if (request.path === "/webhook" || request.path.startsWith("/webhook/")) return next();
    return requireAuth()(request, response, next);
});
app.use("/api/whatsapp", whatsappRouter);
app.use("/assets", express.static(path.join(projectDir, "assets")));
app.use("/data", express.static(path.join(projectDir, "data")));
app.get("/manifest.webmanifest", (_request, response) => response.sendFile(path.join(projectDir, "manifest.webmanifest")));
app.get("/sw.js", (_request, response) => {
    response.setHeader("Service-Worker-Allowed", "/");
    response.sendFile(path.join(projectDir, "sw.js"));
});
const siteDir = path.join(projectDir, "site");
/** The "?..." part of the address, or "". */
const queryOf = (request) => {
    const at = request.originalUrl.indexOf("?");
    return at === -1 ? "" : request.originalUrl.slice(at);
};
/** Pages get the homepage's 404 page; the API and anything else get JSON. Both are status 404. */
const notFound = (request, response) => {
    if (request.method === "GET" && !STAYS_ON_HOST.test(request.path) && request.accepts(["json", "html"]) === "html") {
        return response.status(404).sendFile(path.join(siteDir, "404.html"));
    }
    return response.status(404).json({ error: "Not found." });
};
/**
 * Caching for the public site's files under /home/. Fonts and files with a version in their name
 * (gsap-3.15.1.min.js) never change under that name: a year. Images can be replaced under the same
 * name (site/DEPLOY.md): a week. Unversioned CSS and JS keep the default: revalidated by ETag.
 */
export function siteCacheHeaders(response, file) {
    if (/\.woff2$|-\d+\.\d+\.\d+(\.min)?\.(js|css)$/.test(file)) response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    else if (/\.(webp|avif|png|jpe?g|svg)$/.test(file)) response.setHeader("Cache-Control", "public, max-age=604800");
}
/** The app's single page: never in search. */
const sendApp = (_request, response) => {
    response.setHeader("X-Robots-Tag", "noindex");
    response.sendFile(path.join(projectDir, "index.html"));
};
app.get("/index.html", sendApp);
// The page a password-reset email opens; the app reads the link from the address after "#".
app.get("/reset-password", sendApp);
// The app. /app/ would break its relative asset paths, so it goes to /app.
app.get("/app", (request, response) => (request.path === "/app" ? sendApp(request, response) : response.redirect(301, `/app${queryOf(request)}`)));
// Links the app used to own on "/" (Sign in, sign-up and confirm-email links) still open it.
const APP_QUERY_KEYS = new Set(["signin", "signup", "app", "code", "token_hash", "type", "error", "error_code", "error_description"]);
// The homepage, as real HTML for everyone; site/owner.js sends a signed-in owner on to /app.
app.get("/", (request, response) => {
    if (Object.keys(request.query).some((key) => APP_QUERY_KEYS.has(key))) return response.redirect(302, `/app${queryOf(request)}`);
    return response.sendFile(path.join(siteDir, "index.html"));
});
// The homepage used to live at /home/; its files (CSS, JS, images, share.jpg) still do.
app.get(["/home", "/home/index.html"], (request, response) => response.redirect(301, `/${queryOf(request)}`));
// Its notes for whoever edits it (DEPLOY.md) and its 404 page are not served as pages here.
app.use("/home", (request, response, next) => (/\.md$|^\/404\.html$/i.test(request.path) ? notFound(request, response) : next()));
app.use("/home", express.static(siteDir, { index: false, redirect: false, setHeaders: siteCacheHeaders }));
app.get("/robots.txt", (_request, response) => response.sendFile(path.join(projectDir, "robots.txt")));
app.get("/sitemap.xml", (_request, response) => response.sendFile(path.join(projectDir, "sitemap.xml")));
// The draft Privacy Policy and Terms of Service, readable without signing in.
app.get("/privacy", (_request, response) => response.sendFile(path.join(projectDir, "privacy.html")));
app.get("/terms", (_request, response) => response.sendFile(path.join(projectDir, "terms.html")));
app.get("/health", (_request, response) => response.json({ status: "ok" }));
app.get("/health/db", async (_request, response) => {
    if (!supabaseConfigured || !supabaseClient) {
        return response.status(503).json({ status: "error", message: "Database unavailable." });
    }

    try {
        const { error } = await supabaseClient.from("members").select("id").limit(1);
        if (error) {
            return response.status(503).json({ status: "error", message: "Database unavailable." });
        }
        return response.json({ status: "ok" });
    } catch {
        return response.status(503).json({ status: "error", message: "Database unavailable." });
    }
});
// Public content pages: site/pages/<name>.html at /<name> (each one listed in sitemap.xml).
const contentPages = new Set(readdirSync(path.join(siteDir, "pages")).filter((file) => file.endsWith(".html")).map((file) => file.slice(0, -5)));
app.get("/:page", (request, response, next) => {
    const { page } = request.params;
    if (!contentPages.has(page)) return next();
    if (request.path !== `/${page}`) return response.redirect(301, `/${page}${queryOf(request)}`);
    return response.sendFile(path.join(siteDir, "pages", `${page}.html`));
});
app.use(notFound);
app.use((error, _request, response, _next) => {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
    if (status === 500) {
        logger.error({ err: error }, "Request failed.");
        captureException(error);
    }
    response.status(status).json({ error: status === 500 ? "The server could not process this request." : error.message });
});

function startServer() {
    const server = app.listen(port, host, () => {
        logger.info({ host, port, hostSource, portSource }, `Gymffeine server listening on ${host}:${port}.`);
    });
    warnIfNoSupportWhatsApp();
    let shuttingDown = false;
    const shutdown = (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info({ signal }, "Shutdown signal received; closing the server.");
        server.close((error) => {
            if (error) {
                logger.error({ err: error }, "The server could not close cleanly.");
                process.exitCode = 1;
            }
            process.exit(process.exitCode || 0);
        });
        server.closeIdleConnections?.();
    };
    // Hourly maintenance (erases gyms past their 7-day wait, old enquiries, expired rate limit
    // counters). Only here, so never on Vercel, which calls POST /api/internal/maintenance/run instead.
    const stopSweep = startGymDeletionSweep();
    server.on("close", stopSweep);
    process.once("SIGTERM", () => shutdown("SIGTERM"));
    process.once("SIGINT", () => shutdown("SIGINT"));
    return server;
}

// Vercel imports the app and serves it itself; Render and local runs start it with node server.js.
if (!process.env.VERCEL && process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
    startServer();
}

export default app;
