import { isRetryable, toApiError } from "./errors.js";
export const DEFAULT_POLL_INTERVAL_MS = 2_000;
const MIN_POLL_INTERVAL_MS = 1_000;
const MAX_POLL_INTERVAL_MS = 30_000;
/** The server's suggested poll interval, clamped to a sane range. */
export function pollIntervalMs(intervalSeconds) {
    const seconds = typeof intervalSeconds === "number" && Number.isFinite(intervalSeconds) ? intervalSeconds : NaN;
    if (!(seconds > 0))
        return DEFAULT_POLL_INTERVAL_MS;
    return Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, Math.round(seconds * 1000)));
}
/** Gap before the next poll after `failures` consecutive retryable errors (1, 2, 4, 8 … intervals, capped). */
export function backoffMs(intervalMs, failures, maxBackoffMs, retryAfterSeconds) {
    const exponential = Math.min(maxBackoffMs, intervalMs * 2 ** Math.max(0, failures - 1));
    return retryAfterSeconds === undefined ? exponential : Math.max(exponential, retryAfterSeconds * 1000);
}
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * Poll a device-pairing session until it is approved, ends, or `deadline` passes.
 * Network errors, timeouts, 429 and 5xx responses are retried with backoff
 * instead of ending the wait.
 */
export async function waitForApproval(options) {
    const sleep = options.sleep ?? defaultSleep;
    const now = options.now ?? Date.now;
    const maxBackoff = options.maxBackoffMs ?? 30_000;
    let delay = options.immediate ? 0 : options.intervalMs;
    let failures = 0;
    let lastError;
    for (;;) {
        const remaining = options.deadline - now();
        if (remaining <= 0)
            return lastError ? { status: "timeout", lastError } : { status: "timeout" };
        if (delay > 0)
            await sleep(Math.min(delay, remaining));
        let result;
        try {
            result = await options.poll();
        }
        catch (err) {
            const error = toApiError(err);
            if (!isRetryable(error))
                return { status: "failed", error };
            failures += 1;
            lastError = error;
            delay = backoffMs(options.intervalMs, failures, maxBackoff, error.retryAfterSeconds);
            options.onRetry?.(error, delay);
            continue;
        }
        failures = 0;
        lastError = undefined;
        if (result.status === "approved" && result.apiKey) {
            return {
                status: "approved",
                apiKey: result.apiKey,
                ...(result.planId !== undefined ? { planId: result.planId } : {}),
                ...(result.creditsBalance !== undefined ? { creditsBalance: result.creditsBalance } : {}),
            };
        }
        if (result.status === "expired" || result.status === "not_found" || result.status === "consumed") {
            return { status: result.status };
        }
        delay = options.intervalMs;
    }
}
