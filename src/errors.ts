import { STATUS_CODES } from "node:http";
import { API_KEY_ENV, DASHBOARD_URL, MAX_SCRAPE_TIMEOUT_MS, PUBLIC_BILLING_URL, RUN_COMMAND } from "./constants.js";
import type { ApiKey } from "./credentials.js";

/** A failed BetterFetch API call, normalised from whichever body shape the router sent. */
export interface ApiError {
  /** HTTP status; 0 when no response arrived (network error or client timeout). */
  status: number;
  /** Router `errorCode`, or one derived from the status when the body has none. */
  code: string;
  /** Human-readable reason. Never empty. */
  message: string;
  retryAfterSeconds?: number;
  upgradeUrl?: string;
  /** Request fields the router rejected (422). */
  fields?: string[];
  requestId?: string;
  planId?: string;
}

export class BetterFetchApiError extends Error {
  readonly info: ApiError;

  constructor(info: ApiError) {
    super(info.message);
    this.name = "BetterFetchApiError";
    this.info = info;
  }
}

interface HeaderLike {
  get(name: string): string | null;
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

/** Retry-After is either delta-seconds or an HTTP date. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) return Number(raw);
  const at = Date.parse(raw);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - now) / 1000));
}

interface Issue {
  field?: string;
  message?: string;
}

const LOCATION_PREFIXES = new Set(["body", "query", "path", "header", "headers"]);

/** Validation issues from FastAPI (`detail: [{loc, msg}]`) or an envelope (`details` / `errors`). */
function issuesFrom(value: unknown): Issue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Issue[] => {
    if (typeof item === "string") return item.trim() ? [{ message: item.trim() }] : [];
    if (!isRecord(item)) return [];
    let field = text(item.field) ?? text(item.param) ?? text(item.path);
    if (!field && Array.isArray(item.loc)) {
      const loc: unknown[] = [...item.loc];
      if (loc.length > 1 && LOCATION_PREFIXES.has(String(loc[0]))) loc.shift();
      // ["body", 12] (invalid JSON) points at a character in the body, not a field.
      if (typeof loc[0] !== "number") field = loc.map(String).join(".") || undefined;
    }
    const message = text(item.msg) ?? text(item.message);
    return field || message ? [{ field, message }] : [];
  });
}

/** True when `message` names one of the issues' fields, or none of them has a field. */
function namesIssueFields(message: string, issues: Issue[]): boolean {
  const names = issues.flatMap((issue) => (issue.field ? [issue.field.split(/[.[]/, 1)[0]] : []));
  return names.length === 0 || names.some((name) => message.includes(name));
}

function summarizeBodyText(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("<")) return undefined; // empty bodies and HTML error pages
  const firstLine = trimmed.split(/\r?\n/, 1)[0];
  return firstLine.length > 200 ? `${firstLine.slice(0, 200)}…` : firstLine;
}

/** `fromBackend`: the body has `handler`, so the router copied a scraping backend's status. */
function codeFromStatus(status: number, message: string | undefined, fromBackend: boolean): string {
  if (status < 400) return "failed"; // e.g. 200 with success: false and no errorCode
  switch (status) {
    case 400:
    case 422:
      return "invalid_request";
    case 401:
      // The router rejects bad keys itself, before routing. A backend's 401 is about the
      // router's own credentials for that backend, not the user's key.
      return fromBackend ? "upstream_error" : "unauthorized";
    case 403:
      return "forbidden"; // the router never sends 403: an edge, proxy or firewall did
    case 402:
      return "credits_exhausted";
    case 404:
      return "not_found";
    case 408:
    case 504:
      return "timeout";
    case 429:
      return /concurren/i.test(message ?? "") ? "concurrency_limited" : "rate_limited";
    case 502:
      return "upstream_error";
    case 503:
      return "unavailable";
    default:
      return status >= 500 ? "server_error" : `http_${status}`;
  }
}

export function statusLine(status: number): string {
  const reason = STATUS_CODES[status];
  return reason ? `HTTP ${status} ${reason}` : `HTTP ${status}`;
}

/**
 * Normalise a router error body. Handles the current FastAPI shapes
 * (`{detail: "..."}`, `{detail: {errorCode, error, upgradeUrl}}`, `{detail: [{loc, msg}]}`),
 * the envelope (`{success: false, errorCode, error, requestId}`) and non-JSON bodies.
 */
export function parseApiError(status: number, headers: HeaderLike, body: unknown): ApiError {
  const obj = isRecord(body) ? body : {};
  const nested = isRecord(obj.detail) ? obj.detail : {};
  const pick = (key: string) => text(obj[key]) ?? text(nested[key]);

  const issues = [...issuesFrom(obj.detail), ...issuesFrom(obj.details), ...issuesFrom(obj.errors)];
  const field = pick("field");
  if (field && !issues.some((issue) => issue.field === field)) issues.unshift({ field });

  // The envelope's `error` already summarises its validation `detail`, naming each field:
  // the issue list is added only when `error` names none of their fields.
  const envelope = obj.success === false && text(obj.error) !== undefined;
  let message = pick("error") ?? pick("message") ?? text(obj.detail);
  if (typeof body === "string") message ??= summarizeBodyText(body);
  if (issues.length > 0) {
    const listed = issues
      .map((issue) => (issue.field && issue.message ? `${issue.field}: ${issue.message}` : issue.message ?? issue.field))
      .join("; ");
    if (!message) message = listed;
    else if (envelope ? !namesIssueFields(message, issues) : !message.includes(listed)) message = `${message}: ${listed}`;
  }
  if (!message) message = status < 400 ? "no error details were returned" : statusLine(status);

  const code = pick("errorCode") ?? codeFromStatus(status, message, typeof obj.handler === "string");
  const error: ApiError = { status, code, message };
  const retryAfter = parseRetryAfter(headers.get("retry-after") ?? pick("retryAfter"));
  if (retryAfter !== undefined) error.retryAfterSeconds = retryAfter;
  const upgradeUrl = pick("upgradeUrl");
  if (upgradeUrl) error.upgradeUrl = upgradeUrl;
  const fields = issues.map((issue) => issue.field).filter((f): f is string => Boolean(f));
  if (fields.length > 0) error.fields = fields;
  const requestId = pick("requestId") ?? text(headers.get("x-request-id"));
  if (requestId) error.requestId = requestId;
  const planId = pick("planId");
  if (planId) error.planId = planId;
  return error;
}

/** Normalise a thrown fetch failure (or an already wrapped ApiError) into an ApiError. */
export function toApiError(err: unknown, baseUrl?: string): ApiError {
  if (err instanceof BetterFetchApiError) return err.info;
  const where = baseUrl ? ` at ${baseUrl}` : "";
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return { status: 0, code: "timeout", message: `BetterFetch${where} did not respond in time` };
  }
  const cause = err instanceof Error ? (err.cause as { code?: unknown; message?: unknown } | undefined) : undefined;
  const detail = text(cause?.message) ?? text(cause?.code) ?? (err instanceof Error ? err.message : String(err));
  return { status: 0, code: "network", message: `Could not reach BetterFetch${where} (${detail})` };
}

/** Failures worth retrying: no response, timeouts, rate limits and server-side errors. */
export function isRetryable(error: ApiError): boolean {
  return error.status === 0 || error.status === 408 || error.status === 425 || error.status === 429 || error.status >= 500;
}

export interface DescribeOptions {
  /** The key that was used, so a 401 can say how to fix that particular key. */
  key?: ApiKey | null;
  /** Where the message is shown: an MCP tool result or the terminal. */
  surface: "mcp" | "cli";
  /** What failed, e.g. "Scrape" or "Account lookup". */
  action?: string;
}

function sentence(message: string): string {
  return /[.!?…]$/.test(message) ? message : `${message}.`;
}

function unauthorizedMessage(error: ApiError, options: DescribeOptions): string {
  const reason = `(${error.message})`;
  if (options.key?.source === "env") {
    if (options.surface === "mcp") {
      return [
        `BetterFetch rejected the ${API_KEY_ENV} set in this MCP server's config ${reason}.`,
        `Pairing can't fix this: ${API_KEY_ENV} takes precedence over a paired key.`,
        `Ask the user to remove ${API_KEY_ENV} from the betterfetch entry in their MCP client config and restart the client (then call betterfetch_connect to pair), or to replace it with a current key from ${DASHBOARD_URL}.`,
      ].join(" ");
    }
    return [
      `BetterFetch rejected the ${API_KEY_ENV} environment variable ${reason}.`,
      `It takes precedence over the key saved by \`${RUN_COMMAND} login\`, so remove it (also from any MCP client config that sets it) or replace it with a current key from ${DASHBOARD_URL}.`,
    ].join(" ");
  }
  if (options.key?.source === "file") {
    return options.surface === "mcp"
      ? `BetterFetch rejected the saved API key ${reason}. Call betterfetch_connect to pair a new key, or run \`${RUN_COMMAND} login\` in a terminal.`
      : `BetterFetch rejected the saved API key ${reason}. Run \`${RUN_COMMAND} login\` to pair a new key.`;
  }
  return sentence(`BetterFetch rejected the request ${reason}`);
}

/** One readable explanation of a failed call, with what to do next. */
export function describeError(error: ApiError, options: DescribeOptions): string {
  const action = options.action ?? "Request";
  // Some router messages already end with "retry after N seconds".
  const retry =
    error.retryAfterSeconds !== undefined && !/\bretry after\b/i.test(error.message)
      ? ` Retry in ${error.retryAfterSeconds} s.`
      : "";
  switch (error.code) {
    case "unauthorized":
      return unauthorizedMessage(error, options);
    case "credits_exhausted": {
      const plan = error.planId ? ` on the ${error.planId} plan` : "";
      return `Your BetterFetch credits are used up${plan}. Upgrade at ${error.upgradeUrl ?? PUBLIC_BILLING_URL} or wait for the monthly reset.`;
    }
    case "rate_limited": {
      // Only the account's requests-per-minute limit depends on the plan. Calls made
      // without a key (pairing) and per-address throttles don't.
      const planLimit = Boolean(options.key) && !/\bfrom this address\b/i.test(error.message);
      const upsell = planLimit ? ` Higher plans allow more requests per minute: ${PUBLIC_BILLING_URL}` : "";
      return `${sentence(`BetterFetch rate limit reached: ${error.message}`)}${retry}${upsell}`;
    }
    case "concurrency_limited":
      return `${sentence(`Too many BetterFetch requests at once: ${error.message}`)}${retry} Run fewer requests in parallel, or upgrade for more concurrency: ${PUBLIC_BILLING_URL}`;
    case "invalid_request":
      return sentence(`BetterFetch rejected the request: ${error.message}`);
    case "timeout": {
      const hint = action === "Scrape" ? `, or raise timeout (up to ${MAX_SCRAPE_TIMEOUT_MS} ms)` : "";
      return `${sentence(`${action} timed out: ${error.message}`)} Try again${hint}.`;
    }
    case "network":
      return `${sentence(error.message)} Check the network connection and try again.`;
    default: {
      const showStatus = error.status >= 400 && !error.message.startsWith(`HTTP ${error.status}`);
      const label = [error.code === "failed" ? undefined : error.code, showStatus ? `HTTP ${error.status}` : undefined]
        .filter(Boolean)
        .join(", ");
      return `${sentence(`${action} failed${label ? ` (${label})` : ""}: ${error.message}`)}${retry}`;
    }
  }
}
