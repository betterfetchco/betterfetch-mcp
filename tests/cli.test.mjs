import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { startMockRouter } from "./helpers/mock-router.mjs";
import { homeEnv, PKG, readCredentials, runCli, tempHome, writeCredentials } from "./helpers/run.mjs";

const INSTALL_CMD = "npx -y github:betterfetchco/betterfetch-mcp";

const ACCOUNT = {
  success: true,
  account: {
    planId: "free",
    planName: "Free",
    creditsBalance: 1234,
    monthlyCredits: 1500,
    maxConcurrency: 3,
    rpmLimit: 20,
    creditsResetAt: "2027-01-01T00:00:00Z",
    subscriptionStatus: "active",
    upgradeUrl: "https://betterfetch.co/dashboard?tab=billing",
  },
};

describe("help and version", () => {
  test("--version prints the package version and exits", async () => {
    const r = await runCli(["--version"], { env: homeEnv(tempHome()) });
    assert.equal(r.timedOut, false);
    assert.equal(r.code, 0);
    assert.equal(r.stdout.trim(), PKG.version);
  });

  for (const flag of ["--help", "-h", "help"]) {
    test(`${flag} prints usage with every command`, async () => {
      const r = await runCli([flag], { env: homeEnv(tempHome()) });
      assert.equal(r.code, 0);
      assert.match(r.stdout, /Usage:/);
      for (const cmd of ["login", "usage", "--version", "--help"]) assert.ok(r.stdout.includes(cmd), cmd);
      assert.ok(r.stdout.includes(INSTALL_CMD));
    });
  }

  test("an unknown command fails fast instead of starting the stdio server", async () => {
    const r = await runCli(["credits"], { env: homeEnv(tempHome()), timeoutMs: 5_000 });
    assert.equal(r.timedOut, false);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /Unknown command "credits"/);
    assert.match(r.stderr, /--help/);
  });
});

describe("usage", () => {
  let mock;
  before(async () => (mock = await startMockRouter()));
  after(() => mock.close());
  beforeEach(() => mock.reset());

  test("prints plan, credits and limits for the saved key", async () => {
    const home = tempHome();
    writeCredentials(home, "bf_live_saved");
    mock.respond("GET /api/v1/account", { body: ACCOUNT });
    const r = await runCli(["usage"], { env: { ...homeEnv(home), BETTERFETCH_API_URL: mock.url } });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /Free/);
    assert.match(r.stdout, /1,234 of 1,500/);
    assert.match(r.stdout, /3 concurrent/);
    assert.match(r.stdout, /20 requests\/min/);
    assert.match(r.stdout, /2027-01-01/);
    const [req] = mock.requestsTo("GET /api/v1/account");
    assert.equal(req.headers.authorization, "Bearer bf_live_saved");
    assert.equal(req.headers["x-betterfetch-client"], "cli");
  });

  test("without a key it says how to log in", async () => {
    const r = await runCli(["usage"], { env: { ...homeEnv(tempHome()), BETTERFETCH_API_URL: mock.url } });
    assert.equal(r.code, 1);
    assert.ok(r.stderr.includes(`${INSTALL_CMD} login`), r.stderr);
    assert.equal(mock.requests.length, 0);
  });

  test("a revoked BETTERFETCH_API_KEY says to remove or replace it", async () => {
    mock.respond("GET /api/v1/account", { status: 401, body: { detail: "Invalid or revoked API key" } });
    const r = await runCli(["usage"], {
      env: { ...homeEnv(tempHome()), BETTERFETCH_API_URL: mock.url, BETTERFETCH_API_KEY: "bf_live_revoked" },
    });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /BETTERFETCH_API_KEY/);
    assert.match(r.stderr, /remove|replace/i);
    assert.doesNotMatch(r.stderr, /Account lookup failed/);
  });
});

describe("login", () => {
  let mock;
  before(async () => (mock = await startMockRouter()));
  after(() => mock.close());
  beforeEach(() => mock.reset());

  const START = {
    body: {
      userCode: "BF-TEST-CODE",
      pollToken: "bf_dev_0123456789abcdef0123456789abcdef",
      verificationUrl: "https://betterfetch.co/connect?code=BF-TEST-CODE",
      expiresIn: 60,
      intervalSeconds: 1,
    },
  };

  test("keeps polling through network errors and 5xx responses until approved", async () => {
    const home = tempHome();
    mock.respond("POST /api/v1/auth/device/start", START);
    mock.respond(
      "POST /api/v1/auth/device/poll",
      { destroy: true },
      { status: 503, contentType: "text/plain", body: "Service Unavailable" },
      { body: { status: "pending" } },
      { body: { status: "approved", apiKey: "bf_live_new", planId: "free", creditsBalance: 1500 } }
    );
    const r = await runCli(["login"], { env: { ...homeEnv(home), BETTERFETCH_API_URL: mock.url } });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /Connected/);
    assert.equal(readCredentials(home).apiKey, "bf_live_new");
    assert.equal(mock.requestsTo("POST /api/v1/auth/device/poll").length, 4);
  });

  test("an expired code points at the github: install command", async () => {
    mock.respond("POST /api/v1/auth/device/start", START);
    mock.respond("POST /api/v1/auth/device/poll", { body: { status: "expired" } });
    const r = await runCli(["login"], { env: { ...homeEnv(tempHome()), BETTERFETCH_API_URL: mock.url } });
    assert.equal(r.code, 1);
    assert.ok(r.stderr.includes(`${INSTALL_CMD} login`), r.stderr);
    assert.doesNotMatch(r.stderr, /@betterfetch\/mcp/);
  });

  test("warns that BETTERFETCH_API_KEY overrides the paired key", async () => {
    mock.respond("POST /api/v1/auth/device/start", START);
    mock.respond("POST /api/v1/auth/device/poll", { body: { status: "approved", apiKey: "bf_live_new" } });
    const r = await runCli(["login"], {
      env: { ...homeEnv(tempHome()), BETTERFETCH_API_URL: mock.url, BETTERFETCH_API_KEY: "bf_live_env" },
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /BETTERFETCH_API_KEY/);
    assert.match(r.stderr, /takes precedence/);
  });

  describe("browser", { skip: process.platform === "win32" && "uses a POSIX shell script as BROWSER" }, () => {
    function recorder(home) {
      const script = join(home, "browser.sh");
      const log = join(home, "opened.txt");
      writeFileSync(script, `#!/bin/sh\nprintf '%s' "$1" > '${log}'\n`);
      chmodSync(script, 0o755);
      return { script, log };
    }

    test("opens the verification URL", async () => {
      const home = tempHome();
      const { script, log } = recorder(home);
      mock.respond("POST /api/v1/auth/device/start", START);
      mock.respond("POST /api/v1/auth/device/poll", { body: { status: "approved", apiKey: "bf_live_new" } });
      const r = await runCli(["login"], { env: { ...homeEnv(home), BETTERFETCH_API_URL: mock.url, BROWSER: script } });
      assert.equal(r.code, 0, r.stderr);
      assert.equal(readFileSync(log, "utf8"), START.body.verificationUrl);
      assert.ok(r.stdout.includes(START.body.verificationUrl), "the URL is printed as well");
    });

    test("--no-browser only prints the URL", async () => {
      const home = tempHome();
      const { script, log } = recorder(home);
      mock.respond("POST /api/v1/auth/device/start", START);
      mock.respond("POST /api/v1/auth/device/poll", { body: { status: "approved", apiKey: "bf_live_new" } });
      const r = await runCli(["login", "--no-browser"], {
        env: { ...homeEnv(home), BETTERFETCH_API_URL: mock.url, BROWSER: script },
      });
      assert.equal(r.code, 0, r.stderr);
      assert.equal(existsSync(log), false);
      assert.ok(r.stdout.includes(START.body.verificationUrl));
    });
  });
});
