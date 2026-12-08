// Server-to-server calls, not for the app, each called once a day by an outside scheduler with the
// X-Cron-Secret header (the CRON_SECRET env value). Anything else is a bare 401. Rate limited in server.js.
//   POST /api/internal/maintenance/run   erase due gyms and other housekeeping
//   POST /api/internal/whatsapp/run      the automatic WhatsApp messages
import express from "express";
import { logger } from "../config/logger.js";
import { runMaintenance } from "../services/accountService.js";
import { secretMatches, whatsappAuto } from "../services/whatsappAutoService.js";

export { secretMatches };

/** One daily job: runs it, logs the summary, and answers without details on failure. */
function dailyJob(run, name) {
    return async (_request, response) => {
        try {
            const summary = await run();
            logger.info(summary, `${name} finished.`);
            response.json({ status: "success", data: summary });
        } catch (error) {
            logger.error({ code: error?.code }, `${name} failed.`);
            response.status(500).json({ status: "error" });
        }
    };
}

export function createInternalRouter({ maintenance = runMaintenance, auto = whatsappAuto, env = process.env } = {}) {
    const router = express.Router();

    router.use((request, response, next) => {
        if (!secretMatches(request.get("X-Cron-Secret"), env.CRON_SECRET)) return response.sendStatus(401);
        next();
    });

    router.post("/maintenance/run", dailyJob(() => maintenance(), "Daily maintenance"));
    router.post("/whatsapp/run", dailyJob(() => auto().runDaily(), "Daily WhatsApp run"));

    return router;
}

export default createInternalRouter();
