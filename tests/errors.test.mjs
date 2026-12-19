import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { describeError, isRetryable, parseApiError, parseRetryAfter, toApiError } from "../dist/errors.js";

const headers = (entries = {}) => new Headers(entries);
/** Bodies captured from the fleet/router-contract router; see `_source` in the file. */
const ENVELOPES = JSON.parse(readFileSync(new URL("./fixtures/router-envelope.json", import.meta.url), "utf8"));
const envKey = { value: "k", source: "env" };
const fileKey = { value: "k", source: "file" };

describe("parseApiError: current router bodies ({detail})", () => {
  test("401 detail string", () => {
    const e = parseApiError(401, headers(), { detail: "Invalid or revoked API key" });
    assert.equal(e.code, "unauthorized");
    assert.equal(e.message, "Invalid or revoked API key");
  });

  test("402 nested detail object keeps the upgrade link and plan", () => {
    const e = parseApiError(402, headers(), {
      detail: {
        errorCode: "credits_exhausted",
        error: "Credit balance exhausted on the free plan.",
        planId: "free",
        creditsRemaining: 0,
        upgradeUrl: "https://betterfetch.co/dashboard?tab=billing",
      },
    });
    assert.equal(e.code, "credits_exhausted");
    assert.equal(e.upgradeUrl, "https://betterfetch.co/dashboard?tab=billing");
    assert.equal(e.planId, "free");
  });

  test("429 concurrency vs rpm, with Retry-After", () => {
    const c = parseApiError(429, headers({ "Retry-After": "2" }), { detail: "concurrency limit exceeded (3 in-flight)" });
    assert.equal(c.code, "concurrency_limited");
    assert.equal(c.retryAfterSeconds, 2);
    const r = parseApiError(429, headers({ "Retry-After": "60" }), { detail: "rate limit exceeded (20 requests/min)" });
    assert.equal(r.code, "rate_limited");
    assert.equal(r.retryAfterSeconds, 60);
  });

  test("422 FastAPI list names each field without the 'body' prefix", () => {
    const e = parseApiError(422, headers(), {
      detail: [
        { type: "missing", loc: ["body", "url"], msg: "Field required" },
        { type: "value_error", loc: ["body", "formats", 0], msg: "Input should be 'markdown'" },
      ],
    });
    assert.equal(e.code, "invalid_request");
    assert.deepEqual(e.fields, ["url", "formats.0"]);
    assert.equal(e.message, "url: Field required; formats.0: Input should be 'markdown'");
  });
});

describe("parseApiError: envelope ({success:false, errorCode, error, requestId})", () => {
  test("reads errorCode, error, requestId and a top-level upgradeUrl", () => {
    const e = parseApiError(402, headers(), {
      success: false,
      errorCode: "credits_exhausted",
      error: "Credit balance exhausted",
      requestId: "req_1",
      upgradeUrl: "https://example.test/upgrade",
    });
    assert.deepEqual(
      { code: e.code, message: e.message, requestId: e.requestId, upgradeUrl: e.upgradeUrl },
      { code: "credits_exhausted", message: "Credit balance exhausted", requestId: "req_1", upgradeUrl: "https://example.test/upgrade" }
    );
  });

  test("422 field from `field`, `details` or `errors`", () => {
    assert.deepEqual(parseApiError(422, headers(), { success: false, errorCode: "invalid_request", error: "Bad geo", field: "geo" }).fields, ["geo"]);
    const d = parseApiError(422, headers(), {
      success: false,
      errorCode: "invalid_request",
      error: "Request validation failed",
      details: [{ loc: ["body", "timeout"], msg: "Input should be less than or equal to 90000" }],
    });
    assert.equal(d.message, "Request validation failed: timeout: Input should be less than or equal to 90000");
    assert.deepEqual(parseApiError(422, headers(), { errors: [{ param: "mode", message: "bad" }] }).fields, ["mode"]);
  });

  test("Retry-After may also arrive in the body; X-Request-Id header is used when the body has none", () => {
    const e = parseApiError(429, headers({ "x-request-id": "hdr_9" }), { success: false, errorCode: "rate_limited", error: "Slow down", retryAfter: 5 });
    assert.equal(e.retryAfterSeconds, 5);
    assert.equal(e.requestId, "hdr_9");
  });
});

describe("router-contract envelope bodies (captured)", () => {
  for (const name of ["value_error_geo", "extra_forbidden", "missing_url", "json_invalid", "list_index", "many"]) {
    test(`${name}: the envelope's error (which names any bad field) is the message, said once`, () => {
      const { status, body } = ENVELOPES[name];
      const e = parseApiError(status, headers(), body);
      assert.equal(e.code, "invalid_request");
      assert.equal(e.message, body.error);
      assert.equal(describeError(e, { surface: "mcp", action: "Scrape" }), `BetterFetch rejected the request: ${body.error}.`);
    });
  }

  test("fields still come from the envelope's detail list", () => {
    const fields = (name) => parseApiError(400, headers(), ENVELOPES[name].body).fields;
    assert.deepEqual(fields("value_error_geo"), ["geo"]);
    assert.deepEqual(fields("missing_url"), ["url"]);
    assert.deepEqual(fields("many"), ["url", "foo", "bar", "baz", "qux"]);
    assert.equal(fields("json_invalid"), undefined, "loc ['body', 1] is a position in the body, not a field");
  });

  test("per-address throttles (pairing, failed keys) don't upsell a plan or repeat the wait", () => {
    for (const name of ["auth_failure_throttle", "pairing_start_throttle", "pairing_poll_throttle"]) {
      const { status, retryAfter, body } = ENVELOPES[name];
      const e = parseApiError(status, headers({ "Retry-After": retryAfter }), body);
      assert.equal(e.code, "rate_limited");
      for (const key of [envKey, null]) {
        const text = describeError(e, { key, surface: "mcp", action: "Scrape" });
        assert.doesNotMatch(text, /Higher plans|tab=billing/, text);
        assert.match(text, /from this address; retry after 60 seconds/);
        assert.doesNotMatch(text, /Retry in 60 s/, "the wait is said once");
      }
    }
  });

  test("the account's requests-per-minute limit still points at higher plans", () => {
    const { status, retryAfter, body } = ENVELOPES.account_rpm;
    const e = parseApiError(status, headers({ "Retry-After": retryAfter }), body);
    const text = describeError(e, { key: envKey, surface: "mcp", action: "Scrape" });
    assert.match(text, /Rate limit exceeded \(1 requests\/min\)\. Retry in 60 s\./);
    assert.match(text, /Higher plans allow more requests per minute/);
  });

  test("a rate limit on a call made without a key (pairing) doesn't upsell", () => {
    const e = parseApiError(429, headers({ "Retry-After": "30" }), { detail: "rate limit exceeded" });
    const text = describeError(e, { surface: "mcp", action: "Pairing" });
    assert.match(text, /Retry in 30 s/);
    assert.doesNotMatch(text, /Higher plans/);
  });
});

describe("parseApiError: other bodies never produce an empty message", () => {
  test("plain-text 500", () => {
    const e = parseApiError(500, headers(), "Internal Server Error");
    assert.equal(e.code, "server_error");
    assert.equal(e.message, "Internal Server Error");
  });

  test("HTML error page falls back to the status line", () => {
    const e = parseApiError(502, headers(), "<html><body>Bad gateway</body></html>");
    assert.equal(e.code, "upstream_error");
    assert.equal(e.message, "HTTP 502 Bad Gateway");
  });

  test("empty body and success:false without details", () => {
    assert.equal(parseApiError(503, headers(), null).message, "HTTP 503 Service Unavailable");
    const e = parseApiError(200, headers(), { success: false });
    assert.equal(e.code, "failed");
    assert.equal(e.message, "no error details were returned");
  });
});

test("parseRetryAfter accepts seconds and HTTP dates", () => {
  const now = Date.parse("2026-12-19T00:00:00Z");
  assert.equal(parseRetryAfter("30", now), 30);
  assert.equal(parseRetryAfter("Sat, 19 Dec 2026 00:00:10 GMT", now), 10);
  assert.equal(parseRetryAfter("soon", now), undefined);
  assert.equal(parseRetryAfter(null, now), undefined);
});

test("toApiError maps fetch failures", () => {
  const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  assert.equal(toApiError(timeout).code, "timeout");
  const refused = new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" }) });
  const e = toApiError(refused, "https://betterfetch.co");
  assert.equal(e.code, "network");
  assert.equal(e.status, 0);
  assert.match(e.message, /Could not reach BetterFetch at https:\/\/betterfetch\.co \(connect ECONNREFUSED/);
});

test("isRetryable: no response, 408, 429 and 5xx only", () => {
  for (const status of [0, 408, 429, 500, 502, 503, 504]) assert.equal(isRetryable({ status, code: "x", message: "x" }), true, String(status));
  for (const status of [400, 401, 403, 404, 405, 422]) assert.equal(isRetryable({ status, code: "x", message: "x" }), false, String(status));
});

describe("describeError", () => {
  const revoked = parseApiError(401, headers(), { detail: "Invalid or revoked API key" });

  test("401 with an env key: remove or replace it in the MCP config; pairing can't override it", () => {
    const text = describeError(revoked, { key: { value: "k", source: "env" }, surface: "mcp" });
    assert.match(text, /BETTERFETCH_API_KEY/);
    assert.match(text, /MCP client config/);
    assert.match(text, /remove/);
    assert.match(text, /replace/);
    assert.match(text, /takes precedence/);
  });

  test("401 with a saved key: re-pair", () => {
    assert.match(describeError(revoked, { key: { value: "k", source: "file" }, surface: "mcp" }), /betterfetch_connect/);
    assert.match(describeError(revoked, { key: { value: "k", source: "file" }, surface: "cli" }), /github:betterfetchco\/betterfetch-mcp login/);
  });

  test("402 without an upgradeUrl falls back to the billing page", () => {
    const text = describeError(parseApiError(402, headers(), { success: false, errorCode: "credits_exhausted", error: "x" }), { surface: "mcp" });
    assert.match(text, /https:\/\/betterfetch\.co\/dashboard\?tab=billing/);
  });

  describe("401 and 403 that aren't about the user's key", () => {
    const keyAdvice = /BETTERFETCH_API_KEY|betterfetch_connect|login|remove|replace/;

    test("403 (e.g. an edge or WAF page) gets its own code and a generic message", () => {
      const e = parseApiError(403, headers(), "<html><body>Forbidden</body></html>");
      assert.equal(e.code, "forbidden");
      for (const key of [envKey, fileKey, null]) {
        const text = describeError(e, { key, surface: "mcp", action: "Scrape" });
        assert.doesNotMatch(text, keyAdvice, text);
        assert.match(text, /403/);
      }
    });

    test("a backend 401 the router passed through (body has `handler`) isn't blamed on the key", () => {
      // The current router copies an upstream status >= 400 and adds `handler` to the body.
      const body = { detail: "invalid bearer token", handler: "generic", operation: "scrape", creditsUsed: 0 };
      const e = parseApiError(401, headers(), body);
      assert.equal(e.code, "upstream_error");
      for (const key of [envKey, fileKey]) {
        for (const surface of ["mcp", "cli"]) {
          const text = describeError(e, { key, surface, action: "Scrape" });
          assert.doesNotMatch(text, keyAdvice, text);
          assert.match(text, /invalid bearer token/);
          assert.match(text, /HTTP 401/);
        }
      }
    });

    test("router 401s keep the key advice: {detail}, the envelope, or an explicit errorCode", () => {
      const bodies = [
        { detail: "Invalid or revoked API key" },
        ENVELOPES.unauthorized.body,
        { success: false, errorCode: "unauthorized", error: "Invalid or revoked API key", handler: "generic" },
      ];
      for (const body of bodies) {
        const e = parseApiError(401, headers(), body);
        assert.equal(e.code, "unauthorized", JSON.stringify(body));
        assert.match(describeError(e, { key: envKey, surface: "mcp" }), /remove BETTERFETCH_API_KEY/);
      }
    });
  });

  test("no shape yields 'Unknown error'", () => {
    const bodies = [null, "", {}, { success: false }, { detail: [] }, { detail: {} }, "<html></html>"];
    for (const status of [200, 400, 401, 402, 404, 422, 429, 500, 502, 503, 504]) {
      for (const body of bodies) {
        const text = describeError(parseApiError(status, headers(), body), { surface: "mcp", action: "Scrape" });
        assert.doesNotMatch(text, /unknown error/i, `${status} ${JSON.stringify(body)}`);
        assert.ok(text.length > 20, `${status} ${JSON.stringify(body)} -> ${text}`);
      }
    }
  });
});
