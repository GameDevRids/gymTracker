// Server-to-server calls, not for the app. POST /api/internal/maintenance/run is called once a day
// by an outside scheduler with the X-Cron-Secret header (the CRON_SECRET env value). Anything
// else is a bare 401. Rate limited in server.js.
import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import { logger } from "../config/logger.js";
import { runMaintenance } from "../services/accountService.js";

/** Constant-time comparison; false when either side is missing. */
export function secretMatches(supplied, configured) {
    if (!configured || typeof supplied !== "string" || !supplied) return false;
    const hash = (value) => createHash("sha256").update(value).digest();
    return timingSafeEqual(hash(supplied), hash(configured));
}

export function createInternalRouter({ maintenance = runMaintenance, env = process.env } = {}) {
    const router = express.Router();

    router.use((request, response, next) => {
        if (!secretMatches(request.get("X-Cron-Secret"), env.CRON_SECRET)) return response.sendStatus(401);
        next();
    });

    router.post("/maintenance/run", async (_request, response) => {
        try {
            const summary = await maintenance();
            logger.info(summary, "Daily maintenance finished.");
            response.json({ status: "success", data: summary });
        } catch (error) {
            logger.error({ code: error?.code }, "Daily maintenance failed.");
            response.status(500).json({ status: "error" });
        }
    });

    return router;
}

export default createInternalRouter();
