import assert from "node:assert/strict";
import { test } from "node:test";
import { browserCommand } from "../dist/browser.js";

const URL_ = "https://betterfetch.co/connect?code=BF-ABCD-EFGH";

test("macOS uses open", () => {
  assert.deepEqual(browserCommand(URL_, "darwin", {}), { command: "open", args: [URL_] });
});

test("Linux uses xdg-open only when there is a display", () => {
  assert.deepEqual(browserCommand(URL_, "linux", { DISPLAY: ":0" }), { command: "xdg-open", args: [URL_] });
  assert.deepEqual(browserCommand(URL_, "linux", { WAYLAND_DISPLAY: "wayland-0" }), { command: "xdg-open", args: [URL_] });
  assert.equal(browserCommand(URL_, "linux", {}), null);
});

test("Windows uses start via cmd, escaping cmd operators", () => {
  const cmd = browserCommand("https://example.test/a?x=1&y=2|3", "win32", { ComSpec: "C:\\Windows\\system32\\cmd.exe" });
  assert.equal(cmd.command, "C:\\Windows\\system32\\cmd.exe");
  assert.equal(cmd.windowsVerbatimArguments, true);
  assert.deepEqual(cmd.args, ["/d", "/c", "start", '""', "https://example.test/a?x=1^&y=2^|3"]);
});

test("BROWSER overrides the default, and BROWSER=none disables opening", () => {
  assert.deepEqual(browserCommand(URL_, "darwin", { BROWSER: "/usr/bin/firefox" }), { command: "/usr/bin/firefox", args: [URL_] });
  assert.equal(browserCommand(URL_, "darwin", { BROWSER: "none" }), null);
  assert.equal(browserCommand(URL_, "win32", { BROWSER: "NONE" }), null);
});

test("only http(s) URLs are opened", () => {
  assert.equal(browserCommand("file:///etc/passwd", "darwin", {}), null);
  assert.equal(browserCommand("javascript:alert(1)", "darwin", {}), null);
  assert.equal(browserCommand("not a url", "darwin", {}), null);
});
