import assert from "node:assert/strict";
import { test } from "node:test";
import { scrapeAbortMs } from "../dist/client.js";

test("the client gives up on a scrape only after the router would have", () => {
  // The router allows the upstream `timeout` + 10 s, plus bookkeeping. Without a
  // timeout it applies its per-site default (45 s for Amazon), up to the 90 s maximum.
  assert.equal(scrapeAbortMs(undefined), 110_000);
  assert.ok(scrapeAbortMs(undefined) > 45_000 + 10_000);
  assert.equal(scrapeAbortMs(10_000), 30_000);
});
