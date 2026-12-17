const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveWindowsApp } = require("../app/windows-launch");
const { local } = require("../app/commands");
test("German launch shortcuts leave free-form requests for Astra", () => {
  for (const prompt of [
    "Öffne Chrome",
    "Starte Google Chrome",
    "Chrome öffnen",
  ])
    assert.deepEqual(local(prompt, "de", "win32"), {
      action: "open",
      text: "chrome",
    });
  assert.equal(
    local("Öffne Chrome und suche nach Rezepten", "de", "win32"),
    undefined,
  );
});
test("Use the registered Chrome shortcut only if it points to Chrome", () => {
  const env = { ProgramData: "C:\\Data" };
  const path = "D:\\Browser\\chrome.exe";
  const exists = (p) => p.endsWith("Google Chrome.lnk") || p === path;
  const resolve = (target) =>
    resolveWindowsApp(
      "chrome.exe",
      {
        readShortcutLink: () => ({ target, args: "--ignored" }),
      },
      env,
      exists,
    );
  assert.equal(resolve(path), path);
  assert.equal(resolve("D:\\other.exe"), "chrome.exe");
  assert.throws(() => resolveWindowsApp("other.exe", {}), /Unsupported/);
});
test(
  "Routine gives Astra the current screen to find an unlisted app",
  {
    skip: process.platform !== "win32",
  },
  async () => {
    const { Subscription } = require("../app/codex");
    const sent = [];
    const bot = Object.assign(Object.create(Subscription.prototype), {
      routine: true,
      threadId: "t",
      current: { id: "turn", rounds: 0 },
      arm() {},
      status() {},
      frame: async () => "data:image/png;base64,YQ==",
      act: async () => assert.fail("Invalid batch ran"),
      server: { send: (reply) => sent.push(reply) },
    });
    const request = (id) =>
      bot.receive({
        method: "item/tool/call",
        id,
        params: {
          threadId: "t",
          turnId: "turn",
          tool: "desktop",
          arguments: { steps: [{ action: "open", text: "Example App" }] },
        },
      });
    await request(1);
    assert.match(sent[0].result.contentItems[0].text, /Start search/);
    assert.equal(sent[0].result.contentItems[1].type, "inputImage");
    await assert.rejects(request(2), /Unsupported app/);
  },
);
