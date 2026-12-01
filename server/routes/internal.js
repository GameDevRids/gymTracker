// Server-to-server calls, not for the app. POST /api/internal/whatsapp/run is called once a day by an
// outside scheduler with the X-Cron-Secret header (the CRON_SECRET env value). Anything else is a bare 401.
import express from "express";
import { logger } from "../config/logger.js";
import { secretMatches, whatsappAuto } from "../services/whatsappAutoService.js";

export function createInternalRouter({ auto = whatsappAuto, env = process.env } = {}) {
    const router = express.Router();

    router.use((request, response, next) => {
        if (!secretMatches(request.get("X-Cron-Secret"), env.CRON_SECRET)) return response.sendStatus(401);
        next();
    });

    router.post("/whatsapp/run", async (_request, response) => {
        try {
            const summary = await auto().runDaily();
            logger.info(summary, "Daily WhatsApp run finished.");
            response.json({ status: "success", data: summary });
        } catch (error) {
            logger.error({ code: error?.code }, "The daily WhatsApp run failed.");
            response.status(500).json({ status: "error" });
        }
    });

    return router;
}

export default createInternalRouter();
