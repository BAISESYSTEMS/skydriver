const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { createInterface } = require("node:readline");
const { setImmediate: tick } = require("node:timers/promises");
const path = require("node:path");
const {
  ClaudeCode,
  claudePlan,
  command,
  environment,
} = require("../app/claude-code");
const { TaskState } = require("../app/task-state");
const { Usage } = require("../app/usage");
const { saveConfig, availableKey, defaults } = require("../app/providers");

function screen(name, width = 1440, height = 900) {
  const data = Buffer.alloc(30 + name.length);
  data.writeUInt32BE(0x89504e47, 0);
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  data.write(name, 30);
  return "data:image/png;base64," + data.toString("base64");
}
const plan = { subscriptionType: "Claude Pro", apiProvider: "firstParty" };

// Speaks the line protocol recorded from Claude Code 2.1.347. No process,
// network, sign-in or model is involved.
class FakeCli extends EventEmitter {
  constructor(args, { account = plan, tools, script }) {
    super();
    Object.assign(this, {
      args,
      script,
      sent: [],
      killed: false,
      replies: new Map(),
      seq: 0,
    });
    this.stdin = new PassThrough();
    this.stdout = new PassThrough();
    const option = (name) => args[args.indexOf(name) + 1];
    createInterface({ input: this.stdin }).on("line", async (line) => {
      const message = JSON.parse(line);
      this.sent.push(message);
      if (message.type === "control_request")
        this.out({
          type: "control_response",
          response: {
            subtype: "success",
            request_id: message.request_id,
            response: { account },
          },
        });
      if (message.type === "control_response")
        this.replies.get(message.response.request_id)?.(message.response);
      if (message.type === "user") {
        this.out({
          type: "system",
          subtype: "init",
          tools: tools ?? (option("--allowedTools") ?? "").split(","),
        });
        try {
          await this.script?.(this, message.message.content);
        } catch (error) {
          // End the request, otherwise a failed check would hang the test.
          this.problem = error;
          this.emit("exit", 1);
        }
      }
    });
  }
  out(message) {
    if (!this.killed) this.stdout.write(JSON.stringify(message) + "\n");
  }
  event(event) {
    this.out({ type: "stream_event", parent_tool_use_id: null, event });
  }
  kill() {
    this.killed = true;
    setImmediate(() => this.emit("exit", null));
  }
  mcp(method, params) {
    const request_id = "r" + ++this.seq;
    // Register first, an in-memory reply can arrive at once.
    const reply = new Promise((resolve) =>
      this.replies.set(request_id, resolve),
    );
    this.out({
      type: "control_request",
      request_id,
      request: {
        subtype: "mcp_message",
        server_name: "opensky",
        message: { jsonrpc: "2.0", id: this.seq, method, params },
      },
    });
    return reply.then((r) => r.response.mcp_response.result);
  }
  begin(id, ...calls) {
    this.event({
      type: "message_start",
      message: {
        id,
        usage: {
          input_tokens: 100,
          cache_read_input_tokens: 900,
          output_tokens: 1,
        },
      },
    });
    calls.forEach((call, index) =>
      this.event({
        type: "content_block_start",
        index,
        content_block: { type: "tool_use", id: call },
      }),
    );
  }
  stop(reason, output = 50) {
    this.event({
      type: "message_delta",
      delta: { stop_reason: reason },
      usage: { output_tokens: output },
    });
    this.event({ type: "message_stop" });
  }
  call(id, args, name = "desktop") {
    return this.mcp("tools/call", {
      name,
      arguments: args,
      _meta: { "claudecode/toolUseId": id },
    });
  }
  answer(text, id = "last") {
    this.begin(id);
    this.event({
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text },
    });
    this.stop("end_turn");
    this.out({
      type: "result",
      subtype: "success",
      is_error: false,
      result: text,
    });
  }
}

function client(script, { cli = {}, ...overrides } = {}) {
  const log = { clis: [], acts: [], done: [], errors: [], opened: [] };
  let frames = 0;
  const bot = new ClaudeCode(null, {
    model: defaults.claudecode,
    preferences: "Kurz antworten",
    routine: true,
    tasks: new TaskState(),
    usage: new Usage(),
    launch: (args) => {
      const child = new FakeCli(args, { script, ...cli });
      log.clis.push(child);
      return child;
    },
    arm() {},
    cancel() {},
    status() {},
    frame: async () => screen("f" + ++frames),
    act: async (steps) => void log.acts.push(structuredClone(steps)),
    openProgram: async (name) => void log.opened.push(name),
    pause: async () => {},
    done: (message) => log.done.push(message),
    error: (message) => log.errors.push(message),
    ...overrides,
  });
  return { bot, log };
}
const click = {
  goal: "Formular",
  steps: [{ action: "click", x: 720, y: 450 }],
};
const until = async (check) => {
  for (let i = 0; i < 500 && !check(); i++) await tick();
  assert(check());
};

test("Claude Code gets only the app's tools and runs one request per process", async () => {
  const results = [];
  let listed;
  const { bot, log } = client(async (cli, content) => {
    if (log.clis.length > 1) return cli.answer("Zweite");
    const hello = await cli.mcp("initialize", {
      protocolVersion: "2025-11-25",
    });
    assert.equal(hello.protocolVersion, "2025-11-25");
    listed = (await cli.mcp("tools/list")).tools;
    cli.begin("m1", "t1");
    cli.stop("tool_use");
    results.push(await cli.call("t1", click));
    cli.answer("Fertig");
  });
  await bot.ask("Trage das Formular ein");
  assert.ifError(log.clis[0].problem);
  assert.deepEqual(log.done, ["Fertig"]);
  assert.deepEqual(log.acts, [[{ action: "click", x: 500, y: 500 }]]);
  const [cli] = log.clis;
  const value = (name) => cli.args[cli.args.indexOf(name) + 1];
  assert.equal(value("--tools"), "");
  assert.equal(value("--setting-sources"), "");
  assert.equal(value("--model"), "claude-opus-5-5");
  assert.match(value("--system-prompt"), /Kurz antworten/);
  for (const flag of [
    "--strict-mcp-config",
    "--no-session-persistence",
    "--disable-slash-commands",
  ])
    assert(cli.args.includes(flag));
  assert.deepEqual(
    listed.map((t) => t.name),
    ["desktop", "parallel"],
  );
  assert(listed.every((t) => t.inputSchema.type === "object"));
  const [user] = cli.sent.filter((m) => m.type === "user");
  assert.equal(user.message.content[0].source.data, screen("f1").split(",")[1]);
  const image = results[0].content.find((c) => c.type === "image");
  assert.equal(image.data, screen("f2").split(",")[1]);
  assert.equal(image.mimeType, "image/png");
  assert.equal(cli.killed, true);
  // Two replies with 1000 input and 50 output tokens each.
  assert.equal(bot.usage.snapshot().main.total, 2100);
  assert.equal(bot.usage.snapshot().main.cached, 1800);

  await bot.ask("Und jetzt?");
  const next = log.clis[1].sent.find((m) => m.type === "user").message.content;
  assert.match(next[0].text, /User: Trage das Formular ein\nYou: Fertig/);
  assert.equal(next.filter((c) => c.type === "image").length, 1);
  assert.deepEqual(log.done, ["Fertig", "Zweite"]);
});

test("an action waits for the complete message and never follows a declined one", async () => {
  for (const [reason, expected] of [
    ["refusal", /declined/],
    ["max_tokens", /cut off/],
    ["end_turn", /stopped unexpectedly/],
  ]) {
    const { bot, log } = client(async (cli) => {
      cli.begin("m1", "t1");
      cli.call("t1", click);
      for (let i = 0; i < 20; i++) await tick();
      assert.deepEqual(log.acts, []);
      cli.stop(reason);
    });
    await bot.ask("Klicke");
    assert.deepEqual(log.acts, []);
    assert.match(log.done[0], expected);
    assert.equal(bot.tasks.task.paused, true);
    assert.equal(log.clis[0].killed, true);
  }
});

test("only the first tool call of a message runs, a repeated one pauses", async () => {
  let second;
  const { bot, log } = client(async (cli) => {
    cli.begin("m1", "t1", "t2");
    cli.stop("tool_use");
    await cli.call("t1", click);
    second = await cli.call("t2", click);
    cli.answer("Fertig");
  });
  await bot.ask("Klicke");
  assert.equal(log.acts.length, 1);
  assert.equal(second.isError, true);
  assert.match(second.content[0].text, /Nothing ran/);

  // The same message redelivered under a new message must not act again.
  const again = client(async (cli) => {
    cli.begin("m1", "t1");
    cli.stop("tool_use");
    await cli.call("t1", click);
    cli.begin("m2", "t1");
    cli.stop("tool_use");
    cli.call("t1", click);
  });
  await again.bot.ask("Klicke");
  assert.equal(again.log.acts.length, 1);
  assert.match(again.log.done[0], /Duplicate/);
});

test("Stop ends the process, and Continue does not repeat the interrupted click", async () => {
  let release;
  let repeated;
  const { bot, log } = client(
    async (cli, content) => {
      cli.begin("m1", "t" + log.clis.length);
      cli.stop("tool_use");
      const result = await cli.call("t" + log.clis.length, click);
      repeated = { result, content };
      cli.answer("Fertig");
    },
    {
      act: async (steps) => {
        log.acts.push(steps);
        if (log.acts.length === 1) await new Promise((r) => (release = r));
      },
    },
  );
  const first = bot.ask("Trage das Formular ein");
  await until(() => release);
  bot.interrupt();
  assert.equal(log.clis[0].killed, true);
  assert.equal(bot.tasks.task.paused, true);
  release();
  await first;
  assert.deepEqual(log.done, []);
  const replies = log.clis[0].sent.filter(
    (m) => m.type === "control_response" && /Executed/.test(JSON.stringify(m)),
  );
  assert.equal(replies.length, 0);

  await bot.ask("Weiter");
  assert.equal(log.acts.length, 1);
  assert.equal(repeated.result.isError, true);
  assert.match(repeated.result.content[0].text, /interrupted earlier/);
  assert.match(JSON.stringify(repeated.content), /Trage das Formular ein/);
  assert.deepEqual(log.done, ["Fertig"]);
});

test("without a Claude plan no screen leaves the app", async () => {
  for (const account of [
    { tokenSource: "none", apiProvider: "firstParty" },
    {
      tokenSource: "none",
      apiKeySource: "ANTHROPIC_API_KEY",
      apiProvider: "firstParty",
    },
    { ...plan, apiKeySource: "/login managed key" },
    { ...plan, apiProvider: "bedrock" },
    undefined,
  ]) {
    const { bot, log } = client(null, { cli: { account: account ?? null } });
    await bot.ask("Klicke");
    assert.match(log.done[0], /claude auth login/);
    assert.equal(
      log.clis[0].sent.some((m) => m.type === "user"),
      false,
    );
    assert.equal(log.clis[0].killed, true);
  }
  const launch = (account) => (args) => new FakeCli(args, { account });
  assert.equal(await claudePlan(launch(plan)), "Claude Pro");
  await assert.rejects(claudePlan(launch({})), /not signed in/);
  await assert.rejects(
    claudePlan(() => {
      throw Error("Install Claude Code");
    }),
    /Install Claude Code/,
  );
});

test("unexpected tools, plan limits, crashes and silence pause the task", async () => {
  const cases = [
    [(cli) => cli.begin("m1"), { tools: ["Bash"] }, /unexpected tools/],
    [
      (cli) =>
        cli.out({
          type: "result",
          subtype: "success",
          is_error: true,
          result: "You've hit your session limit",
        }),
      {},
      /session limit/,
    ],
    [
      (cli) => {
        cli.out({
          type: "assistant",
          error: "authentication_failed",
          message: {},
        });
        cli.out({
          type: "result",
          subtype: "success",
          is_error: true,
          result: "x",
        });
      },
      {},
      /claude auth login/,
    ],
    [(cli) => cli.emit("exit", 1), {}, /claude update/],
    [(cli) => cli.emit("error", Error("EACCES")), {}, /Could not launch/],
  ];
  for (const [script, cli, expected] of cases) {
    const { bot, log } = client(script, { cli });
    await bot.ask("Klicke");
    assert.match(log.done[0], expected);
    assert.deepEqual(log.acts, []);
    assert.equal(bot.tasks.task.paused, true);
    assert.deepEqual(log.errors, []);
  }
  await assert.rejects(
    (async () => {
      const { Session } = require("../app/claude-code");
      const session = new Session({
        model: "m",
        system: "s",
        silence: 20,
        launch: (args) => {
          const child = new FakeCli(args, {});
          child.stdin = new PassThrough();
          return child;
        },
      });
      await session.ready;
    })(),
    /in time/,
  );
});

test("the token budget pauses before the next action", async () => {
  const usage = new Usage(() => {}, 100000);
  const { bot, log } = client(
    async (cli) => {
      cli.begin("m1", "t1");
      cli.stop("tool_use", 120000);
      cli.call("t1", click);
    },
    { usage },
  );
  await bot.ask("Klicke");
  assert.deepEqual(log.acts, []);
  assert.match(log.done[0], /Token budget reached/);
  assert.equal(log.clis[0].killed, true);
});

test("several app starts share one round", async () => {
  let result;
  const { bot, log } = client(async (cli) => {
    cli.begin("m1", "t1");
    cli.stop("tool_use");
    result = await cli.call("t1", {
      steps: [
        { action: "open", text: "Chrome" },
        { action: "open", text: "Rechner" },
      ],
    });
    cli.answer("Offen");
  });
  await bot.ask("Öffne Chrome und den Rechner");
  assert.deepEqual(log.opened.sort(), ["calculator", "chrome"]);
  assert(result.content.some((c) => c.type === "image"));
  assert.deepEqual(log.done, ["Offen"]);
});

test("keys and foreign Claude settings never reach the CLI", () => {
  const env = environment({
    PATH: "p",
    ANTHROPIC_API_KEY: "a",
    ANTHROPIC_AUTH_TOKEN: "b",
    ANTHROPIC_BASE_URL: "c",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CODE_OAUTH_TOKEN: "d",
    CLAUDECODE: "1",
    OPENAI_API_KEY: "e",
    OPENSKY_CUSTOM_API_KEY: "f",
    CLAUDE_CONFIG_DIR: "dir",
  });
  assert.equal(env.PATH, "p");
  assert.equal(env.CLAUDE_CONFIG_DIR, "dir");
  for (const key of Object.keys(env))
    assert.doesNotMatch(key, /^ANTHROPIC|_API_KEY$|BEDROCK|OAUTH|^CLAUDECODE$/);

  const own = path.join(
    "x",
    process.platform === "win32" ? "claude.exe" : "claude",
  );
  assert.equal(
    command({ PATH: "x" }, (file) => file === own),
    own,
  );
  assert.throws(
    () => command({ PATH: "x" }, () => false),
    /Install Claude Code/,
  );
});

test("the Claude plan needs no key and is never chosen by itself", () => {
  const prefs = {
    provider: "claudecode",
    model: "claude-sonnet-5-5",
    preferences: "",
  };
  const saved = saveConfig({ claudeSecret: "kept" }, prefs, {}, {});
  assert.equal(saved.provider, "claudecode");
  assert.equal(saved.models.claudecode, "claude-sonnet-5-5");
  assert.equal(saved.claudeSecret, "kept");
  assert.throws(
    () => saveConfig({}, { ...prefs, model: "claude-opus-4-1" }, {}, {}),
    /supported Claude model/,
  );
  assert.equal(availableKey({}, {}), undefined);
});
