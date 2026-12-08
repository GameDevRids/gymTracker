// Sign-in, token refresh and mobile-number lockout counters, kept in Supabase (migration 028) so
// they hold across restarts and serverless instances. If the database cannot be reached the
// attempt is refused (fail closed), so an outage cannot switch off brute-force protection.
import { createHmac } from "node:crypto";
import { supabaseClient } from "../config/database.js";
import { logger } from "../config/logger.js";

/** "<prefix>:<HMAC of the value>": no raw IP, email or phone reaches the database. */
export function hashKey(prefix, value, secret = process.env.SUPABASE_SERVICE_ROLE_KEY || "") {
    return `${prefix}:${createHmac("sha256", secret).update(String(value)).digest("hex")}`;
}

/** Counts one attempt in one database call. Returns { hits, resetAt }; throws if it cannot. */
export async function recordHit(client, key, { windowMs, lockAfter = null, lockMs = null }) {
    if (!client) throw new Error("Supabase is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).");
    const { data, error } = await client.rpc("gympulse_rate_limit_hit", {
        p_key: key,
        p_window_seconds: Math.ceil(windowMs / 1000),
        p_lock_after: lockAfter,
        p_lock_seconds: lockMs === null ? null : Math.ceil(lockMs / 1000)
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !Number.isInteger(row?.hits)) {
        throw Object.assign(new Error("The rate limit counter could not be updated."), { cause: error, code: error?.code });
    }
    return { hits: row.hits, resetAt: new Date(row.reset_at) };
}

/**
 * An express-rate-limit store backed by recordHit. One instance per limiter, each with its own
 * prefix. On a database error it reports the limit as used up, so the limiter answers with its
 * usual 429 message.
 */
export class SupabaseRateLimitStore {
    constructor({ prefix, client = supabaseClient }) {
        this.prefix = prefix;
        this.client = client;
        this.localKeys = false;
    }

    init(options) {
        this.windowMs = options.windowMs;
    }

    async increment(key) {
        try {
            const { hits, resetAt } = await recordHit(this.client, hashKey(this.prefix, key), { windowMs: this.windowMs });
            return { totalHits: hits, resetTime: resetAt };
        } catch (error) {
            logger.error({ err: error, limiter: this.prefix }, "Rate limit check failed; refusing the attempt.");
            return { totalHits: Number.MAX_SAFE_INTEGER, resetTime: new Date(Date.now() + this.windowMs) };
        }
    }

    // Only used with skipSuccessfulRequests/skipFailedRequests, which these limiters do not set.
    async decrement() {}

    async resetKey(key) {
        await this.client?.from("rate_limit_hits").delete().eq("key", hashKey(this.prefix, key));
    }
}

/** Deletes expired counters; returns how many. Never throws (0 when it cannot run). */
export async function purgeExpiredRateLimits(client = supabaseClient) {
    if (!client) return 0;
    try {
        const { data, error } = await client.rpc("gympulse_purge_rate_limit_hits");
        if (error) {
            logger.error({ err: error }, "Expired rate limit counters could not be removed.");
            return 0;
        }
        return Number(data) || 0;
    } catch (error) {
        logger.error({ err: error }, "Expired rate limit counters could not be removed.");
        return 0;
    }
}
