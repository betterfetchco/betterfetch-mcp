import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { startMockRouter } from "./helpers/mock-router.mjs";
import { connectMcp, homeEnv, readCredentials, tempHome, toolText, writeCredentials } from "./helpers/run.mjs";

const SCRAPE = "POST /api/v1/scrape";
const ACCOUNT = "GET /api/v1/account";
const POLL = "POST /api/v1/auth/device/poll";
const POLL_TOKEN = "bf_dev_0123456789abcdef0123456789abcdef";

async function scrape(client, args = {}) {
  const result = await client.callTool({ name: "betterfetch_scrape", arguments: { url: "https://example.com/", ...args } });
  return { result, text: toolText(result) };
}

describe("with BETTERFETCH_API_KEY in the client config", () => {
  let mock;
  let client;
  let home;
  before(async () => {
    mock = await startMockRouter();
    home = tempHome();
    client = await connectMcp({ ...homeEnv(home), BETTERFETCH_API_URL: mock.url, BETTERFETCH_API_KEY: "bf_live_env" });
  });
  after(async () => {
    await client.close();
    await mock.close();
  });
  beforeEach(() => mock.reset());

  test("tool schema accepts 'uk' and documents the API's per-site default timeout", async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "betterfetch_scrape");
    assert.ok(tool.inputSchema.properties.geo.enum.includes("uk"));
    const { description } = tool.inputSchema.properties.timeout;
    assert.match(description, /per-site default/);
    assert.match(description, /30000 ms; 45000 ms for Amazon/);
  });

  test("geo 'uk' is sent as 'gb', and an omitted timeout is left to the API's per-site default", async () => {
    mock.respond(SCRAPE, { body: { success: true, data: { markdown: "# Hello" }, handler: "generic" } });
    const { result, text } = await scrape(client, { geo: "uk" });
    assert.equal(result.isError, false, text);
    const [req] = mock.requestsTo(SCRAPE);
    assert.equal(req.body.geo, "gb");
    // Sending a default would pin Amazon (45 s on the router) to the generic 30 s.
    assert.equal(req.body.timeout, undefined);
    assert.equal(req.headers["x-betterfetch-client"], "mcp");
  });

  test("an explicit timeout is sent as given", async () => {
    mock.respond(SCRAPE, { body: { success: true, data: { markdown: "# Hello" }, handler: "generic" } });
    const { result, text } = await scrape(client, { timeout: 60000 });
    assert.equal(result.isError, false, text);
    assert.equal(mock.requestsTo(SCRAPE)[0].body.timeout, 60000);
  });

  test("429 concurrency limit shows the reason and Retry-After", async () => {
    mock.respond(SCRAPE, {
      status: 429,
      headers: { "Retry-After": "2" },
      body: { detail: "concurrency limit exceeded (3 in-flight)" },
    });
    const { result, text } = await scrape(client);
    assert.equal(result.isError, true);
    assert.match(text, /concurrency limit exceeded \(3 in-flight\)/);
    assert.match(text, /retry in 2 s/i);
    assert.doesNotMatch(text, /Unknown error/);
  });

  test("429 rate limit shows the reason and Retry-After", async () => {
    mock.respond(SCRAPE, {
      status: 429,
      headers: { "Retry-After": "60" },
      body: { detail: "rate limit exceeded (20 requests/min)" },
    });
    const { text } = await scrape(client);
    assert.match(text, /rate limit exceeded \(20 requests\/min\)/);
    assert.match(text, /retry in 60 s/i);
    assert.doesNotMatch(text, /Unknown error/);
  });

  test("429 in the new envelope shows error, Retry-After and requestId", async () => {
    mock.respond(SCRAPE, {
      status: 429,
      headers: { "Retry-After": "7" },
      body: { success: false, errorCode: "concurrency_limited", error: "Too many requests in flight", requestId: "req_429" },
    });
    const { text } = await scrape(client);
    assert.match(text, /Too many requests in flight/);
    assert.match(text, /retry in 7 s/i);
    assert.match(text, /req_429/);
  });

  test("402 (legacy nested detail) shows the upgrade link from the body", async () => {
    mock.respond(SCRAPE, {
      status: 402,
      body: {
        detail: {
          errorCode: "credits_exhausted",
          error: "Credit balance exhausted on the free plan.",
          planId: "free",
          creditsRemaining: 0,
          upgradeUrl: "https://betterfetch.co/dashboard?tab=billing&from=legacy",
        },
      },
    });
    const { result, text } = await scrape(client);
    assert.equal(result.isError, true);
    assert.ok(text.includes("https://betterfetch.co/dashboard?tab=billing&from=legacy"), text);
    assert.match(text, /credit/i);
  });

  test("402 (new envelope) shows the upgrade link", async () => {
    mock.respond(SCRAPE, {
      status: 402,
      body: {
        success: false,
        errorCode: "credits_exhausted",
        error: "Credit balance exhausted on the free plan.",
        upgradeUrl: "https://betterfetch.co/dashboard?tab=billing&from=envelope",
        requestId: "req_402",
      },
    });
    const { text } = await scrape(client);
    assert.ok(text.includes("https://betterfetch.co/dashboard?tab=billing&from=envelope"), text);
    assert.match(text, /req_402/);
  });

  test("422 (FastAPI detail list) names the field", async () => {
    mock.respond(SCRAPE, {
      status: 422,
      body: { detail: [{ type: "value_error", loc: ["body", "geo"], msg: "Value error, unknown geo 'de'" }] },
    });
    const { result, text } = await scrape(client);
    assert.equal(result.isError, true);
    assert.match(text, /geo/);
    assert.match(text, /unknown geo 'de'/);
    assert.doesNotMatch(text, /Unknown error/);
  });

  test("422 (new envelope) names the field", async () => {
    mock.respond(SCRAPE, {
      status: 422,
      body: {
        success: false,
        errorCode: "invalid_request",
        error: "Request validation failed",
        requestId: "req_422",
        details: [{ field: "url", message: "Input should be a valid URL" }],
      },
    });
    const { text } = await scrape(client);
    assert.match(text, /url: Input should be a valid URL/);
    assert.match(text, /req_422/);
  });

  test("non-JSON 5xx bodies still produce a useful message", async () => {
    mock.respond(SCRAPE, { status: 500, contentType: "text/plain", body: "Internal Server Error" });
    const { result, text } = await scrape(client);
    assert.equal(result.isError, true);
    assert.match(text, /500/);
    assert.match(text, /Internal Server Error/);
    assert.doesNotMatch(text, /Unknown error/);
  });

  test("a failed scrape with no error text never says 'Unknown error'", async () => {
    mock.respond(SCRAPE, { status: 200, body: { success: false, creditsUsed: 0 } });
    const { result, text } = await scrape(client);
    assert.equal(result.isError, true);
    assert.doesNotMatch(text, /Unknown error/);
    assert.match(text, /0 credits/);
  });

  test("a blocked scrape reports the error code and 0 credits", async () => {
    mock.respond(SCRAPE, {
      body: { success: false, errorCode: "blocked", error: "Target blocked all tiers", creditsUsed: 0, handler: "generic" },
    });
    const { result, text } = await scrape(client);
    assert.equal(result.isError, true);
    assert.match(text, /blocked/);
    assert.match(text, /Target blocked all tiers/);
    assert.match(text, /0 credits/);
  });

  test("with no response it doesn't claim 0 credits: the scrape may have run, so check betterfetch_usage", async () => {
    mock.respond(SCRAPE, { destroy: true });
    const { result, text } = await scrape(client);
    assert.equal(result.isError, true);
    assert.match(text, /Could not reach BetterFetch/);
    assert.doesNotMatch(text, /0 credits/, text);
    assert.match(text, /may still have/);
    assert.match(text, /betterfetch_usage/);
  });

  test("401 tells the user to remove or replace BETTERFETCH_API_KEY in the MCP config", async () => {
    mock.respond(SCRAPE, { status: 401, body: { detail: "Invalid or revoked API key" } });
    const { result, text } = await scrape(client);
    assert.equal(result.isError, true);
    assert.match(text, /BETTERFETCH_API_KEY/);
    assert.match(text, /MCP/);
    assert.match(text, /remove|replace/i);
  });

  test("a backend 401 or an edge 403 doesn't tell the user to remove a working key", async () => {
    mock.respond(
      SCRAPE,
      { status: 401, body: { detail: "invalid bearer token", handler: "generic", operation: "scrape", creditsUsed: 0 } },
      { status: 403, contentType: "text/html", body: "<html><body>Forbidden</body></html>" }
    );
    for (const status of [401, 403]) {
      const { result, text } = await scrape(client);
      assert.equal(result.isError, true);
      assert.match(text, new RegExp(`HTTP ${status}`));
      assert.doesNotMatch(text, /BETTERFETCH_API_KEY|remove|replace/, text);
    }
  });

  test("betterfetch_usage with a revoked key gives the same guidance, not a raw HTTP dump", async () => {
    mock.respond(ACCOUNT, { status: 401, body: { detail: "Invalid or revoked API key" } });
    const result = await client.callTool({ name: "betterfetch_usage", arguments: {} });
    const text = toolText(result);
    assert.equal(result.isError, true);
    assert.match(text, /BETTERFETCH_API_KEY/);
    assert.doesNotMatch(text, /Account lookup failed/);
  });

  test("betterfetch_connect warns that the env key overrides a paired key", async () => {
    mock.respond(POLL, { body: { status: "approved", apiKey: "bf_live_paired", planId: "free", creditsBalance: 1500 } });
    const result = await client.callTool({ name: "betterfetch_connect", arguments: { pollToken: POLL_TOKEN } });
    const text = toolText(result);
    assert.equal(readCredentials(home).apiKey, "bf_live_paired");
    assert.match(text, /BETTERFETCH_API_KEY/);
    assert.match(text, /remove/i);
  });
});

describe("with a saved (paired) key", () => {
  let mock;
  let client;
  let home;
  before(async () => {
    mock = await startMockRouter();
    home = tempHome();
    writeCredentials(home, "bf_live_saved");
    client = await connectMcp({ ...homeEnv(home), BETTERFETCH_API_URL: mock.url });
  });
  after(async () => {
    await client.close();
    await mock.close();
  });
  beforeEach(() => mock.reset());

  test("401 tells the agent to re-pair with betterfetch_connect", async () => {
    mock.respond(SCRAPE, { status: 401, body: { detail: "Invalid or revoked API key" } });
    const { result, text } = await scrape(client);
    assert.equal(result.isError, true);
    assert.match(text, /betterfetch_connect/);
    assert.doesNotMatch(text, /BETTERFETCH_API_KEY/);
    assert.equal(mock.requestsTo(SCRAPE)[0].headers.authorization, "Bearer bf_live_saved");
  });

  test("a per-address pairing throttle says when to retry, without a plan upsell", async () => {
    mock.respond("POST /api/v1/auth/device/start", {
      status: 429,
      headers: { "Retry-After": "60" },
      body: {
        success: false,
        errorCode: "rate_limited",
        error: "Too many pairing requests from this address; retry after 60 seconds",
        requestId: "req_pair",
        creditsUsed: 0,
        retryAfter: 60,
        detail: "Too many pairing requests from this address; retry after 60 seconds",
      },
    });
    const result = await client.callTool({ name: "betterfetch_connect", arguments: {} });
    const text = toolText(result);
    assert.equal(result.isError, true);
    assert.match(text, /retry after 60 seconds/);
    assert.doesNotMatch(text, /Higher plans|tab=billing/, text);
  });

  test("betterfetch_connect keeps polling through a 5xx", async () => {
    mock.respond(
      POLL,
      { status: 502, body: { detail: "Bad Gateway" } },
      { body: { status: "approved", apiKey: "bf_live_repaired", planId: "starter", creditsBalance: 7500 } }
    );
    const result = await client.callTool({ name: "betterfetch_connect", arguments: { pollToken: POLL_TOKEN } });
    const text = toolText(result);
    assert.equal(result.isError ?? false, false, text);
    assert.match(text, /Connected/);
    assert.equal(readCredentials(home).apiKey, "bf_live_repaired");
    assert.doesNotMatch(text, /BETTERFETCH_API_KEY/);
  });
});
