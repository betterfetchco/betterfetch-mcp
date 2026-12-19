import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { callScrape, fetchAccountUsage, pollDevicePairing, startDevicePairing } from "./client.js";
import { API_AMAZON_SCRAPE_TIMEOUT_MS, API_DEFAULT_SCRAPE_TIMEOUT_MS, API_KEY_ENV, DASHBOARD_URL, DEFAULT_API_BASE_URL, MAX_SCRAPE_TIMEOUT_MS, MIN_SCRAPE_TIMEOUT_MS, PUBLIC_BILLING_URL, RUN_COMMAND, } from "./constants.js";
import { credentialsPath, envApiKey, loadApiKey, saveApiKey } from "./credentials.js";
import { describeError, toApiError } from "./errors.js";
import { waitForApproval } from "./pairing.js";
import { VERSION } from "./version.js";
const FORMATS = ["structured", "markdown", "html", "rawHtml", "links", "json"];
/** How long betterfetch_connect keeps polling within one tool call. */
const CONNECT_POLL_BUDGET_MS = 15_000;
const CONNECT_POLL_INTERVAL_MS = 2_500;
function textResult(text, isError = false) {
    return { content: [{ type: "text", text }], isError };
}
function envKeyNote() {
    return `Note: ${API_KEY_ENV} is set in this MCP server's config and takes precedence over a paired key, so the paired key won't be used until the user removes ${API_KEY_ENV} from the betterfetch entry in their MCP client config and restarts the client.`;
}
async function unauthenticatedPrompt() {
    try {
        const session = await startDevicePairing("MCP Client");
        return [
            `BetterFetch is not connected yet (no ${API_KEY_ENV} and no saved login).`,
            "",
            "To connect with one click (new accounts get 1,500 free credits a month, no card needed):",
            `1. Ask the user to open: ${session.verificationUrl}`,
            `2. They check that the page shows the code ${session.userCode} and click Approve.`,
            `3. Then call betterfetch_connect with pollToken: "${session.pollToken}"`,
            "",
            `Alternatively the user can run \`${RUN_COMMAND} login\` in a terminal, or set ${API_KEY_ENV} in this server's MCP config (keys: ${DASHBOARD_URL}).`,
        ].join("\n");
    }
    catch (err) {
        return [
            `BetterFetch is not connected yet (no ${API_KEY_ENV} and no saved login), and starting browser pairing failed:`,
            describeError(toApiError(err), { surface: "mcp", action: "Pairing" }),
            `The user can run \`${RUN_COMMAND} login\` in a terminal, or set ${API_KEY_ENV} in this server's MCP config (keys: ${DASHBOARD_URL}).`,
        ].join("\n");
    }
}
/** Successful scrape data as text: structured JSON and/or Markdown, plus any other requested formats. */
function renderData(data) {
    const parts = [];
    if (data.structured !== undefined && data.structured !== null)
        parts.push(JSON.stringify(data.structured, null, 2));
    if (typeof data.markdown === "string")
        parts.push(data.markdown);
    if (parts.length === 0)
        return JSON.stringify(data, null, 2);
    const others = Object.fromEntries(Object.entries(data).filter(([key]) => key !== "structured" && key !== "markdown" && key !== "metadata"));
    if (Object.keys(others).length > 0)
        parts.push(JSON.stringify(others, null, 2));
    return parts.join("\n\n");
}
function keyDescription(key) {
    return key.source === "env"
        ? `${API_KEY_ENV} from this server's MCP config`
        : `saved login (${credentialsPath()})`;
}
export function createServer() {
    const server = new McpServer({ name: "betterfetch", version: VERSION });
    server.registerTool("betterfetch_scrape", {
        title: "Fetch a web page",
        description: "Fetch a public URL with BetterFetch. Amazon product pages and TikTok video URLs return structured JSON " +
            "(for Amazon: asin, title, price, priceValue, currency, availability, inStock). Any other URL returns the page " +
            "as Markdown with navigation, scripts and footers removed. If a site blocks the request, BetterFetch retries " +
            "through VPN and real-browser fetches; pages that only render with JavaScript need render: true. " +
            "Costs 1 credit on success and 0 when the fetch fails, is blocked or times out.",
        inputSchema: {
            url: z.string().url().describe("Public http(s) URL to fetch."),
            formats: z
                .array(z.enum(FORMATS))
                .optional()
                .describe("What to return. Omit for 'structured' on Amazon product and TikTok video URLs and 'markdown' elsewhere. " +
                "'html' is cleaned HTML, 'rawHtml' the unmodified page, 'links' the links on the page, 'json' the parsed body of a JSON URL."),
            geo: z
                .enum(["au", "gb", "uk", "us"])
                .optional()
                .describe("Country to fetch from: 'au', 'gb' or 'us' ('uk' means 'gb'). Use the site's home market for local prices, " +
                "currency and availability. Amazon pages default to 'au' when omitted."),
            mode: z
                .enum(["auto", "generic"])
                .optional()
                .describe("'auto' (default) uses the structured extractors for Amazon and TikTok URLs; 'generic' returns page content (Markdown/HTML) for any URL."),
            onlyMainContent: z
                .boolean()
                .optional()
                .describe("Remove navigation, headers, footers and scripts from Markdown and HTML output (default true)."),
            render: z
                .boolean()
                .optional()
                .describe("Fetch with a real browser from the first attempt so JavaScript-rendered content is included. Slower; use it " +
                "when a page comes back empty or as an app shell. Default false: BetterFetch starts with a fast HTTP fetch and " +
                "switches to a browser only when the site blocks it."),
            timeout: z
                .number()
                .int()
                .min(MIN_SCRAPE_TIMEOUT_MS)
                .max(MAX_SCRAPE_TIMEOUT_MS)
                .optional()
                .describe(`Time budget in milliseconds, ${MIN_SCRAPE_TIMEOUT_MS} to ${MAX_SCRAPE_TIMEOUT_MS}. Omit it for the API's per-site ` +
                `default (${API_DEFAULT_SCRAPE_TIMEOUT_MS} ms; ${API_AMAZON_SCRAPE_TIMEOUT_MS} ms for Amazon).`),
        },
        annotations: { openWorldHint: true },
    }, async (args) => {
        const key = loadApiKey();
        if (!key)
            return textResult(await unauthenticatedPrompt(), true);
        let res;
        try {
            res = await callScrape(key.value, {
                url: args.url,
                formats: args.formats,
                geo: args.geo === "uk" ? "gb" : args.geo,
                mode: args.mode,
                onlyMainContent: args.onlyMainContent,
                render: args.render,
                timeout: args.timeout,
            });
        }
        catch (err) {
            // No response (dropped connection or client-side timeout): the router may still
            // finish the scrape and keep the credit.
            return textResult(`${describeError(toApiError(err, DEFAULT_API_BASE_URL), { key, surface: "mcp", action: "Scrape" })}\n` +
                "No response arrived, so the scrape may still have completed and used a credit. " +
                "Call betterfetch_usage to check the balance before retrying.", true);
        }
        const blocks = [];
        if (res.error) {
            blocks.push(describeError(res.error, { key, surface: "mcp", action: "Scrape" }));
            blocks.push(`${res.creditsUsed ?? 0} credits charged.`);
            if (res.error.requestId)
                blocks.push(`Request ID: ${res.error.requestId}`);
        }
        else {
            const data = res.body.data ?? {};
            blocks.push(renderData(data));
        }
        if (typeof res.body.handler === "string") {
            const meta = [`handler=${res.body.handler}`, `creditsUsed=${res.creditsUsed ?? 0}`];
            if (res.creditsRemaining !== undefined)
                meta.push(`creditsRemaining=${res.creditsRemaining}`);
            if (res.body.geoUsed)
                meta.push(`geo=${String(res.body.geoUsed)}`);
            blocks.push(`\n---\n[${meta.join(" · ")}]`);
        }
        if (!res.error && res.creditsRemaining !== undefined && res.creditsRemaining > 0 && res.creditsRemaining <= 200) {
            blocks.push(`Low credit notice: ${res.creditsRemaining} credits remaining on the ${res.planId ?? "current"} plan. Upgrade at ${PUBLIC_BILLING_URL}`);
        }
        return textResult(blocks.join("\n"), Boolean(res.error));
    });
    server.registerTool("betterfetch_usage", {
        title: "BetterFetch plan and credits",
        description: "Show the connected BetterFetch account's plan, remaining credits, monthly allowance, reset date, " +
            "concurrency and requests-per-minute limits, and upgrade link. Costs 0 credits.",
        annotations: { readOnlyHint: true, openWorldHint: false },
    }, async () => {
        const key = loadApiKey();
        if (!key)
            return textResult(await unauthenticatedPrompt(), true);
        try {
            const usage = await fetchAccountUsage(key.value);
            return textResult(`${JSON.stringify(usage.account, null, 2)}\n\nKey: ${keyDescription(key)}`);
        }
        catch (err) {
            return textResult(describeError(toApiError(err, DEFAULT_API_BASE_URL), { key, surface: "mcp", action: "Account lookup" }), true);
        }
    });
    server.registerTool("betterfetch_connect", {
        title: "Connect BetterFetch",
        description: "Connect this MCP server to a BetterFetch account by browser approval, with no API key to copy. Call with no " +
            "arguments to get a link and a pollToken, and show the link to the user. After they click Approve, call again " +
            "with the pollToken to save the key on this machine (~/.betterfetch/credentials.json). New accounts get 1,500 free credits a month. Costs 0 credits.",
        inputSchema: {
            pollToken: z.string().optional().describe("The pollToken returned by an earlier betterfetch_connect call."),
            clientName: z
                .string()
                .max(64)
                .optional()
                .describe("Optional label for the new API key (e.g. 'Claude Desktop')."),
        },
        annotations: { readOnlyHint: false, openWorldHint: false },
    }, async (args) => {
        const envNote = envApiKey() ? `\n\n${envKeyNote()}` : "";
        if (!args.pollToken) {
            let session;
            try {
                session = await startDevicePairing(args.clientName || "MCP Client");
            }
            catch (err) {
                return textResult(describeError(toApiError(err, DEFAULT_API_BASE_URL), { surface: "mcp", action: "Pairing" }), true);
            }
            return textResult([
                "Ask the user to open this link to connect BetterFetch (1,500 free credits a month):",
                session.verificationUrl,
                "",
                `They should check that the page shows the code ${session.userCode}, then click Approve.`,
                `pollToken: ${session.pollToken}`,
                "",
                `Once they have approved, call betterfetch_connect again with pollToken "${session.pollToken}".`,
            ].join("\n") + envNote);
        }
        const pollToken = args.pollToken;
        const outcome = await waitForApproval({
            poll: () => pollDevicePairing(pollToken),
            deadline: Date.now() + CONNECT_POLL_BUDGET_MS,
            intervalMs: CONNECT_POLL_INTERVAL_MS,
            maxBackoffMs: 5_000,
            immediate: true,
        });
        switch (outcome.status) {
            case "approved": {
                const saved = saveApiKey(outcome.apiKey, DEFAULT_API_BASE_URL);
                const details = [
                    outcome.planId ? `Plan: ${outcome.planId}` : undefined,
                    typeof outcome.creditsBalance === "number" ? `Credits remaining: ${outcome.creditsBalance}` : undefined,
                ].filter(Boolean);
                return textResult(`Connected! Saved the BetterFetch API key to ${saved}.${details.length ? `\n${details.join(" · ")}` : ""}${envNote}`);
            }
            case "expired":
            case "not_found":
            case "consumed":
                return textResult(`This pairing session is ${outcome.status === "consumed" ? "already used" : "expired"} (status "${outcome.status}"). Call betterfetch_connect with no arguments to start a new link.`, true);
            case "failed":
                return textResult(describeError(outcome.error, { surface: "mcp", action: "Pairing" }), true);
            case "timeout":
                return textResult(outcome.lastError
                    ? `Couldn't check the pairing status: ${outcome.lastError.message}. Call betterfetch_connect again with the same pollToken in a moment.`
                    : "Still waiting for the user to click Approve on betterfetch.co/connect. Once they have, call betterfetch_connect again with the same pollToken.");
        }
    });
    return server;
}
export async function runMcpServer() {
    if (process.stdin.isTTY) {
        console.error(`BetterFetch MCP server ${VERSION} is running on stdio, waiting for an MCP client. ` +
            `MCP clients start it for you; run \`${RUN_COMMAND} --help\` for CLI commands. Press Ctrl+C to exit.`);
    }
    await createServer().connect(new StdioServerTransport());
}
