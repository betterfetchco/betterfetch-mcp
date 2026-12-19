import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { API_KEY_ENV } from "./constants.js";

export interface StoredCredentials {
  apiKey: string;
  apiBaseUrl?: string;
  savedAt: string;
}

/**
 * Where the key in use came from. An environment key (usually the `env` block
 * of an MCP client config) always wins, so pairing can't replace it.
 */
export type KeySource = "env" | "file";

export interface ApiKey {
  value: string;
  source: KeySource;
}

export function credentialsPath(): string {
  return join(homedir(), ".betterfetch", "credentials.json");
}

export function envApiKey(): string | null {
  return process.env[API_KEY_ENV]?.trim() || null;
}

export function loadApiKey(): ApiKey | null {
  const fromEnv = envApiKey();
  if (fromEnv) return { value: fromEnv, source: "env" };

  const file = credentialsPath();
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<StoredCredentials>;
    const apiKey = typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "";
    return apiKey ? { value: apiKey, source: "file" } : null;
  } catch {
    return null;
  }
}

export function saveApiKey(apiKey: string, apiBaseUrl?: string): string {
  const dir = join(homedir(), ".betterfetch");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = credentialsPath();
  const payload: StoredCredentials = {
    apiKey: apiKey.trim(),
    ...(apiBaseUrl ? { apiBaseUrl } : {}),
    savedAt: new Date().toISOString(),
  };
  writeFileSync(file, JSON.stringify(payload, null, 2) + "\n", { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Ignore on filesystems that don't support POSIX chmod
  }
  return file;
}
