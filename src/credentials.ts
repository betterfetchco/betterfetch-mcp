import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface StoredCredentials {
  apiKey: string;
  apiBaseUrl?: string;
  savedAt: string;
}

export function credentialsPath(): string {
  return join(homedir(), ".betterfetch", "credentials.json");
}

export function loadApiKey(): string | null {
  const fromEnv = process.env.BETTERFETCH_API_KEY?.trim();
  if (fromEnv) return fromEnv;

  const file = credentialsPath();
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<StoredCredentials>;
    return typeof parsed.apiKey === "string" && parsed.apiKey.trim()
      ? parsed.apiKey.trim()
      : null;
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
