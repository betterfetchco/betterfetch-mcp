#!/usr/bin/env node
import { runCli } from "./cli.js";
import { runMcpServer } from "./server.js";
const args = process.argv.slice(2);
if (args.length === 0) {
    runMcpServer().catch((err) => {
        console.error("BetterFetch MCP server error:", err);
        process.exit(1);
    });
}
else {
    // Set the exit code rather than calling process.exit() so piped output is flushed first.
    runCli(args).then((code) => {
        process.exitCode = code;
    }, (err) => {
        console.error(err instanceof Error ? err.message : err);
        process.exitCode = 1;
    });
}
