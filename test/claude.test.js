const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { setImmediate: tick } = require("node:timers/promises");
const { Claude, normalize } = require("../app/claude");
const { imageSize } = require("../app/image-size");
const { TaskState } = require("../app/task-state");
const { Usage } = require("../app/usage");
const { endpoint } = require("../app/local-services");
const { hints } = require("../app/controls/map");
const {
  saveConfig,
  readKey,
  availableKey,
  defaults,
} = require("../app/providers");

const api = "https://api.anthropic.com/v1/messages";
// Valid header, no picture content. Different names give different frames.
function screen(name = "a", width = 1440, height = 900) {
  const data = Buffer.alloc(30 + name.length);
  data.writeUInt32BE(0x89504e47, 0);
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  data.write(name, 30);
  return "data:image/png;base64," + data.toString("base64");
}
const usageOf = (input, read, written, output) => ({
  input_tokens: input,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: written,
  output_tokens: output,
});
function stream(blocks, stop, usage = usageOf(100, 1000, 200, 1)) {
  const events = [
    { type: "message_start", message: { usage } },
    { type: "ping" },
  ];
  blocks.forEach((block, index) => {
    const { input, text, signature, ...start } = block;
    const delta = (value) =>
      events.push({ type: "content_block_delta", index, delta: value });
    events.push({
      type: "content_block_start",
      index,
      content_block: {
        ...start,
        ...(block.type === "tool_use" ? { input: {} } : {}),
        ...(block.type === "text" ? { text: "" } : {}),
      },
    });
    if (input !== undefined) {
      const json = typeof input === "string" ? input : JSON.stringify(input);
      for (const part of json.match(/[\s\S]{1,9}/g) ?? [])
        delta({ type: "input_json_delta", partial_json: part });
    }
    if (text) delta({ type: "text_delta", text });
    if (signature) delta({ type: "signature_delta", signature });
    events.push({ type: "content_block_stop", index });
  });
  events.push(
    {
      type: "message_delta",
      delta: { stop_reason: stop },
      usage: { output_tokens: 50 },
    },
    { type: "message_stop" },
  );
  const body = events
    .map((e) => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n")
    .join("");
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
}
const thinking = { type: "thinking", thinking: "", signature: "signed" };
const call = (id, input, name = "desktop") =>
  stream([thinking, { type: "tool_use", id, name, input }], "tool_use");
const answer = (text) => stream([{ type: "text", text }], "end_turn");

function client(replies, overrides = {}) {
  const log = {
    bodies: [],
    acts: [],
    done: [],
    errors: [],
    opened: [],
    waits: [],
  };
  let frames = 0;
  const bot = new Claude(
    "sk-ant-synthetic",
    {
      model: defaults.claude,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => screen("f" + ++frames),
      act: async (steps) => {
        log.acts.push(structuredClone(steps));
      },
      openProgram: async (name) => {
        log.opened.push(name);
      },
      pause: async (ms) => {
        log.waits.push(ms);
      },
      done: (message) => log.done.push(message),
      error: (message) => log.errors.push(message),
      ...overrides,
    },
    async (url, options) => {
      if (url !== api) return overrides.local(url, options);
      assert.equal(options.redirect, "error");
      assert.equal(options.headers["x-api-key"], "sk-ant-synthetic");
      assert.equal(options.headers["anthropic-version"], "2026-10-21");
      log.bodies.push(JSON.parse(options.body));
      const next = replies.shift();
      assert(next, "Unexpected model request");
      return typeof next === "function" ? next(options) : next;
    },
  );
  return { bot, log };
}
const task = (overrides = {}) => ({
  routine: true,
  tasks: new TaskState(),
  usage: new Usage(),
  ...overrides,
});

test("pixels become the app's own coordinates and outliers stay invalid", () => {
  const size = { width: 1440, height: 900 };
  assert.deepEqual(normalize([{ action: "click", x: 720, y: 450 }], size), [
    { action: "click", x: 500, y: 500 },
  ]);
  assert.equal(
    normalize([{ action: "click", x: 1441, y: 0 }], size)[0].x,
    1000,
  );
  assert(normalize([{ action: "click", x: 1600, y: 0 }], size)[0].x > 1000);
  const [box] = normalize(
    [{ action: "box", x: 1440 - 100, y: 0, w: 101, h: 900 }],
    size,
  );
  assert(box.x + box.w <= 1000);
  assert.equal(normalize(null, size), null);
  assert.equal(
    hints([{ role: "button", name: "Save", x: 500, y: 500 }], size).endsWith(
      '[["button","Save",720,450]]',
    ),
    true,
  );
});

test("screenshot sizes come from real JPEG and PNG headers only", () => {
  const jpeg = readFileSync(join(__dirname, "fixtures", "blue.jpg"), "base64");
  const size = imageSize("data:image/jpeg;base64," + jpeg);
  assert(size.width > 0 && size.height > 0);
  assert.deepEqual(imageSize(screen()), { width: 1440, height: 900 });
  for (const bad of [
    "",
    null,
    "https://example.invalid/a.png",
    "data:image/jpeg;base64,AAAA",
  ])
    assert.equal(imageSize(bad), null);
});

test("Claude acts, sees the result and returns its own blocks unchanged", async () => {
  const usage = new Usage();
  const { bot, log } = client(
    [
      call("t1", {
        goal: "Speichern",
        steps: [{ action: "click", x: 720, y: 450 }],
      }),
      answer("Gespeichert"),
    ],
    task({ usage }),
  );
  await bot.ask("Speichere das");
  assert.deepEqual(log.acts, [[{ action: "click", x: 500, y: 500 }]]);
  assert.deepEqual(log.done, ["Gespeichert"]);
  assert.deepEqual(log.errors, []);
  const [first, second] = log.bodies;
  assert.equal(first.model, "claude-opus-5-5");
  assert.equal(first.output_config.effort, "low");
  assert.equal(first.tool_choice.disable_parallel_tool_use, true);
  for (const key of ["thinking", "temperature", "top_p"])
    assert(!(key in first));
  assert.match(first.system[0].text, /absolute pixels/);
  assert.doesNotMatch(JSON.stringify([first.system, first.tools]), /1000/);
  // Append-only history keeps the cache and the thinking signature valid.
  assert.deepEqual(second.messages.slice(0, 1), first.messages);
  assert.deepEqual(second.system, first.system);
  assert.deepEqual(second.tools, first.tools);
  assert.deepEqual(second.messages[1].content[0], thinking);
  const [result] = second.messages[2].content;
  assert.equal(result.tool_use_id, "t1");
  assert.equal(result.content[1].type, "image");
  assert.equal(result.content[2].text, "Screenshot size: 1440 x 900 pixels.");
  // 100 + 1000 + 200 input and 50 output for each of two requests.
  assert.deepEqual(usage.snapshot().main, {
    total: 2700,
    input: 2600,
    cached: 2000,
    output: 100,
  });
  assert.equal(bot.tasks.task.finished, true);
});

test("an unchanged screen is described instead of sent again", async () => {
  const { bot, log } = client(
    [call("t1", { steps: [{ action: "wait" }] }), answer("Ok")],
    task({ frame: async () => screen("same") }),
  );
  await bot.ask("warte");
  const [result] = log.bodies[1].messages[2].content;
  assert(!result.content.some((b) => b.type === "image"));
  assert.match(result.content[1].text, /unchanged/);
});

test("the next request carries only text, no old screenshots", async () => {
  const { bot, log } = client([answer("Eins"), answer("Zwei")], task());
  await bot.ask("erste Frage");
  await bot.ask("zweite Frage");
  const { messages } = log.bodies[1];
  assert.deepEqual(messages.slice(0, 2), [
    { role: "user", content: "erste Frage" },
    { role: "assistant", content: "Eins" },
  ]);
  assert.equal(JSON.stringify(messages).match(/"type":"image"/g).length, 1);
});

test("several apps open in one round, without helper threads", async () => {
  const { bot, log } = client(
    [
      call("t1", {
        steps: [
          { action: "open", text: "Chrome" },
          { action: "open", text: "Rechner" },
        ],
      }),
      answer("Beide offen"),
    ],
    task(),
  );
  await bot.ask("öffne beide");
  assert.deepEqual(log.opened, ["chrome", "calculator"]);
  assert.deepEqual(log.acts, []);
  assert.deepEqual(
    log.bodies[0].tools.map((t) => t.name),
    ["desktop", "parallel"],
  );
  assert.doesNotMatch(
    JSON.stringify(log.bodies[0].tools),
    /"research"|"analysis"/,
  );
});

test("an invalid call runs nothing and may be corrected, but not forever", async () => {
  const bad = (id) => call(id, { steps: [{ action: "click", x: 9999, y: 1 }] });
  const { bot, log } = client([bad("a"), bad("b"), bad("c")], task());
  await bot.ask("klick");
  assert.deepEqual(log.acts, []);
  assert.equal(log.bodies[1].messages[2].content[0].is_error, true);
  assert.deepEqual(log.done, ["Invalid position"]);
  assert.equal(bot.tasks.task.paused, true);
});

test("truncated, refused, broken and repeated calls never act", async () => {
  const steps = [{ action: "click", x: 1, y: 1 }];
  const tool = { type: "tool_use", id: "x", name: "desktop", input: { steps } };
  for (const [reply, message] of [
    [stream([tool], "max_tokens"), /cut off/],
    [stream([tool], "refusal"), /declined/],
    [stream([tool], "end_turn"), /unexpectedly/],
    [
      stream([{ ...tool, input: '{"steps":[{"act' }], "tool_use"),
      /invalid response/,
    ],
    [stream([tool, { ...tool, id: "y" }], "tool_use"), /Unsupported/],
    [
      new Response('data: {"type":"message_start","message":{}}\n\n', {
        headers: { "content-type": "text/event-stream" },
      }),
      /ended early/,
    ],
    [
      Response.json({ content: [tool], stop_reason: "tool_use" }),
      /invalid response/,
    ],
  ]) {
    const { bot, log } = client([reply], task());
    await bot.ask("klick");
    assert.deepEqual(log.acts, []);
    assert.match(log.done[0], message);
  }
  const { bot, log } = client(
    [call("x", { steps }), call("x", { steps })],
    task(),
  );
  await bot.ask("klick");
  assert.equal(log.acts.length, 1);
  assert.match(log.done[0], /Duplicate/);
});

test("Stop during an action pauses, Continue does not repeat it blindly", async () => {
  const running = Promise.withResolvers();
  let runs = 0;
  const input = {
    goal: "Formular senden",
    steps: [{ action: "click", x: 300, y: 300 }],
  };
  const { bot, log } = client(
    [call("a", input), call("b", input), answer("Schon erledigt")],
    task({
      act: async () => {
        runs++;
        await running.promise;
      },
    }),
  );
  const first = bot.ask("sende das Formular");
  while (!runs) await tick();
  bot.interrupt();
  running.resolve();
  await first;
  assert.deepEqual(log.done, []);
  assert.equal(bot.tasks.task.paused, true);
  await bot.ask("Weiter");
  assert.equal(runs, 1);
  const context = JSON.stringify(log.bodies[1].messages);
  assert.match(context, /sende das Formular/);
  assert.match(context, /Formular senden/);
  assert.match(
    JSON.stringify(log.bodies[2].messages.at(-1)),
    /interrupted earlier/,
  );
  assert.deepEqual(log.done, ["Schon erledigt"]);
});

test("Stop cancels the request and a late reply does nothing", async () => {
  const late = Promise.withResolvers();
  let signal;
  const { bot, log } = client(
    [
      (options) => {
        signal = options.signal;
        return late.promise;
      },
    ],
    task(),
  );
  const work = bot.ask("klick");
  while (!signal) await tick();
  bot.interrupt();
  assert.equal(signal.aborted, true);
  late.resolve(call("a", { steps: [{ action: "click", x: 1, y: 1 }] }));
  await work;
  assert.deepEqual([log.acts, log.done, log.errors], [[], [], []]);
});

test("the token budget pauses before the next action", async () => {
  const { bot, log } = client(
    [call("a", { steps: [{ action: "click", x: 1, y: 1 }] })],
    task({ usage: new Usage(undefined, 1000) }),
  );
  await bot.ask("klick");
  assert.deepEqual(log.acts, []);
  assert.match(log.done[0], /Token budget reached/);
  assert.equal(bot.tasks.task.paused, true);
});

test("short overloads are retried, other failures are explained without details", async () => {
  const status = (code, headers) =>
    new Response("private detail", { status: code, headers });
  const { bot, log } = client(
    [status(529), status(429, { "retry-after": "3" }), answer("Da")],
    task(),
  );
  await bot.ask("hallo");
  assert.deepEqual(log.waits, [1000, 3000]);
  assert.deepEqual(log.done, ["Da"]);
  for (const [reply, message] of [
    [status(401), "Check your Claude API key."],
    [status(429, { "retry-after": "600" }), /limit reached/],
    [status(418), "Claude returned 418. Try again."],
  ]) {
    const run = client([reply], task());
    await run.bot.ask("hallo");
    assert.match(run.log.done[0], new RegExp(message.source ?? message));
    assert.doesNotMatch(run.log.done[0], /private/);
  }
});

test("outside Routine there is no pause, no parallel tool and review stays in charge", async () => {
  const { bot, log } = client(
    [call("a", { steps: [{ action: "click", x: 1, y: 1 }] })],
    {
      act: async () => {
        throw Error("Action cancelled");
      },
    },
  );
  await bot.ask("klick");
  assert.deepEqual(
    log.bodies[0].tools.map((t) => t.name),
    ["desktop"],
  );
  assert.deepEqual(log.errors, ["Action cancelled"]);
  assert.equal(bot.closed, true);
});

test("voice stays on this computer and simple commands need no model", async () => {
  const local = async (url, options) => {
    assert.equal(url, endpoint("whisper") + "/inference");
    assert.equal(options.headers, undefined);
    return Response.json({ text: "Scroll down." });
  };
  const { bot, log } = client([], task({ local, language: "en" }));
  assert.equal(bot.rate, 16000);
  await bot.ask(null, "data:audio/wav;base64,YXVkaW8=");
  assert.deepEqual(log.acts, [[{ action: "scroll", dy: 600 }]]);
  assert.equal(log.bodies.length, 0);
});

test("the Claude key has its own slot and never selects Claude by itself", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  };
  const prefs = {
    provider: "claude",
    model: "claude-opus-5-5",
    key: "sk-ant-synthetic",
    preferences: "",
    tokenBudget: 100000,
  };
  const config = saveConfig({}, prefs, storage, {});
  assert.equal(readKey("claude", config, storage, {}), "sk-ant-synthetic");
  assert.equal(readKey("api", config, storage, {}), "");
  assert.equal(config.tokenBudget, 100000);
  assert.equal(availableKey({}, { ANTHROPIC_API_KEY: "set" }), undefined);
  const save = (change) => () =>
    saveConfig({}, { ...prefs, ...change }, storage, {});
  assert.throws(save({ key: "sk-other" }), /sk-ant-/);
  assert.throws(
    save({ provider: "api", model: "gpt-realtime" }),
    /Choose Claude/,
  );
  assert.throws(save({ model: "claude-haiku-4-5" }), /supported Claude model/);
  assert.throws(save({ key: "" }), /Enter your Claude API key/);
});

test("a question about the conversation sends no screenshot", async () => {
  let frames = 0;
  const { bot, log } = client(
    [answer("Blau."), answer("Du hast nach Blau gefragt.")],
    {
      frame: async () => screen("f" + ++frames),
    },
  );
  await bot.ask("which colour is it");
  assert.equal(frames, 1);
  await bot.ask("what did I say");
  assert.equal(frames, 1);
  assert.equal(JSON.stringify(log.bodies[1]).includes('"image"'), false);
  assert.equal(log.done.at(-1), "Du hast nach Blau gefragt.");
  bot.close();
});
