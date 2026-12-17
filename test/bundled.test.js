const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { join, dirname } = require("node:path");
const { codexFile, whisperFile, unpacked } = require("../app/bundled");
const { WhisperServer } = require("../app/whisper-server");
const { ready, setWhisperStarter } = require("../app/local-services");
const { Subscription } = require("../app/codex");
const pack = require("../package.json");

test("only the installed app uses the programs it ships", () => {
  const exists = () => true;
  const file = join("R", "tools", "codex", "bin", "codex.exe");
  assert.equal(codexFile({ root: "R", source: false, exists }), file);
  assert.equal(codexFile({ root: "R", source: true, exists }), "");
  assert.equal(
    whisperFile({ root: "R", source: false, exists: () => false }),
    "",
  );
  assert.equal(whisperFile({ root: undefined, exists }), "");
  assert.equal(
    unpacked("C:\\a\\resources\\app.asar\\app\\x.exe"),
    "C:\\a\\resources\\app.asar.unpacked\\app\\x.exe",
  );
  assert.equal(unpacked("C:\\src\\app\\x.exe"), "C:\\src\\app\\x.exe");
});

function server(file = join("R", "whisper-server.exe")) {
  const runs = [];
  const whisper = new WhisperServer({
    file,
    cores: 12,
    launch: (program, args, options) => {
      const child = new EventEmitter();
      child.kill = () => (child.killed = true);
      runs.push({ program, args, options, child });
      return child;
    },
  });
  return { whisper, runs };
}

test("the bundled Whisper starts once, only locally, and ends with the app", () => {
  const { whisper, runs } = server();
  assert.equal(whisper.start(true), false, "another service keeps its port");
  assert.equal(whisper.start(false), true);
  assert.equal(whisper.start(true), true);
  assert.equal(runs.length, 1);
  const { args, options, child } = runs[0];
  assert.equal(args[args.indexOf("--host") + 1], "127.0.0.1");
  assert.equal(args[args.indexOf("-m") + 1], "ggml-base.bin");
  assert.equal(options.cwd, dirname(whisper.file));
  whisper.close();
  assert.equal(child.killed, true);
  assert.equal(whisper.start(false), false);
});

test("a Whisper that stops at once is not started in a loop", () => {
  const { whisper, runs } = server();
  whisper.start(false);
  runs[0].child.emit("exit", 1);
  assert.equal(whisper.start(false), false);
  assert.equal(runs.length, 1);
  assert.equal(server("").whisper.start(false), false);
});

test("speech waits while the bundled model loads", async (t) => {
  t.after(() => setWhisperStarter(null));
  const seen = [];
  setWhisperStarter((reachable) => seen.push(reachable) > 0);
  const replies = [
    () => Promise.reject(TypeError("fetch failed")),
    () => Response.json({ status: "loading model" }, { status: 503 }),
    () => Response.json({ status: "ok" }),
  ];
  await ready("whisper", async () => replies.shift()());
  assert.deepEqual(seen, [false, true]);
  setWhisperStarter(() => false);
  await assert.rejects(
    ready("whisper", () => Promise.reject(TypeError("fetch failed"))),
    /Cannot reach whisper-server/,
  );
});

test("background window control needs the choice to never be asked", async () => {
  for (const unattended of [true, false]) {
    const tools = [];
    const bot = Object.create(Subscription.prototype);
    Object.assign(bot, {
      routine: true,
      shareControls: true,
      unattended,
      speech: {},
      server: {
        account: async () => true,
        request: async (method, params) => {
          if (method === "model/list")
            return {
              data: [
                {
                  id: "vision",
                  model: "vision",
                  inputModalities: ["text", "image"],
                  hidden: false,
                  isDefault: true,
                },
              ],
            };
          tools.push(...(params.dynamicTools ?? []));
          return { thread: { id: "t" } };
        },
      },
    });
    await bot.start();
    const kinds = JSON.stringify(tools.find((x) => x.name === "parallel"));
    assert(kinds, "the parallel tool exists");
    assert.equal(
      kinds.includes('"invoke"'),
      unattended && process.platform === "win32",
    );
  }
});

test("the package has its own identity and cannot update to the original", () => {
  assert.equal(pack.skydriver, true);
  assert.equal(pack.build.appId, "app.skydriver.desktop");
  assert.equal(pack.build.publish, null);
  assert(pack.build.extraResources.includes("THIRD-PARTY.txt"));
});
