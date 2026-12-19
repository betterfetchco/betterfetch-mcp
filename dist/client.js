import { DEFAULT_API_BASE_URL, MAX_SCRAPE_TIMEOUT_MS } from "./constants.js";
import { BetterFetchApiError, parseApiError, toApiError } from "./errors.js";
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
async function send(url, init, timeoutMs, baseUrl) {
    try {
        const resp = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
        const text = await resp.text();
        let body = text;
        try {
            body = text ? JSON.parse(text) : null;
        }
        catch {
            // Not JSON (a proxy error page, a plain-text 500): keep the raw text.
        }
        return { status: resp.status, headers: resp.headers, body };
    }
    catch (err) {
        throw new BetterFetchApiError(toApiError(err, baseUrl));
    }
}
/** The JSON object body of a 2xx response, or a BetterFetchApiError describing the failure. */
function jsonBody(raw, what) {
    if (raw.status < 200 || raw.status >= 300) {
        throw new BetterFetchApiError(parseApiError(raw.status, raw.headers, raw.body));
    }
    if (!isRecord(raw.body)) {
        throw new BetterFetchApiError({
            status: raw.status,
            code: "invalid_response",
            message: `BetterFetch returned an unexpected ${what} response`,
        });
    }
    return raw.body;
}
function numberHeader(headers, name) {
    const value = headers.get(name);
    if (value === null || value.trim() === "")
        return undefined;
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
}
export async function startDevicePairing(clientName = "MCP Client", apiBaseUrl = DEFAULT_API_BASE_URL) {
    const raw = await send(`${apiBaseUrl}/api/v1/auth/device/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientName }) }, 15_000, apiBaseUrl);
    const body = jsonBody(raw, "pairing");
    if (typeof body.verificationUrl !== "string" || typeof body.pollToken !== "string" || typeof body.userCode !== "string") {
        throw new BetterFetchApiError({
            status: raw.status,
            code: "invalid_response",
            message: "BetterFetch returned an unexpected pairing response",
        });
    }
    return body;
}
export async function pollDevicePairing(pollToken, apiBaseUrl = DEFAULT_API_BASE_URL) {
    const raw = await send(`${apiBaseUrl}/api/v1/auth/device/poll`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pollToken }) }, 15_000, apiBaseUrl);
    const body = jsonBody(raw, "pairing");
    if (typeof body.status !== "string") {
        throw new BetterFetchApiError({
            status: raw.status,
            code: "invalid_response",
            message: "BetterFetch returned an unexpected pairing response",
        });
    }
    return body;
}
export async function fetchAccountUsage(apiKey, apiBaseUrl = DEFAULT_API_BASE_URL, client = "mcp") {
    const raw = await send(`${apiBaseUrl}/api/v1/account`, { method: "GET", headers: { Authorization: `Bearer ${apiKey}`, "X-Betterfetch-Client": client } }, 15_000, apiBaseUrl);
    const body = jsonBody(raw, "account");
    if (!isRecord(body.account)) {
        throw new BetterFetchApiError({
            status: raw.status,
            code: "invalid_response",
            message: "BetterFetch returned an unexpected account response",
        });
    }
    return body;
}
/**
 * How long to wait for a scrape response. The router allows up to `timeout` + 10 s
 * upstream, plus its own bookkeeping; without a timeout it applies a per-site
 * default, which is at most MAX_SCRAPE_TIMEOUT_MS.
 */
export function scrapeAbortMs(timeout) {
    return (timeout ?? MAX_SCRAPE_TIMEOUT_MS) + 20_000;
}
/**
 * POST /api/v1/scrape. Resolves for every HTTP response (check `error`);
 * rejects with BetterFetchApiError only when no response arrives.
 * An omitted `timeout` stays out of the body so the router picks the site's default.
 */
export async function callScrape(apiKey, params, apiBaseUrl = DEFAULT_API_BASE_URL) {
    const clientTimeoutMs = scrapeAbortMs(params.timeout);
    const raw = await send(`${apiBaseUrl}/api/v1/scrape`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
            "X-Betterfetch-Client": "mcp",
        },
        body: JSON.stringify(params),
    }, clientTimeoutMs, apiBaseUrl);
    const body = isRecord(raw.body) ? raw.body : {};
    const ok = raw.status >= 200 && raw.status < 300 && body.success === true;
    return {
        httpStatus: raw.status,
        body,
        ...(ok ? {} : { error: parseApiError(raw.status, raw.headers, raw.body) }),
        creditsUsed: numberHeader(raw.headers, "x-betterfetch-credits-used") ??
            (typeof body.creditsUsed === "number" ? body.creditsUsed : undefined),
        creditsRemaining: numberHeader(raw.headers, "x-betterfetch-credits-remaining") ??
            (typeof body.creditsRemaining === "number" ? body.creditsRemaining : undefined),
        planId: raw.headers.get("x-betterfetch-plan") || undefined,
    };
}
