export const DEFAULT_API_BASE_URL =
  (process.env.BETTERFETCH_API_URL || "https://betterfetch-router.fly.dev").replace(/\/$/, "");

export const PUBLIC_BILLING_URL = "https://betterfetch.co/dashboard?tab=billing";

export interface DeviceStartResponse {
  userCode: string;
  pollToken: string;
  verificationUrl: string;
  expiresAt?: string;
  expiresIn: number;
  intervalSeconds: number;
}

export interface DevicePollResponse {
  status: "pending" | "approved" | "consumed" | "expired" | "not_found";
  apiKey?: string;
  planId?: string;
  creditsBalance?: number;
}

export interface AccountUsageResponse {
  success: boolean;
  account: {
    planId: string;
    planName: string;
    creditsBalance: number;
    monthlyCredits: number;
    maxConcurrency: number;
    rpmLimit: number;
    creditsResetAt: string | null;
    subscriptionStatus: string;
    upgradeUrl: string;
  };
}

export interface ScrapeParams {
  url: string;
  formats?: Array<"structured" | "markdown" | "html" | "rawHtml" | "links" | "json">;
  geo?: string;
  mode?: "auto" | "generic";
  onlyMainContent?: boolean;
  render?: boolean;
  timeout?: number;
}

export interface ScrapeResult {
  httpStatus: number;
  body: Record<string, unknown>;
  creditsUsed?: number;
  creditsRemaining?: number;
  planId?: string;
}

export async function startDevicePairing(
  clientName = "MCP Client",
  apiBaseUrl = DEFAULT_API_BASE_URL
): Promise<DeviceStartResponse> {
  const resp = await fetch(`${apiBaseUrl}/api/v1/auth/device/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientName }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    throw new Error(`Device pairing start failed (HTTP ${resp.status}): ${await resp.text()}`);
  }
  return (await resp.json()) as DeviceStartResponse;
}

export async function pollDevicePairing(
  pollToken: string,
  apiBaseUrl = DEFAULT_API_BASE_URL
): Promise<DevicePollResponse> {
  const resp = await fetch(`${apiBaseUrl}/api/v1/auth/device/poll`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pollToken }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    throw new Error(`Device pairing poll failed (HTTP ${resp.status}): ${await resp.text()}`);
  }
  return (await resp.json()) as DevicePollResponse;
}

export async function fetchAccountUsage(
  apiKey: string,
  apiBaseUrl = DEFAULT_API_BASE_URL
): Promise<AccountUsageResponse> {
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
  return (await resp.json()) as AccountUsageResponse;
}

export async function callScrape(
  apiKey: string,
  params: ScrapeParams,
  apiBaseUrl = DEFAULT_API_BASE_URL
): Promise<ScrapeResult> {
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
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { success: false, error: text.slice(0, 500) };
  }

  const usedHeader = resp.headers.get("x-betterfetch-credits-used");
  const remHeader = resp.headers.get("x-betterfetch-credits-remaining");
  const planHeader = resp.headers.get("x-betterfetch-plan") || undefined;

  return {
    httpStatus: resp.status,
    body,
    creditsUsed: usedHeader ? Number(usedHeader) : (body.creditsUsed as number | undefined),
    creditsRemaining: remHeader ? Number(remHeader) : (body.creditsRemaining as number | undefined),
    planId: planHeader,
  };
}
