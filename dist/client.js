export const DEFAULT_API_BASE_URL = (process.env.BETTERFETCH_API_URL || "https://betterfetch.co").replace(/\/$/, "");
export const PUBLIC_BILLING_URL = "https://betterfetch.co/dashboard?tab=billing";
export async function startDevicePairing(clientName = "MCP Client", apiBaseUrl = DEFAULT_API_BASE_URL) {
    const resp = await fetch(`${apiBaseUrl}/api/v1/auth/device/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientName }),
        signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) {
        throw new Error(`Device pairing start failed (HTTP ${resp.status}): ${await resp.text()}`);
    }
    return (await resp.json());
}
export async function pollDevicePairing(pollToken, apiBaseUrl = DEFAULT_API_BASE_URL) {
    const resp = await fetch(`${apiBaseUrl}/api/v1/auth/device/poll`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pollToken }),
        signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) {
        throw new Error(`Device pairing poll failed (HTTP ${resp.status}): ${await resp.text()}`);
    }
    return (await resp.json());
}
export async function fetchAccountUsage(apiKey, apiBaseUrl = DEFAULT_API_BASE_URL) {
    const resp = await fetch(`${apiBaseUrl}/api/v1/account`, {
        method: "GET",
        headers: {
            Authorization: `Bearer ${apiKey}`,
            "X-Betterfetch-Client": "mcp",
        },
        signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) {
        throw new Error(`Account lookup failed (HTTP ${resp.status}): ${await resp.text()}`);
    }
    return (await resp.json());
}
export async function callScrape(apiKey, params, apiBaseUrl = DEFAULT_API_BASE_URL) {
    const resp = await fetch(`${apiBaseUrl}/api/v1/scrape`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
            "X-Betterfetch-Client": "mcp",
        },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout((params.timeout ?? 45_000) + 15_000),
    });
    const text = await resp.text();
    let body;
    try {
        body = JSON.parse(text);
    }
    catch {
        body = { success: false, error: text.slice(0, 500) };
    }
    const usedHeader = resp.headers.get("x-betterfetch-credits-used");
    const remHeader = resp.headers.get("x-betterfetch-credits-remaining");
    const planHeader = resp.headers.get("x-betterfetch-plan") || undefined;
    return {
        httpStatus: resp.status,
        body,
        creditsUsed: usedHeader ? Number(usedHeader) : body.creditsUsed,
        creditsRemaining: remHeader ? Number(remHeader) : body.creditsRemaining,
        planId: planHeader,
    };
}
