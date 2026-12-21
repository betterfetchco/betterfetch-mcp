// The development toolchain is pinned separately from any consumer runtime.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const node = read(".nvmrc").trim();
const { packageManager } = JSON.parse(read("package.json"));
const [, version] = packageManager.split("@");
const installed = execFileSync(process.execPath, [process.env.npm_execpath, "--version"], {
  encoding: "utf8",
}).trim();
if (process.versions.node !== node || installed !== version) {
  throw new Error(`Verify requires Node ${node} and ${packageManager}.`);
}

// Check new files as well as tracked files. Directives belong in reviewed config.
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
}).split("\0");
const directive = /(?:eslint|oxlint)-disable\b|@ts-(?:ignore|expect-error|nocheck)\b/iu;
for (const file of files) {
  if (!/\.[cm]?[jt]sx?$/i.test(file) || !existsSync(file)) continue;
  for (const [index, line] of read(file).split(/\r?\n/).entries()) {
    if (directive.test(line)) {
      console.error(`${file}:${index + 1} inline lint or type suppression`);
      process.exitCode = 1;
    }
  }
}
