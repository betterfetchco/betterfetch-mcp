#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { callScrape, DEFAULT_API_BASE_URL, fetchAccountUsage, pollDevicePairing, PUBLIC_BILLING_URL, startDevicePairing, } from "./client.js";
import { credentialsPath, loadApiKey, saveApiKey } from "./credentials.js";
const VERSION = "0.1.0";
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
async function runCliLogin() {
    console.log("Starting BetterFetch 1-click browser login...");
    const session = await startDevicePairing("BetterFetch CLI / MCP");
    console.log("");
    console.log(`  1. Open this link in your browser:`);
    console.log(`     ${session.verificationUrl}`);
    console.log(`  2. Confirm pairing code: ${session.userCode}`);
    console.log("");
    console.log("Waiting for approval (up to 10 minutes)...");
    const deadline = Date.now() + session.expiresIn * 1000;
    const intervalMs = Math.max(2000, (session.intervalSeconds || 2) * 1000);
    while (Date.now() < deadline) {
        await sleep(intervalMs);
        const poll = await pollDevicePairing(session.pollToken);
        if (poll.status === "approved" && poll.apiKey) {
            const saved = saveApiKey(poll.apiKey, DEFAULT_API_BASE_URL);
            console.log("");
            console.log(`Connected! Saved API key to ${saved}`);
            console.log(`Plan: ${poll.planId ?? "free"} · Credits remaining: ${poll.creditsBalance ?? 1500}`);
            process.exit(0);
        }
        if (poll.status === "expired" || poll.status === "not_found") {
            console.error("Pairing code expired. Please run `npx @betterfetch/mcp login` again.");
            process.exit(1);
        }
    }
    console.error("Timed out waiting for browser approval.");
    process.exit(1);
}
async function formatUnauthenticatedPrompt() {
    try {
        const session = await startDevicePairing("MCP Client");
        return [
            "BetterFetch is not connected yet (no BETTERFETCH_API_KEY found).",
            "",
            "To connect in 1 click (1,500 free credits/month, no credit card):",
            `1. Ask the user to open: ${session.verificationUrl}`,
            `2. Confirm pairing code: ${session.userCode}`,
            `3. Once the user approves in their browser, call \`betterfetch_connect\` with:`,
            `   pollToken: "${session.pollToken}"`,
            "",
            "Or set the BETTERFETCH_API_KEY environment variable from https://betterfetch.co/dashboard",
        ].join("\n");
    }
    catch (err) {
        return `BetterFetch is not authenticated. Set BETTERFETCH_API_KEY or visit https://betterfetch.co/signup (${err instanceof Error ? err.message : "pairing unavailable"}).`;
    }
}
async function runMcpServer() {
    const server = new McpServer({
        name: "betterfetch",
        version: VERSION,
    });
    server.tool("betterfetch_scrape", "Scrape any public URL via BetterFetch. Amazon product URLs automatically return structured JSON (asin, title, price, currency, inStock) for 1 credit; all other URLs return clean, LLM-ready Markdown for 1 credit. Blocked or failed scrapes cost 0 credits.", {
        url: z.string().url().describe("Public http(s) URL to scrape"),
        formats: z
            .array(z.enum(["structured", "markdown", "html", "rawHtml", "links", "json"]))
            .optional()
            .describe("Output formats. Omit to auto-select 'structured' for supported storefronts (e.g. Amazon) or 'markdown' for other pages."),
        geo: z
            .enum(["au", "gb", "us"])
            .optional()
            .describe("Preferred storefront country region (defaults to 'au' for Amazon)."),
        mode: z
            .enum(["auto", "generic"])
            .optional()
            .describe("Use 'auto' (default) for structured extraction on supported sites, or 'generic' to force Markdown/HTML."),
        onlyMainContent: z
            .boolean()
            .optional()
            .describe("Strip nav/footer/scripts in Markdown/HTML mode (default true)."),
        render: z
            .boolean()
            .optional()
            .describe("Force full JavaScript browser rendering immediately for dynamic pages."),
        timeout: z
            .number()
            .int()
            .min(5000)
            .max(90000)
            .optional()
            .describe("Timeout budget in milliseconds (default 45000)."),
    }, async (args) => {
        const apiKey = loadApiKey();
        if (!apiKey) {
            return {
                isError: true,
                content: [{ type: "text", text: await formatUnauthenticatedPrompt() }],
            };
        }
        const res = await callScrape(apiKey, {
            url: args.url,
            formats: args.formats,
            geo: args.geo,
            mode: args.mode,
            onlyMainContent: args.onlyMainContent,
            render: args.render,
            timeout: args.timeout ?? 45_000,
        });
        if (res.httpStatus === 401) {
            return {
                isError: true,
                content: [
                    {
                        type: "text",
                        text: "Your BetterFetch API key is invalid or revoked. Call `betterfetch_connect` to pair a fresh key or check https://betterfetch.co/dashboard",
                    },
                ],
            };
        }
        if (res.httpStatus === 402) {
            const detail = res.body.detail || res.body;
            const upgradeUrl = String(detail.upgradeUrl || PUBLIC_BILLING_URL);
            return {
                isError: true,
                content: [
                    {
                        type: "text",
                        text: [
                            "BetterFetch credit balance exhausted (0 credits remaining).",
                            `Upgrade your plan (Starter $15/mo for 7,500 credits, Pro $75/mo for 125,000 credits):`,
                            upgradeUrl,
                        ].join("\n"),
                    },
                ],
            };
        }
        const data = res.body.data || {};
        const blocks = [];
        if (res.body.success) {
            if (data.structured) {
                blocks.push(JSON.stringify(data.structured, null, 2));
            }
            else if (typeof data.markdown === "string") {
                blocks.push(data.markdown);
            }
            else {
                blocks.push(JSON.stringify(data, null, 2));
            }
        }
        else {
            blocks.push(`Scrape failed (${String(res.body.errorCode || res.httpStatus)}): ${String(res.body.error || "Unknown error")}. 0 credits charged.`);
        }
        const metaParts = [
            `handler=${String(res.body.handler || "generic")}`,
            `creditsUsed=${res.creditsUsed ?? 0}`,
        ];
        if (res.creditsRemaining !== undefined) {
            metaParts.push(`creditsRemaining=${res.creditsRemaining}`);
        }
        if (res.body.geoUsed) {
            metaParts.push(`geo=${String(res.body.geoUsed)}`);
        }
        blocks.push(`\n---\n[${metaParts.join(" · ")}]`);
        if (res.creditsRemaining !== undefined &&
            res.creditsRemaining <= 200 &&
            res.creditsRemaining > 0) {
            blocks.push(`Low credit notice: ${res.creditsRemaining} credits remaining on ${res.planId || "current"} plan. Upgrade anytime at ${PUBLIC_BILLING_URL}`);
        }
        return {
            isError: !res.body.success,
            content: [{ type: "text", text: blocks.join("\n") }],
        };
    });
    server.tool("betterfetch_usage", "Check your BetterFetch plan, remaining credit balance, monthly reset date, and rate limits (0 credits).", {}, async () => {
        const apiKey = loadApiKey();
        if (!apiKey) {
            return {
                isError: true,
                content: [{ type: "text", text: await formatUnauthenticatedPrompt() }],
            };
        }
        const usage = await fetchAccountUsage(apiKey);
        return {
            content: [{ type: "text", text: JSON.stringify(usage.account, null, 2) }],
        };
    });
    server.tool("betterfetch_connect", "Connect this MCP server to your BetterFetch account via 1-click browser pairing (no manual API key copying). Call with no arguments to get a pairing link, then call again with pollToken once approved.", {
        pollToken: z
            .string()
            .optional()
            .describe("The pollToken returned by an earlier betterfetch_connect call."),
        clientName: z
            .string()
            .max(64)
            .optional()
            .describe("Optional label for the minted API key (e.g. 'Claude Desktop')."),
    }, async (args) => {
        if (!args.pollToken) {
            const session = await startDevicePairing(args.clientName || "MCP Client");
            return {
                content: [
                    {
                        type: "text",
                        text: [
                            `Open this link to connect BetterFetch (1,500 free credits/month):`,
                            session.verificationUrl,
                            "",
                            `Pairing code: ${session.userCode}`,
                            `pollToken: ${session.pollToken}`,
                            "",
                            `Once you approve in the browser, tell me and I will complete the connection with pollToken "${session.pollToken}".`,
                        ].join("\n"),
                    },
                ],
            };
        }
        // Poll up to ~15 seconds in case user just clicked Approve
        for (let i = 0; i < 6; i++) {
            const poll = await pollDevicePairing(args.pollToken);
            if (poll.status === "approved" && poll.apiKey) {
                const saved = saveApiKey(poll.apiKey, DEFAULT_API_BASE_URL);
                return {
                    content: [
                        {
                            type: "text",
                            text: `Connected! Saved BetterFetch API key to ${saved}.\nPlan: ${poll.planId ?? "free"} · Credits remaining: ${poll.creditsBalance ?? 1500}`,
                        },
                    ],
                };
            }
            if (poll.status === "expired" || poll.status === "not_found" || poll.status === "consumed") {
                return {
                    isError: true,
                    content: [
                        {
                            type: "text",
                            text: `Pairing session status is "${poll.status}". Call betterfetch_connect with no arguments to start a new link.`,
                        },
                    ],
                };
            }
            await sleep(2500);
        }
        return {
            content: [
                {
                    type: "text",
                    text: `Still waiting for browser approval (credentials file: ${credentialsPath()}). Once you click Approve on betterfetch.co/connect, call betterfetch_connect again with the same pollToken.`,
                },
            ],
        };
    });
    const transport = new StdioServerTransport();
    await server.connect(transport);
}
const cmd = process.argv[2];
if (cmd === "login") {
    runCliLogin().catch((err) => {
        console.error(err instanceof Error ? err.message : err);
        process.exit(1);
    });
}
else {
    runMcpServer().catch((err) => {
        console.error("BetterFetch MCP server error:", err);
        process.exit(1);
    });
}
