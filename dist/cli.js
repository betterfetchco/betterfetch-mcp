import { openBrowser } from "./browser.js";
import { fetchAccountUsage, pollDevicePairing, startDevicePairing } from "./client.js";
import { API_KEY_ENV, DEFAULT_API_BASE_URL, RUN_COMMAND } from "./constants.js";
import { credentialsPath, envApiKey, loadApiKey, saveApiKey } from "./credentials.js";
import { describeError, toApiError } from "./errors.js";
import { pollIntervalMs, waitForApproval } from "./pairing.js";
import { VERSION } from "./version.js";
function helpText() {
    return `BetterFetch MCP server and CLI ${VERSION}

Usage:
  ${RUN_COMMAND} [command] [options]

Commands:
  (none)        Start the MCP server on stdio. MCP clients run this for you.
  login         Connect this machine to your BetterFetch account in the browser.
  usage         Show your plan, remaining credits and rate limits (costs 0 credits).
  help          Show this help.

Options:
  -h, --help        Show this help.
  -v, --version     Print the version.
  --no-browser      (login) Print the approval link without opening a browser.

Environment:
  ${API_KEY_ENV}   API key to use. Takes precedence over the key saved by login.
  BETTERFETCH_API_URL   API base URL (default https://betterfetch.co).
  BROWSER               Command that opens links during login; "none" disables it.

login saves the key to ${credentialsPath()} (readable only by you).
Docs: https://betterfetch.co/docs/mcp`;
}
const OPTIONS_BY_COMMAND = new Map([
    ["login", ["--no-browser"]],
    ["usage", []],
]);
function usageError(message) {
    console.error(`${message}\nRun \`${RUN_COMMAND} --help\` for usage.`);
    return 2;
}
function formatNumber(n) {
    return typeof n === "number" ? n.toLocaleString("en-US") : "?";
}
function envKeyWarning() {
    return `Note: ${API_KEY_ENV} is set in this environment and takes precedence over the key login saves. Unset it (and remove it from any MCP client config that sets it) to use the paired key.`;
}
async function login(flags) {
    if (envApiKey())
        console.error(envKeyWarning());
    let session;
    try {
        session = await startDevicePairing("BetterFetch CLI / MCP");
    }
    catch (err) {
        console.error(describeError(toApiError(err), { surface: "cli", action: "Login" }));
        return 1;
    }
    console.log("");
    console.log("  Open this link to approve this device:");
    console.log(`    ${session.verificationUrl}`);
    console.log(`  Check that the page shows the code ${session.userCode}, then click Approve.`);
    console.log("");
    if (!flags.includes("--no-browser")) {
        const opened = await openBrowser(session.verificationUrl);
        console.log(opened ? "Opened your browser." : "Couldn't open a browser here; open the link above on any device.");
    }
    const expiresInSeconds = typeof session.expiresIn === "number" && session.expiresIn > 0 ? session.expiresIn : 600;
    const minutes = Math.max(1, Math.round(expiresInSeconds / 60));
    console.log(`Waiting for approval (the code expires in ${minutes} minute${minutes === 1 ? "" : "s"})...`);
    const outcome = await waitForApproval({
        poll: () => pollDevicePairing(session.pollToken),
        deadline: Date.now() + expiresInSeconds * 1000,
        intervalMs: pollIntervalMs(session.intervalSeconds),
        onRetry: (error, delayMs) => {
            const reason = error.status && !error.message.startsWith("HTTP ") ? `HTTP ${error.status}: ${error.message}` : error.message;
            console.error(`Couldn't check for approval (${reason}); retrying in ${Math.ceil(delayMs / 1000)} s...`);
        },
    });
    switch (outcome.status) {
        case "approved": {
            const saved = saveApiKey(outcome.apiKey, DEFAULT_API_BASE_URL);
            console.log("");
            console.log(`Connected! Saved your API key to ${saved}`);
            const details = [
                outcome.planId ? `Plan: ${outcome.planId}` : undefined,
                typeof outcome.creditsBalance === "number" ? `Credits remaining: ${formatNumber(outcome.creditsBalance)}` : undefined,
            ].filter(Boolean);
            if (details.length > 0)
                console.log(details.join(" · "));
            return 0;
        }
        case "expired":
        case "not_found":
            console.error(`The pairing code expired. Run \`${RUN_COMMAND} login\` again.`);
            return 1;
        case "consumed":
            console.error(`This pairing code was already used. Run \`${RUN_COMMAND} login\` again.`);
            return 1;
        case "failed":
            console.error(describeError(outcome.error, { surface: "cli", action: "Login" }));
            return 1;
        case "timeout":
            console.error(outcome.lastError
                ? `Gave up waiting for approval: ${outcome.lastError.message}. Run \`${RUN_COMMAND} login\` again.`
                : `Timed out waiting for browser approval. Run \`${RUN_COMMAND} login\` again.`);
            return 1;
    }
}
function formatAccount(account, keySource) {
    const lines = [
        `BetterFetch account (key from ${keySource})`,
        `  Plan:      ${account.planName} (${account.planId}), ${account.subscriptionStatus}`,
        `  Credits:   ${formatNumber(account.creditsBalance)} of ${formatNumber(account.monthlyCredits)} left this month`,
    ];
    if (account.creditsResetAt)
        lines.push(`  Resets:    ${account.creditsResetAt.slice(0, 10)}`);
    lines.push(`  Limits:    ${formatNumber(account.maxConcurrency)} concurrent requests, ${formatNumber(account.rpmLimit)} requests/min`, `  Upgrade:   ${account.upgradeUrl}`);
    return lines.join("\n");
}
async function usage() {
    const key = loadApiKey();
    if (!key) {
        console.error(`Not logged in. Run \`${RUN_COMMAND} login\`, or set ${API_KEY_ENV}.`);
        return 1;
    }
    try {
        const { account } = await fetchAccountUsage(key.value, DEFAULT_API_BASE_URL, "cli");
        const source = key.source === "env" ? `the ${API_KEY_ENV} environment variable` : credentialsPath();
        console.log(formatAccount(account, source));
        return 0;
    }
    catch (err) {
        console.error(describeError(toApiError(err), { key, surface: "cli", action: "Account lookup" }));
        return 1;
    }
}
/** Run a CLI command. `args` excludes the node binary and script path. */
export async function runCli(args) {
    const [command, ...rest] = args;
    if (command === "-h" || command === "--help" || command === "help" || rest.includes("--help") || rest.includes("-h")) {
        console.log(helpText());
        return 0;
    }
    if (command === "-v" || command === "--version" || command === "version") {
        console.log(VERSION);
        return 0;
    }
    const allowed = OPTIONS_BY_COMMAND.get(command);
    if (!allowed)
        return usageError(`Unknown command "${command}".`);
    const unknown = rest.find((arg) => !allowed.includes(arg));
    if (unknown)
        return usageError(`Unknown option "${unknown}" for ${command}.`);
    return command === "login" ? login(rest) : usage();
}
