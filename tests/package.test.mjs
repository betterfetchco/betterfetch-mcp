import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PKG, tempHome } from "./helpers/run.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const README = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const CHECK_DIST = fileURLToPath(new URL("../scripts/check-dist.mjs", import.meta.url));

test("check:dist fails on new, changed and deleted dist/ files, not only changed ones", () => {
  // `git diff` ignores untracked files, so a compiled module that was never
  // committed passed the old check while github: installs crashed without it.
  assert.equal(PKG.scripts["check:dist"], "npm run compile && node scripts/check-dist.mjs");

  const repo = tempHome();
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      cwd: repo,
      stdio: "pipe",
    });
  const check = () => spawnSync(process.execPath, [CHECK_DIST], { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  mkdirSync(join(repo, "dist"));
  writeFileSync(join(repo, "dist", "index.js"), "export {};\n");
  git("add", ".");
  git("commit", "-q", "--no-verify", "-m", "init");
  assert.equal(check().status, 0, "clean dist/ passes");

  writeFileSync(join(repo, "notes.txt"), "outside dist/\n");
  assert.equal(check().status, 0, "files outside dist/ are not checked");

  writeFileSync(join(repo, "dist", "extra.js"), "export const x = 1;\n");
  let r = check();
  assert.equal(r.status, 1, "an untracked dist file fails");
  assert.match(r.stderr, /\?\? dist\/extra\.js/);
  rmSync(join(repo, "dist", "extra.js"));

  writeFileSync(join(repo, "dist", "index.js"), "export const changed = true;\n");
  r = check();
  assert.equal(r.status, 1, "a modified dist file fails");
  assert.match(r.stderr, /M dist\/index\.js/);

  rmSync(join(repo, "dist", "index.js"));
  r = check();
  assert.equal(r.status, 1, "a deleted dist file fails");
  assert.match(r.stderr, /D dist\/index\.js/);
});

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
  assert.ok(!files.some((f) => /^(src|tests|scripts)\//.test(f)), files.join(", "));
});

test("engines and README agree on Node 20+", () => {
  assert.equal(PKG.engines.node, ">=20.0.0");
  assert.match(README, /Node\.js 20 or later/);
});

test("README installs from GitHub until the npm package is published", () => {
  assert.ok(README.includes("npx -y github:betterfetchco/betterfetch-mcp"));
  assert.doesNotMatch(README, /npx (-y )?@betterfetch\//);
});
