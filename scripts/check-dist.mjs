// Run by `npm run check:dist` after a fresh compile. Fails when dist/ differs
// from what is committed: changed, deleted or new (untracked) files.
// `git diff` alone misses new files, and `npx github:` installs run the
// committed dist/ as-is, so a module that was never committed crashes them.
import { execFileSync } from "node:child_process";

let status;
try {
  status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all", "--", "dist"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (err) {
  console.error(`check:dist needs git and a git checkout: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

if (status.trim()) {
  console.error(
    "dist/ does not match the committed build. Commit every file `npm run compile` changed, added or removed under dist/:\n" +
      status
  );
  process.exit(1);
}
console.log("dist/ matches the committed build.");
