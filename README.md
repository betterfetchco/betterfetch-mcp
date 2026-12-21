# BetterFetch MCP Server

Official Model Context Protocol (MCP) server for **[BetterFetch](https://betterfetch.co)**, web data infrastructure built for hard sites.

- **Structured Amazon data for 1 credit:** Amazon product URLs (`amazon.*/dp/…`) return JSON with `asin`, `title`, `price`, `priceValue`, `currency`, `availability` and `inStock`. TikTok video URLs return structured JSON too.
- **Clean Markdown for any public page:** menus, scripts and footers are stripped. Blocked requests are retried through VPN and real-browser fetches; set `render: true` for pages that only render with JavaScript.
- **0 credits on failures:** blocked, invalid and timed-out fetches never cost credits.
- **Browser login, no key to copy:** approve the connection in your browser and get 1,500 free credits a month.

---

## Install

You need **Node.js 20 or later** and **Git** (npm uses Git to fetch the package from GitHub). Every client runs the same command:

```bash
npx -y github:betterfetchco/betterfetch-mcp
```

The first start downloads the package and its dependencies (about 25 MB), which can take up to half a minute on a slow connection; later starts take a few seconds. Name the server `betterfetch` in every client, and **restart the client after adding it**: clients load MCP servers when they start.

### Claude Code

```bash
claude mcp add --scope user betterfetch -- npx -y github:betterfetchco/betterfetch-mcp
```

On native Windows (not WSL), wrap `npx` in `cmd /c`:

```bash
claude mcp add --scope user betterfetch -- cmd /c npx -y github:betterfetchco/betterfetch-mcp
```

This saves the server to `~/.claude.json`. Start a new Claude Code session, then run `/mcp` to check that `betterfetch` is connected.

### Cursor

Add this to `~/.cursor/mcp.json` (Windows: `%USERPROFILE%\.cursor\mcp.json`), or to `.cursor/mcp.json` in a project to enable it there only:

```json
{
  "mcpServers": {
    "betterfetch": {
      "command": "npx",
      "args": ["-y", "github:betterfetchco/betterfetch-mcp"]
    }
  }
}
```

Keep any other servers already listed under `mcpServers`. Restart Cursor, then check that `betterfetch` is listed and enabled in Cursor's MCP settings.

### Claude Desktop

Open **Settings → Developer → Edit Config**, or edit the file directly:

| OS | Config file |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |

Add the same `mcpServers` entry as for Cursor (above). Quit Claude Desktop completely (from the menu bar on macOS or the system tray on Windows, not just by closing the window) and reopen it. BetterFetch's tools then appear in the chat's tools menu.

### Windsurf

Add the same `mcpServers` entry to Windsurf's MCP config:

| OS | Config file |
|---|---|
| macOS, Linux | `~/.codeium/windsurf/mcp_config.json` |
| Windows | `%USERPROFILE%\.codeium\windsurf\mcp_config.json` |

Then press **Refresh** in Cascade's MCP servers panel, or restart Windsurf.

### Other clients

Any MCP client that runs local (stdio) servers works with the command `npx` and the arguments `-y github:betterfetchco/betterfetch-mcp`. For Codex: `codex mcp add betterfetch -- npx -y github:betterfetchco/betterfetch-mcp`.

On Windows, if a client reports `spawn npx ENOENT` or the server never starts, use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "github:betterfetchco/betterfetch-mcp"]`.

---

## Connect your account

Ask your agent to scrape any URL, or to call `betterfetch_connect`. Until you're connected it replies with a link like `https://betterfetch.co/connect?code=BF-XXXX-XXXX`. Open it, sign in or create a free account, check the code matches and click **Approve**. The agent then saves your key to `~/.betterfetch/credentials.json` (readable only by you).

Or log in from a terminal. This opens your browser and waits for you to approve:

```bash
npx -y github:betterfetchco/betterfetch-mcp login
```

### Using an API key instead

Create a key at [betterfetch.co/dashboard](https://betterfetch.co/dashboard) and add it to the server's `env` block:

```json
{
  "mcpServers": {
    "betterfetch": {
      "command": "npx",
      "args": ["-y", "github:betterfetchco/betterfetch-mcp"],
      "env": { "BETTERFETCH_API_KEY": "bf_live_..." }
    }
  }
}
```

`BETTERFETCH_API_KEY` takes precedence over a key saved by browser login. If you revoke it, remove it from the config (or replace it) and restart the client; logging in again can't override it.

---

## Tools

| Tool | What it does | Credits |
|---|---|---:|
| `betterfetch_scrape` | Fetch a public URL. Amazon product and TikTok video URLs return structured JSON; other pages return Markdown. Options: `formats`, `geo` (`au`, `gb` or `us`; `uk` is accepted for `gb`), `mode`, `onlyMainContent`, `render`, `timeout` (5000 to 90000 ms; when omitted the API uses its per-site default, 30000 ms or 45000 ms for Amazon). | 1 on success, 0 on failure |
| `betterfetch_usage` | Your plan, remaining credits, reset date and rate limits. | 0 |
| `betterfetch_connect` | Start or finish browser login without editing config files. | 0 |

## Command line

```bash
npx -y github:betterfetchco/betterfetch-mcp login       # connect this machine in the browser
npx -y github:betterfetchco/betterfetch-mcp usage       # plan, credits and limits (0 credits)
npx -y github:betterfetchco/betterfetch-mcp --help      # all commands and options
npx -y github:betterfetchco/betterfetch-mcp --version
```

With no command it starts the MCP server on stdio, which is what MCP clients run. `login --no-browser` prints the link without opening a browser.

---

## Troubleshooting

- **The tools don't show up.** Restart the client completely after changing its config. Then run `npx -y github:betterfetchco/betterfetch-mcp --version` in a terminal: it should print a version number. If it fails, the error says what's missing.
- **The first start times out.** Run the `--version` command above once to fill npm's cache, then restart the client. In Claude Code you can also allow more startup time with `MCP_TIMEOUT=60000 claude`.
- **`spawn git ENOENT` or `git: command not found`.** Install [Git](https://git-scm.com/downloads), then restart the client so it picks up the new `PATH`.
- **Errors about the Node.js version, or `SyntaxError` on start.** Check `node --version` reports 20 or later. MCP clients use the first `node` and `npx` on their `PATH`, which can differ from your terminal's (for example with nvm). If so, set `"command"` to the full path of `npx`.
- **"rejected the BETTERFETCH_API_KEY".** The key in the server's `env` block is invalid or revoked. Remove it, or replace it with a current key from the [dashboard](https://betterfetch.co/dashboard), and restart the client.
- **Rate limit or "too many requests at once" (HTTP 429).** Your plan caps requests per minute and requests in flight (see below). Wait for the retry time in the message, or run fewer scrapes in parallel. Rate-limited requests cost 0 credits.
- **Credits used up (HTTP 402).** Upgrade at [betterfetch.co/dashboard?tab=billing](https://betterfetch.co/dashboard?tab=billing), or wait for the monthly reset.
- **The login link expired.** Pairing codes last 10 minutes. Run `login` again, or ask the agent to call `betterfetch_connect` again.
- **The browser didn't open during `login`.** Open the printed link yourself, on any device. Over SSH, run `login --no-browser`.
- **Check which account and key are in use.** Run `npx -y github:betterfetchco/betterfetch-mcp usage`. To log out, delete `~/.betterfetch/credentials.json`.

---

## Plans

| Plan | Price | Credits a month | Concurrent requests | Requests a minute |
|---|---:|---:|---:|---:|
| **Free** | $0 | 1,500 | 3 | 20 |
| **Starter** | $15/mo | 7,500 | 8 | 60 |
| **Pro** | $75/mo | 125,000 | 30 | 300 |
| **Growth** | $299/mo | 650,000 | 60 | 1,000 |

Get a free account at **[betterfetch.co](https://betterfetch.co)**.

---

## Development

Use Node 24.24.0 and npm 11.21.3 for development. Installed clients still
support Node 20 and later.

```bash
npm ci
npm run verify         # the complete local CI check
npm test               # compiles src/ to dist/, then runs the node:test suite against a mock API
npm run check:dist     # fails if a fresh compile changes, adds or deletes any dist/ file that isn't committed
```

`dist/` is committed because `npx github:` installs run it as-is. Commit every `dist/` change `npm run compile` makes, new files included, alongside your `src/` changes; a module missing from `dist/` crashes every user's server on startup. The compile script is deliberately not called `build` or `prepare`: for `github:` installs that define either, npm first installs every dev dependency in the cloned repo (including TypeScript's 26 MB native compiler), which slows every user's first start.

## License

MIT
