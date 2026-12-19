import { spawn } from "node:child_process";

export interface BrowserCommand {
  command: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}

/** cmd.exe treats these as operators even inside a URL; `^` escapes them. */
function escapeForCmd(value: string): string {
  return value.replace(/[\^&|<>()%!"]/g, "^$&");
}

/**
 * The command that opens `url` in the user's browser, or null when we shouldn't
 * try (BROWSER=none, a headless Linux session, or a URL that isn't http(s)).
 * A BROWSER environment variable overrides the platform default.
 */
export function browserCommand(
  url: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env
): BrowserCommand | null {
  let target: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    target = parsed.href;
  } catch {
    return null;
  }

  const override = env.BROWSER?.trim();
  if (override) return override.toLowerCase() === "none" ? null : { command: override, args: [target] };

  switch (platform) {
    case "darwin":
      return { command: "open", args: [target] };
    case "win32":
      return {
        command: env.ComSpec || "cmd.exe",
        args: ["/d", "/c", "start", '""', escapeForCmd(target)],
        windowsVerbatimArguments: true,
      };
    default:
      // Without a display xdg-open falls back to a terminal browser (or fails); just print the link.
      if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return null;
      return { command: "xdg-open", args: [target] };
  }
}

/** Try to open `url`; resolves false when no browser could be started. Never throws. */
export function openBrowser(url: string): Promise<boolean> {
  const cmd = browserCommand(url);
  if (!cmd) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (opened: boolean) => {
      if (!settled) {
        settled = true;
        resolve(opened);
      }
    };
    try {
      const child = spawn(cmd.command, cmd.args, {
        stdio: "ignore",
        detached: true,
        windowsHide: true,
        windowsVerbatimArguments: cmd.windowsVerbatimArguments,
      });
      child.on("error", () => finish(false));
      child.on("exit", (code) => finish(code === 0));
      // A browser launched directly (BROWSER=firefox) keeps running; don't wait for it.
      setTimeout(() => {
        child.unref();
        finish(true);
      }, 3_000).unref();
    } catch {
      finish(false);
    }
  });
}
