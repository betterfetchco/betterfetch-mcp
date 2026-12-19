// Spawn the built CLI / MCP server in an isolated home directory.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export const ENTRY = fileURLToPath(new URL("../../dist/index.js", import.meta.url));
export const PKG = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

export function tempHome() {
  return mkdtempSync(join(tmpdir(), "bf-mcp-test-"));
}

export function homeEnv(home) {
  // os.homedir() reads HOME on POSIX and USERPROFILE on Windows.
  return { HOME: home, USERPROFILE: home };
}

export function writeCredentials(home, apiKey) {
  mkdirSync(join(home, ".betterfetch"), { recursive: true });
  writeFileSync(
    join(home, ".betterfetch", "credentials.json"),
    JSON.stringify({ apiKey, savedAt: new Date().toISOString() })
  );
}

export function readCredentials(home) {
  return JSON.parse(readFileSync(join(home, ".betterfetch", "credentials.json"), "utf8"));
}

/** Run `node dist/index.js ...args` with stdin closed; resolves once it exits or times out. */
export function runCli(args, { env = {}, timeoutMs = 20_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [ENTRY, ...args], {
      env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, BROWSER: "none", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

/** Start the MCP server over stdio and return a connected SDK client. */
export async function connectMcp(env) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [ENTRY],
    env,
    stderr: "pipe",
  });
  const client = new Client({ name: "betterfetch-mcp-tests", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

export function toolText(result) {
  return (result.content ?? []).map((c) => c.text ?? "").join("\n");
}
