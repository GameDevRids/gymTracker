import express from "express";
import { z } from "zod";
import { captureClientError, captureSignInShown, flushMonitoring } from "../config/monitoring.js";
import { createLimit } from "../middleware/authRateLimit.js";

// Errors from the app in the browser, passed on to Sentry (the page may only talk to its own
// server, so it cannot reach Sentry directly). No sign-in is needed, because errors can happen
// on the sign-in screen; the size and rate are limited and the text is scrubbed before sending.
const reportSchema = z.object({
    message: z.string().max(500),
    stack: z.string().max(4000).optional(),
    source: z.string().max(300).optional(),
    view: z.string().max(40).regex(/^[a-z-]*$/).optional(),
    version: z.string().max(40).regex(/^[\w.+-]*$/).optional()
}).strict();

// Why the app showed the sign-in screen to someone it had signed in (assets/js/main.js).
export const SIGN_IN_REASONS = [
    "signed_out",
    "session_rejected_on_open",
    "saved_session_missing",
    "session_rejected_in_use",
    "session_rejected_in_background",
    "restore_failed"
];
// Only fixed codes: the reason, Supabase's code for a refused token, and where the app kept its
// note of the session ("local" = Keep me signed in, "session" = not ticked).
const signInSchema = z.object({
    reason: z.enum(SIGN_IN_REASONS),
    detail: z.string().max(60).regex(/^[a-z_]*$/).optional(),
    kept: z.enum(["local", "session", "none"]).optional(),
    version: z.string().max(40).regex(/^[\w.+-]*$/).optional()
}).strict();

export function createClientErrorsRouter({ capture = captureClientError, captureSignIn = captureSignInShown } = {}) {
    const router = express.Router();
    const limit = createLimit(30, "Too many error reports.");
    router.post("/sign-in", limit, async (request, response) => {
        const parsed = signInSchema.safeParse(request.body);
        if (parsed.success) captureSignIn(parsed.data);
        // Vercel may freeze the function once the response is sent, before Sentry has sent.
        if (parsed.success && process.env.VERCEL) await flushMonitoring();
        response.status(204).end();
    });
    router.post("/", limit, async (request, response) => {
        const parsed = reportSchema.safeParse(request.body);
        if (parsed.success) capture(parsed.data);
        if (parsed.success && process.env.VERCEL) await flushMonitoring();
        // Always the same short answer: the page does not wait on, or learn anything from, it.
        response.status(204).end();
    });
    return router;
}

export default createClientErrorsRouter();
