#!/usr/bin/env node
import { pollDevicePairing, startDevicePairing } from "./client.js";
import { DEFAULT_API_BASE_URL } from "./constants.js";
import { saveApiKey } from "./credentials.js";
import { runMcpServer } from "./server.js";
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
