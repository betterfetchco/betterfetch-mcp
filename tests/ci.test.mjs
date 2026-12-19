import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const CI = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** Every step in ci.yml, with what decides how a Windows runner executes it. */
function steps() {
  const jobs = CI.slice(CI.indexOf("\njobs:\n")).split(/\n(?=  [\w-]+:\n)/).slice(1);
  return jobs.flatMap((job) => {
    const [head, body = ""] = job.split("\n    steps:\n");
    const jobName = head.match(/^ {2}([\w-]+):/)[1];
    const jobOnWindows = /windows/i.test(head);
    return body.split(/\n(?= {6}- )/).map((chunk) => {
      const condition = chunk.match(/^\s+(?:- )?if:\s*(.+)$/m)?.[1] ?? "";
      const block = chunk.match(/run: \|\n((?: {10}.*(?:\n|$))+)/);
      const inline = chunk.match(/run: (?!\|)(.+)$/m);
      const commands = block
        ? block[1].split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"))
        : inline
          ? [inline[1].trim()]
          : [];
      return {
        label: `${jobName} / ${chunk.match(/name:\s*(.+)/)?.[1] ?? chunk.trim().split("\n")[0]}`,
        shell: chunk.match(/^\s+(?:- )?shell:\s*(\S+)/m)?.[1],
        onWindows: jobOnWindows && !/runner\.os != 'Windows'/.test(condition),
        commands,
      };
    });
  });
}

test("the step parser sees the CLI smoke test and the cmd.exe npx step", () => {
  const all = steps();
  assert.ok(all.some((s) => s.label.endsWith("Smoke test the CLI") && s.commands.length === 2 && s.onWindows));
  assert.ok(all.some((s) => s.shell === "cmd" && s.commands.length === 2 && s.onWindows));
});

test("no multi-command step runs under pwsh on Windows", () => {
  // pwsh, the Windows default shell, reports only the last command's exit code,
  // so an earlier failing command can't fail the job.
  for (const step of steps()) {
    if (step.onWindows && !step.shell) {
      assert.ok(step.commands.length <= 1, `${step.label}: ${step.commands.length} commands under pwsh; set shell: bash`);
    }
  }
});

test("cmd.exe steps run npm and npx with `call`", () => {
  // npm and npx are batch files on Windows: without `call`, cmd.exe never returns
  // to the step's next line.
  for (const step of steps().filter((s) => s.shell === "cmd")) {
    for (const command of step.commands) assert.doesNotMatch(command, /^(npx|npm)\b/, `${step.label}: ${command}`);
  }
});
