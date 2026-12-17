const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const { setTimeout: wait } = require("node:timers/promises");

function frame(n) {
  const data = Buffer.alloc(34);
  data.writeUInt32BE(0x89504e47, 0);
  data.writeUInt32BE(1000, 16);
  data.writeUInt32BE(1000, 20);
  data.writeUInt32BE(n, 30);
  return "data:image/png;base64," + data.toString("base64");
}
function reply(block, stop) {
  const { input, text, ...start } = block;
  const delta = input
    ? { type: "input_json_delta", partial_json: JSON.stringify(input) }
    : { type: "text_delta", text };
  const usage = { input_tokens: 1000, output_tokens: 1 };
  return new Response(
    [
      { type: "message_start", message: { usage } },
      {
        type: "content_block_start",
        index: 0,
        content_block: { ...start, ...(input ? { input: {} } : { text: "" }) },
      },
      { type: "content_block_delta", index: 0, delta },
      { type: "content_block_stop", index: 0 },
      {
        type: "message_delta",
        delta: { stop_reason: stop },
        usage: { output_tokens: 50 },
      },
      { type: "message_stop" },
    ]
      .map((e) => "data: " + JSON.stringify(e) + "\n\n")
      .join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

// Runs the real main.js. Windows, input, network and profile are all fake.
test("Routine connects Claude, pauses, continues, discards and saves a budget", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-test-"));
  const ipcMain = new EventEmitter();
  const handlers = {};
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  const app = new EventEmitter();
  const ui = [];
  const clicks = [];
  let frames = 0;
  let bar;
  Object.assign(app, {
    requestSingleInstanceLock: () => true,
    whenReady: async () => {},
    quit() {},
    getPath: () => dir,
    setPath() {},
    getVersion: () => "0.7.0",
    getLocale: () => "en",
    getPreferredSystemLanguages: () => ["en-US"],
  });
  class Window extends EventEmitter {
    constructor() {
      super();
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, {
        setWindowOpenHandler() {},
        send: (name, kind, data) => {
          if (name !== "ui") return;
          ui.push([kind, structuredClone(data)]);
          if (kind === "media")
            setImmediate(() =>
              ipcMain.emit("result", null, data.id, frame(++frames)),
            );
        },
      });
    }
    loadFile(file) {
      if (file.endsWith("bar.html")) bar = this;
    }
    isDestroyed = () => false;
    isVisible = () => false;
    isFocused = () => false;
    getBounds = () => ({ x: 0, y: 0, width: 480, height: 60 });
    setBounds() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    setIgnoreMouseEvents() {}
    show() {}
    showInactive() {}
    focus() {}
    blur() {}
    hide() {}
  }
  const display = {
    id: 1,
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 1000, height: 1000 },
    workArea: { x: 0, y: 0, width: 1000, height: 1000 },
  };
  const screen = new EventEmitter();
  let pointer = { x: 0, y: 0 };
  Object.assign(screen, {
    getPrimaryDisplay: () => display,
    getDisplayMatching: () => display,
    getCursorScreenPoint: () => ({ ...pointer }),
    dipToScreenPoint: (p) => p,
    screenToDipPoint: (p) => p,
    dipToScreenRect: (_, r) => r,
  });
  const stub = (name, exports) => {
    const id = require.resolve(name);
    const original = require.cache[id];
    require.cache[id] = { loaded: true, exports };
    t.after(() => {
      if (original) require.cache[id] = original;
      else delete require.cache[id];
    });
  };
  const keys = new Set();
  stub("electron", {
    app,
    ipcMain,
    screen,
    BrowserWindow: Window,
    Tray: class extends EventEmitter {
      setToolTip() {}
      setContextMenu() {}
    },
    Menu: { buildFromTemplate: () => ({}) },
    globalShortcut: {
      register: (key) => !!keys.add(key),
      unregister: (key) => keys.delete(key),
      isRegistered: (key) => keys.has(key),
      unregisterAll: () => keys.clear(),
    },
    nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
    session: { defaultSession: { setDisplayMediaRequestHandler() {} } },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(s),
      decryptString: (b) => b.toString(),
    },
    systemPreferences: {
      getMediaAccessStatus: () => "granted",
      isTrustedAccessibilityClient: () => true,
    },
    shell: {},
    dialog: {},
    clipboard: {},
  });
  stub("../app/updates", {
    Updates: class {
      schedule() {}
    },
  });
  const driver = {
    typing: () => false,
    active: () => null,
    move: async (p) => (pointer = { x: p.x, y: p.y }),
    click: async (p) => clicks.push({ ...p }),
  };
  stub("../app/native", driver);
  stub("../app/linux", { linux: () => driver });
  stub("../app/controls/platform", {
    platformAccess: () => ({ close() {}, run: async () => null }),
  });
  stub("../app/controls/review", {
    approve: () => assert.fail("Routine does not ask for approval"),
    patchMatches: () => true,
    reviewing: () => false,
    reviewCount: () => 0,
  });
  const { fetch } = globalThis;
  const { defaultApp, argv } = process;
  const bodies = [];
  const replies = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    bodies.push(JSON.parse(options.body));
    return replies.shift()(options);
  };
  process.defaultApp = true;
  process.argv = [...argv, "--routine"];
  t.after(() => {
    app.emit("will-quit");
    globalThis.fetch = fetch;
    process.argv = argv;
    if (defaultApp === undefined) delete process.defaultApp;
    else process.defaultApp = defaultApp;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  require("../app/main");
  for (let i = 0; i < 100 && !bar; i++) await wait(5);
  assert(bar);

  const saved = handlers.save(null, {
    provider: "claude",
    model: "claude-opus-5-5",
    key: "sk-ant-synthetic",
    preferences: "",
    tokenBudget: 400000,
    onboarded: true,
  });
  assert.equal(saved.routine, true);
  assert.equal(saved.provider, "claude");
  assert.equal(saved.tokenBudget, 400000);
  assert.equal(JSON.stringify(saved).includes("synthetic"), false);
  // A new version keeps "never ask" in Routine. A theme is saved at once and
  // survives the next save, unknown values fall back.
  assert.equal(saved.reviewMode, "never");
  assert.equal(saved.theme.id, "red");
  handlers.theme(null, { id: "green", from: "x", script: "y" });
  const stored = JSON.parse(
    fs.readFileSync(path.join(dir, "preferences.json"), "utf8"),
  );
  assert.deepEqual(stored.theme, handlers.settings().theme);
  assert.deepEqual(stored.theme, {
    id: "green",
    from: "#f4434f",
    to: "#8f0a2c",
    angle: 135,
    tint: "soft",
  });
  const [command] = ipcMain.listeners("command");
  const last = (kind) => ui.filter(([name]) => name === kind).at(-1)?.[1];
  const click = {
    type: "tool_use",
    id: "a",
    name: "desktop",
    input: { goal: "Formular", steps: [{ action: "click", x: 400, y: 600 }] },
  };

  // Stop while the model is still thinking. The task stays resumable.
  let aborted = false;
  replies.push(
    ({ signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => {
          aborted = true;
          reject(signal.reason);
        }),
      ),
  );
  const first = command(null, "Trage das Formular ein");
  for (let i = 0; i < 200 && !bodies.length; i++) await wait(5);
  ipcMain.emit("stop");
  await first;
  assert.equal(aborted, true);
  assert.equal(last("paused"), true);
  assert.deepEqual(clicks, []);

  replies.push(
    () => reply(click, "tool_use"),
    () => reply({ type: "text", text: "Fertig" }, "end_turn"),
  );
  await command(null, "Weiter");
  assert.match(JSON.stringify(bodies[1].messages), /Trage das Formular ein/);
  assert.deepEqual(clicks, [{ x: 400, y: 600 }]);
  assert.equal(last("paused"), false);
  assert.equal(last("status"), "Fertig");
  assert.equal(last("busy"), false);
  assert.equal(last("usage").main.total, 2100);
  assert.equal(last("usage").limit, 400000);
  assert.equal(keys.has("Escape"), false);

  // A lost connection pauses as well, and Discard removes every trace.
  replies.push(() => Promise.reject(TypeError("fetch failed")));
  await command(null, "Noch ein Auftrag");
  assert.equal(last("paused"), true);
  ipcMain.emit("forget");
  assert.equal(last("paused"), false);
  assert.equal(last("usage"), null);
  replies.push(() => reply({ type: "text", text: "Neu" }, "end_turn"));
  await command(null, "Ganz neu");
  assert.doesNotMatch(JSON.stringify(bodies.at(-1)), /Formular|Noch ein/);

  // The Claude plan uses the CLI instead of a key, with the same controls.
  const { ClaudeCode } = require("../app/claude-code");
  const starts = [];
  ClaudeCode.prototype.launch = (args) => {
    const child = new EventEmitter();
    starts.push({ args, child });
    child.stdin = new EventEmitter();
    child.stdout = new PassThrough();
    const out = (m) => child.stdout.write(JSON.stringify(m) + "\n");
    child.kill = () => (child.killed = true);
    child.stdin.write = (line) => {
      const m = JSON.parse(line);
      if (m.type === "control_request")
        out({
          type: "control_response",
          response: {
            request_id: m.request_id,
            response: { account: { subscriptionType: "Claude Pro" } },
          },
        });
      // The first request never gets an answer, so Stop has to end it.
      if (m.type === "user" && starts.length > 1) {
        child.request = m;
        out({ type: "result", subtype: "success", result: "Aus dem Abo" });
      } else if (m.type === "user") child.request = m;
    };
    return child;
  };
  t.after(() => delete ClaudeCode.prototype.launch);
  const plan = handlers.save(null, {
    provider: "claudecode",
    model: "claude-sonnet-5-5",
    preferences: "",
    onboarded: true,
  });
  assert.equal(plan.provider, "claudecode");
  const requests = bodies.length;
  const waiting = command(null, "Lies den Bildschirm");
  for (let i = 0; i < 200 && !starts[0]?.child.request; i++) await wait(5);
  ipcMain.emit("stop");
  await waiting;
  assert.equal(starts[0].child.killed, true);
  assert.equal(last("paused"), true);
  await command(null, "Weiter");
  assert.equal(last("status"), "Aus dem Abo");
  assert.equal(last("paused"), false);
  assert.match(JSON.stringify(starts[1].child.request), /Lies den Bildschirm/);
  assert(starts[1].args.includes("claude-sonnet-5-5"));
  assert.equal(bodies.length, requests);

  if (process.env.SKY_TEST_SETTINGS)
    fs.writeFileSync(process.env.SKY_TEST_SETTINGS, JSON.stringify(saved));
});
