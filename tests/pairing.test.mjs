import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BetterFetchApiError } from "../dist/errors.js";
import { backoffMs, pollIntervalMs, waitForApproval } from "../dist/pairing.js";

/** A fake clock: sleep() advances time instantly and records each wait. */
function fakeClock(start = 1_000_000) {
  let now = start;
  const sleeps = [];
  return {
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    sleeps,
  };
}

const httpError = (status, extra = {}) => new BetterFetchApiError({ status, code: `http_${status}`, message: `HTTP ${status}`, ...extra });
const networkError = () => new TypeError("fetch failed", { cause: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }) });

function scripted(steps) {
  const calls = [];
  return {
    calls,
    poll: async () => {
      const step = steps[Math.min(calls.length, steps.length - 1)];
      calls.push(step);
      if (step instanceof Error) throw step;
      return step;
    },
  };
}

describe("waitForApproval", () => {
  test("retries network errors, 5xx and 429 with backoff until approved", async () => {
    const clock = fakeClock();
    const { poll, calls } = scripted([
      networkError(),
      httpError(502),
      httpError(429, { retryAfterSeconds: 10 }),
      { status: "pending" },
      { status: "approved", apiKey: "bf_live_new", planId: "free", creditsBalance: 1500 },
    ]);
    const retries = [];
    const outcome = await waitForApproval({
      poll,
      deadline: clock.now() + 600_000,
      intervalMs: 2_000,
      sleep: clock.sleep,
      now: clock.now,
      onRetry: (error, delay) => retries.push([error.status, delay]),
    });
    assert.deepEqual(outcome, { status: "approved", apiKey: "bf_live_new", planId: "free", creditsBalance: 1500 });
    assert.equal(calls.length, 5);
    // interval, then 1x/2x/4x backoff (Retry-After raises the third), then back to the interval.
    assert.deepEqual(clock.sleeps, [2_000, 2_000, 4_000, 10_000, 2_000]);
    assert.deepEqual(retries, [[0, 2_000], [502, 4_000], [429, 10_000]]);
  });

  test("keeps retrying an unreachable API until the code expires", async () => {
    const clock = fakeClock();
    const { poll, calls } = scripted([networkError()]);
    const outcome = await waitForApproval({ poll, deadline: clock.now() + 600_000, intervalMs: 2_000, sleep: clock.sleep, now: clock.now });
    assert.equal(outcome.status, "timeout");
    assert.equal(outcome.lastError.code, "network");
    assert.ok(calls.length > 20, `polled ${calls.length} times`);
    assert.ok(Math.max(...clock.sleeps) <= 30_000, "backoff is capped at 30 s");
  });

  test("stops on a 4xx that retrying can't fix", async () => {
    const clock = fakeClock();
    const { poll, calls } = scripted([httpError(422)]);
    const outcome = await waitForApproval({ poll, deadline: clock.now() + 600_000, intervalMs: 2_000, sleep: clock.sleep, now: clock.now });
    assert.equal(outcome.status, "failed");
    assert.equal(outcome.error.status, 422);
    assert.equal(calls.length, 1);
  });

  for (const status of ["expired", "not_found", "consumed"]) {
    test(`ends on '${status}'`, async () => {
      const clock = fakeClock();
      const { poll } = scripted([{ status: "pending" }, { status }]);
      const outcome = await waitForApproval({ poll, deadline: clock.now() + 600_000, intervalMs: 2_000, sleep: clock.sleep, now: clock.now });
      assert.deepEqual(outcome, { status });
    });
  }

  test("times out while pending, and `immediate` polls before the first wait", async () => {
    const clock = fakeClock();
    const { poll, calls } = scripted([{ status: "pending" }]);
    const outcome = await waitForApproval({
      poll,
      deadline: clock.now() + 15_000,
      intervalMs: 2_500,
      immediate: true,
      sleep: clock.sleep,
      now: clock.now,
    });
    assert.deepEqual(outcome, { status: "timeout" });
    assert.equal(clock.sleeps[0], 2_500);
    assert.equal(calls.length, 7); // t=0, 2.5, 5, 7.5, 10, 12.5, 15 s
  });
});

test("pollIntervalMs clamps the server's interval", () => {
  assert.equal(pollIntervalMs(2), 2_000);
  assert.equal(pollIntervalMs(0.01), 1_000);
  assert.equal(pollIntervalMs(600), 30_000);
  assert.equal(pollIntervalMs(undefined), 2_000);
  assert.equal(pollIntervalMs("5"), 2_000);
});

test("backoffMs doubles per failure, caps, and honours Retry-After", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => backoffMs(2_000, n, 30_000)), [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  assert.equal(backoffMs(2_000, 1, 30_000, 60), 60_000);
});
