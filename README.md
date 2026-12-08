# BetterFetch MCP Server

Official Model Context Protocol (MCP) server for **[BetterFetch](https://betterfetch.co)** — web data infrastructure built for hard sites.

- **Amazon structured extraction for 1 credit:** `amazon.*` product URLs automatically route to a dedicated stealth Camoufox worker returning deterministic `asin`, `title`, `price`, `priceValue`, `currency`, `availability`, and `inStock`.
- **Clean Markdown for any public website:** Automatic 3-tier escalation (`direct` → `vpn` → `browser`) with navs, scripts, and footers stripped.
- **0 credits on failures:** Captchas, blocks, SSRF rejections, and timeouts never deduct from your balance.
- **1-click browser login:** No manual JSON editing required — connect in 15 seconds with 1,500 free credits/month.

---

## Quick Install

### Claude Code
```bash
claude mcp add betterfetch -- npx -y @betterfetch/mcp
```
*(Or run directly from GitHub: `claude mcp add betterfetch -- npx -y github:betterfetchco/betterfetch-mcp`)*

### Cursor / Windsurf / Claude Desktop (`mcp.json`)
```json
{
  "mcpServers": {
    "betterfetch": {
      "command": "npx",
      "args": ["-y", "@betterfetch/mcp"]
    }
  }
}
```

### 1-Click Login (No Copy-Paste)
Run once in your terminal:
```bash
npx -y @betterfetch/mcp login
```
Or simply ask your AI agent to scrape any URL — if you aren't logged in yet, BetterFetch returns a 1-click `https://betterfetch.co/connect?code=BF-XXXX-XXXX` link and saves your minted key to `~/.betterfetch/credentials.json` (`0600`).

Prefer static env vars? Pass `BETTERFETCH_API_KEY=bf_live_...` in your MCP server `env` block instead.

---

## Tools

| Tool | Description | Credits |
|---|---|---:|
| `betterfetch_scrape` | Scrape any public URL (`url`, optional `formats`, `geo`, `mode`, `render`). Auto-routes `amazon.*` to structured JSON and all other sites to Markdown. | `1` on success / `0` on failure |
| `betterfetch_usage` | Check your current plan, remaining credits, reset date, and rate limits. | `0` |
| `betterfetch_connect` | Start or complete 1-click browser pairing without manually editing config files. | `0` |

---

## Plans & Pricing

| Plan | Price | Credits / mo | Concurrency |
|---|---:|---:|---:|
| **Free** | $0 | 1,500 | 3 |
| **Starter** | $15/mo | 7,500 | 8 |
| **Pro** | $75/mo | 125,000 | 30 |
| **Growth** | $299/mo | 650,000 | 60 |

Get your free account at **[betterfetch.co](https://betterfetch.co)**.

## License
MIT
