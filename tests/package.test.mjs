import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PKG } from "./helpers/run.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const README = readFileSync(new URL("../README.md", import.meta.url), "utf8");

test("no script makes github: installs compile from source", () => {
  // npm runs a full `npm install` (dev dependencies included) in the cloned repo
  // when any of these exist, then `prepare`. dist/ is committed instead.
  for (const name of ["build", "prepare", "prepack", "preinstall", "install", "postinstall"]) {
    assert.equal(PKG.scripts?.[name], undefined, `scripts.${name} must not be defined`);
  }
  for (const script of Object.values(PKG.scripts)) assert.doesNotMatch(script, /\bchmod\b/);
});

test("one bin, pointing at the committed entry point", () => {
  assert.deepEqual(PKG.bin, { "betterfetch-mcp": "dist/index.js" });
  const entry = readFileSync(new URL("../dist/index.js", import.meta.url), "utf8");
  assert.ok(entry.startsWith("#!/usr/bin/env node\n"), "shebang with LF line ending");
});

test("the packed tarball contains every dist module", () => {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const out = execFileSync(npm, ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: ROOT,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  const files = JSON.parse(out)[0].files.map((f) => f.path.replace(/\\/g, "/"));
  const modules = readdirSync(new URL("../dist", import.meta.url)).filter((f) => f.endsWith(".js"));
  assert.ok(modules.includes("index.js"));
  for (const module of modules) assert.ok(files.includes(`dist/${module}`), `dist/${module} missing from ${files.join(", ")}`);
  assert.ok(!files.some((f) => f.startsWith("src/") || f.startsWith("tests/")), files.join(", "));
});

test("engines and README agree on Node 20+", () => {
  assert.equal(PKG.engines.node, ">=20.0.0");
  assert.match(README, /Node\.js 20 or later/);
});

test("README installs from GitHub until the npm package is published", () => {
  assert.ok(README.includes("npx -y github:betterfetchco/betterfetch-mcp"));
  assert.doesNotMatch(README, /npx (-y )?@betterfetch\//);
});
