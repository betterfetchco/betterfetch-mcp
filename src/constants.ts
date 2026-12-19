/** Base URL of the BetterFetch API (the router behind https://betterfetch.co/api/v1). */
export const DEFAULT_API_BASE_URL = (process.env.BETTERFETCH_API_URL || "https://betterfetch.co").replace(/\/+$/, "");

export const DASHBOARD_URL = "https://betterfetch.co/dashboard";
export const PUBLIC_BILLING_URL = "https://betterfetch.co/dashboard?tab=billing";

/**
 * How users run this package until it is published to npm. Keep in sync with
 * the README and the install snippets on betterfetch.co.
 */
export const RUN_COMMAND = "npx -y github:betterfetchco/betterfetch-mcp";

export const API_KEY_ENV = "BETTERFETCH_API_KEY";

/**
 * The scrape `timeout`. The MCP sends one only when the agent sets it, so the
 * router applies its per-site default (generic and Amazon below; the tool
 * description quotes them).
 */
export const API_DEFAULT_SCRAPE_TIMEOUT_MS = 30_000;
export const API_AMAZON_SCRAPE_TIMEOUT_MS = 45_000;
export const MIN_SCRAPE_TIMEOUT_MS = 5_000;
export const MAX_SCRAPE_TIMEOUT_MS = 90_000;
