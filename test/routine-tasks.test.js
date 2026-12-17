const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: tick } = require("node:timers/promises");
const { Subscription } = require("../app/codex");
const { TaskState } = require("../app/task-state");
const { Usage, codexUsage, tokenBudget } = require("../app/usage");
const { runJobs, parallelTool } = require("../app/parallel");
const { runWindow } = require("../app/window-actions");
const { settledFrame } = require("../app/agent-turn");
const { Guard } = require("../app/controls/guard");
const measured = require("./fixtures/token-usage.json");

const image = (name) =>
  "data:image/png;base64," +
  Buffer.from(name.padEnd(6, ".")).toString("base64");
const click = [{ action: "click", x: 200, y: 300 }];

// No process, window, microphone or network is used anywhere in this file.
function routine(overrides = {}) {
  const calls = { turns: [], replies: [], acts: [], done: [], opened: [] };
  let turns = 0;
  class Transport {
    account() {
      return true;
    }
    async request(method, params) {
      if (method === "model/list")
        return {
          data: [{ model: "mock", inputModalities: ["audio", "image"] }],
        };
      if (method === "thread/start") return { thread: { id: "main" } };
      if (method === "turn/start") {
        calls.turns.push(params.input);
        return { turn: { id: "turn" + ++turns } };
      }
    }
    send(message) {
      calls.replies.push(message);
    }
    close() {
      this.closed = true;
    }
  }
  const tasks = overrides.tasks ?? new TaskState();
  const usage = overrides.usage ?? new Usage();
  let frames = 0;
  const bot = new Subscription(
    null,
    {
      routine: true,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      pause: async () => {},
      frame: async () => image("f" + ++frames),
      act: async (steps) => {
        calls.acts.push(structuredClone(steps));
      },
      openProgram: async (name) => {
        calls.opened.push(name);
      },
      done: (message) => calls.done.push(message),
      error: (message) => calls.done.push("error: " + message),
      ...overrides,
      tasks,
      usage,
    },
    Transport,
  );
  const send = (id, args, extra = {}) =>
    bot.server.onEvent({
      id,
      method: "item/tool/call",
      params: {
        threadId: "main",
        turnId: "turn" + turns,
        tool: "desktop",
        arguments: args,
        ...extra,
      },
    });
  const finish = () =>
    bot.receive({
      method: "turn/completed",
      params: {
        threadId: "main",
        turn: { id: "turn" + turns, status: "completed" },
      },
    });
  const report = (total, thread = "main") =>
    bot.server.onEvent({
      method: "thread/tokenUsage/updated",
      params: {
        threadId: thread,
        turnId: "turn" + turns,
        tokenUsage: { total: { totalTokens: total, inputTokens: total } },
      },
    });
  return { bot, calls, tasks, usage, send, finish, report };
}
const settle = async () => {
  for (let i = 0; i < 12; i++) await tick();
};

test("token totals match the recorded measurement and ignore repeats", () => {
  const expected = {
    voice: [41395, 27313, 0],
    apps: [242591, 203856, 0],
    analyses: [27422, 24592, 22298],
  };
  const usage = new Usage(undefined, 0);
  for (const [name, [main, cached, helpers]] of Object.entries(expected)) {
    usage.begin();
    for (const { role, thread, total } of measured[name]) {
      usage.update(role, thread, codexUsage(total));
      usage.update(role, thread, codexUsage(total));
    }
    const totals = usage.snapshot();
    assert.equal(totals.main.total, main);
    assert.equal(totals.helpers.total, helpers);
    assert.equal(totals.main.cached + totals.helpers.cached, cached);
    assert.equal(totals.main.input + totals.main.output, main);
  }
  usage.update("main", "broken", codexUsage(undefined));
  usage.update("main", undefined, codexUsage({ totalTokens: 5 }));
  assert.equal(usage.snapshot().main.total, 27422);
});

test("a second task in the same thread starts at zero", async () => {
  const { bot, usage, report, finish } = routine();
  await bot.ask("first");
  report(30000);
  await finish();
  // Codex can send the last total after the turn has ended.
  report(31000);
  assert.equal(usage.snapshot().main.total, 31000);
  await bot.ask("second");
  assert.equal(usage.snapshot().main.total, 0);
  report(45000);
  assert.equal(usage.snapshot().main.total, 14000);
  report(99999, "unknown-thread");
  assert.equal(usage.snapshot().main.total, 14000);
  bot.close();
});

test("only offered budgets are accepted", () => {
  assert.equal(tokenBudget(100000), 100000);
  assert.equal(tokenBudget(0), 0);
  for (const value of [undefined, null, -1, "100000", 5, NaN])
    assert.equal(tokenBudget(value), 200000);
});

test("the budget pauses before the next action and Continue grants one more", async () => {
  const usage = new Usage(undefined, 100000);
  const { bot, calls, tasks, send, report } = routine({ usage });
  await bot.ask("long task");
  report(99000);
  send(1, { steps: click });
  await settle();
  assert.equal(calls.acts.length, 1);
  report(120000);
  send(2, { steps: [{ action: "press", text: "enter" }] });
  await settle();
  assert.equal(calls.acts.length, 1);
  assert.match(calls.done.at(-1), /Token budget reached/);
  assert.equal(tasks.task.paused, true);
  await bot.ask("Weiter");
  assert.equal(usage.over, false);
  assert.equal(usage.snapshot().main.total, 120000);
  send(3, { steps: [{ action: "press", text: "enter" }] });
  await settle();
  assert.equal(calls.acts.length, 2);
  bot.close();
});

test("automatic retries stop once half the budget is used", async () => {
  const usage = new Usage(undefined, 100000);
  const changed = Object.assign(Error("The target changed"), {
    code: "OPENSKY_TARGET_CHANGED",
    stepIndex: 0,
  });
  const { bot, calls, send, report } = routine({
    usage,
    act: async () => {
      throw changed;
    },
  });
  await bot.ask("click it");
  send(1, { steps: click });
  await settle();
  assert.equal(calls.replies.at(-1).result.success, false);
  report(50000);
  send(2, { steps: click });
  await settle();
  assert.equal(calls.done.at(-1), "The target changed");
  bot.close();
});

test("a redelivered call never runs twice, even with a new request ID", async () => {
  const { bot, calls, tasks, send } = routine();
  await bot.ask("click once");
  send(1, { steps: click }, { callId: "a" });
  await settle();
  send(2, { steps: click }, { callId: "a" });
  await settle();
  assert.equal(calls.acts.length, 1);
  assert.match(calls.done.at(-1), /Duplicate/);
  assert.equal(tasks.task.paused, true);
  bot.close();
});

test("an interrupted batch is refused once after Continue, then allowed", async () => {
  const running = Promise.withResolvers();
  let runs = 0;
  const { bot, calls, tasks, send } = routine({
    act: async () => {
      if (++runs === 1) await running.promise;
    },
  });
  await bot.ask("send the form");
  send(1, { goal: "Formular", steps: click });
  await settle();
  bot.interrupt();
  running.resolve();
  await settle();
  assert.equal(calls.replies.length, 0);
  assert.equal(tasks.task.paused, true);

  await bot.ask("Weiter");
  assert.match(calls.turns.at(-1)[1].text, /"goal":"Formular"/);
  // A slightly different position is still the same button.
  send(2, { steps: [{ action: "click", x: 203, y: 298 }] });
  await settle();
  assert.equal(runs, 1);
  assert.match(calls.replies.at(-1).result.contentItems[0].text, /interrupted/);
  send(3, { steps: click });
  await settle();
  assert.equal(runs, 2);
  bot.close();
});

test("a completed batch may be repeated and typed text is not stored", async () => {
  const { bot, calls, tasks, send } = routine();
  await bot.ask("type twice");
  const steps = [{ action: "type", text: "geheimer Text" }];
  send(1, { steps });
  await settle();
  bot.interrupt();
  assert.doesNotMatch(JSON.stringify(tasks.task), /geheim/);
  await bot.ask("weiter bitte");
  send(2, { steps });
  await settle();
  assert.equal(calls.acts.length, 2);
  bot.close();
});

test("a failed action pauses the task and Continue asks for a fresh screen", async () => {
  let fail = true;
  const { bot, calls, tasks, send, finish } = routine({
    act: async () => {
      if (fail) throw Error("Paused · That action had no visible effect.");
    },
  });
  await bot.ask("press it");
  send(1, { steps: [{ action: "press", text: "enter" }] });
  await settle();
  assert.match(calls.done.at(-1), /no visible effect/);
  assert.equal(bot.closed, undefined);
  assert.equal(tasks.task.paused, true);
  fail = false;
  await bot.ask("Weiter");
  assert.notEqual(calls.turns[1][0].url, calls.turns[0][0].url);
  await finish();
  assert.equal(tasks.task.finished, true);
  assert.equal(tasks.pause(), false);
  bot.close();
});

test("a lost connection keeps a spoken request without a goal", async () => {
  const tasks = new TaskState();
  const first = routine({ tasks });
  await first.bot.ask(null, "data:audio/wav;base64,AAAA");
  first.bot.server.close();
  first.bot.server.onError("Codex stopped.");
  assert.equal(first.bot.closed, true);
  tasks.pause();

  const second = routine({ tasks });
  await second.bot.ask("Weiter");
  const audio = second.calls.turns[0].filter((item) => item.type === "audio");
  assert.deepEqual(audio, [
    { type: "audio", url: "data:audio/wav;base64,AAAA" },
  ]);
  await second.finish();
  assert.equal(tasks.task.audio, null);

  // The same thread heard the request already. Do not pay for it again.
  const third = routine();
  await third.bot.ask(null, "data:audio/wav;base64,BBBB");
  third.bot.interrupt();
  await third.bot.ask("Weiter");
  assert(!third.calls.turns[1].some((item) => item.type === "audio"));
  second.bot.close();
  third.bot.close();
});

test("several apps open in one round and wait locally until they are drawn", async () => {
  const frames = ["desktop", "desktop", "desktop", "both", "both"].map(image);
  let reads = 0;
  const { bot, calls, send } = routine({
    frame: async () => frames[Math.min(reads++, frames.length - 1)],
  });
  await bot.ask("open both");
  send(1, {
    steps: [
      { action: "open", text: "Chrome" },
      { action: "open", text: "Taschenrechner" },
    ],
  });
  await settle();
  assert.deepEqual(calls.opened, ["chrome", "calculator"]);
  const { result } = calls.replies.at(-1);
  assert.equal(result.success, true);
  assert.equal(result.contentItems.at(-1).imageUrl, image("both"));
  assert.equal(reads, 5);
  bot.close();
});

test("an unchanged screen after a launch is not sent again", async () => {
  const { bot, calls, send } = routine({ frame: async () => image("same") });
  await bot.ask("open it");
  send(1, { jobs: [{ kind: "launch", app: "chrome" }] }, { tool: "parallel" });
  await settle();
  const { contentItems } = calls.replies.at(-1).result;
  assert(!contentItems.some((item) => item.type === "inputImage"));
  assert.match(contentItems[0].text, /unchanged/);
  bot.close();
});

test("interrupted launches are not repeated blindly", async () => {
  const opening = Promise.withResolvers();
  let opened = 0;
  const { bot, calls, send } = routine({
    openProgram: async () => {
      opened++;
      await opening.promise;
    },
  });
  const jobs = [
    { kind: "launch", app: "chrome" },
    { kind: "launch", app: "calculator" },
  ];
  await bot.ask("open both");
  send(1, { jobs }, { tool: "parallel" });
  await settle();
  assert.equal(opened, 2);
  bot.interrupt();
  opening.resolve();
  await settle();
  await bot.ask("Weiter");
  send(2, { jobs }, { tool: "parallel" });
  await settle();
  assert.equal(opened, 2);
  assert.match(calls.replies.at(-1).result.contentItems[0].text, /interrupted/);
  bot.close();
});

test("waiting for a window stops on interruption and has a limit", async () => {
  let reads = 0;
  const read = async () => {
    reads++;
    return image("same");
  };
  const before = await settledFrame(
    read,
    undefined,
    new AbortController().signal,
    async () => {},
  );
  assert.equal(before, image("same"));
  reads = 0;
  const { frameHash } = require("../app/agent-turn");
  await settledFrame(
    read,
    frameHash(image("same")),
    new AbortController().signal,
    async () => {},
  );
  assert.equal(reads, 7);
  const controller = new AbortController();
  reads = 0;
  await settledFrame(
    read,
    frameHash(image("same")),
    controller.signal,
    async () => controller.abort(),
  );
  assert.equal(reads, 1);
});

const long = "Vergleiche die beiden Texte. ".repeat(12);
test("small tasks stay in the main thread and helpers have a limit", async () => {
  const started = [];
  const run = (jobs, context = {}) =>
    runJobs(jobs, {
      signal: new AbortController().signal,
      targets: new Map(),
      worker: async (job) => {
        started.push(job.kind);
        return "ok";
      },
      ...context,
    });
  const small = await run([
    { kind: "analysis", text: "781 mal 27" },
    { kind: "analysis", text: "654 mal 49" },
  ]);
  assert.deepEqual(started, []);
  assert(small.every((r) => !r.ok && /Answer this yourself/.test(r.error)));
  const mixed = await run(
    [
      { kind: "analysis", text: long },
      { kind: "research", text: "Wetter" },
    ],
    { helpers: 1 },
  );
  assert.deepEqual(started, ["analysis"]);
  assert.match(mixed[1].error, /not researched/);
  await assert.rejects(
    run(Array(3).fill({ kind: "analysis", text: long })),
    /at most two/,
  );
  assert.doesNotMatch(JSON.stringify(parallelTool(false, false)), /analysis/);
});

test("one turn never starts more than two helpers in total", async () => {
  let workers = 0;
  const { bot, calls, send } = routine({
    analysisWorker: async () => {
      workers++;
      return "ok";
    },
  });
  await bot.ask("compare");
  const jobs = [{ kind: "analysis", text: long }];
  for (const id of [1, 2, 3]) {
    send(id, { jobs }, { tool: "parallel" });
    await settle();
  }
  assert.equal(workers, 2);
  assert.match(calls.replies.at(-1).result.contentItems[0].text, /No helper/);
  bot.close();
});

const control = (id, name, kind = "invoke") => ({ id, name, kind });
function fakeWindows(rows) {
  const requests = [];
  const targets = new Map();
  const { signal } = new AbortController();
  const ask = (job) =>
    runWindow(job, targets, signal, async (data) => {
      requests.push(data);
      return data.kind === "inspect" ? rows() : { sent: true };
    });
  return { ask, targets, requests };
}

test("inspection shares only requested labels and no needless titles", async () => {
  let rows = [
    {
      window: "w1",
      title: "Kontoauszug Dezember",
      controls: [
        control("a", "Speichern"),
        control("b", "Abbrechen"),
        control("c", "Privates Lesezeichen"),
        control("d", "Passwort anzeigen"),
        control("e", "Überschrift", "fill"),
      ],
    },
  ];
  const { ask } = fakeWindows(() => rows);
  const found = await ask({
    kind: "inspect",
    app: "chrome",
    text: "speichern uberschrift passwort",
  });
  assert.deepEqual(
    found[0].controls.map((c) => c.label),
    ["Speichern", "Überschrift"],
  );
  assert.doesNotMatch(JSON.stringify(found), /Konto|Privat|Passwort/);

  const none = await ask({ kind: "inspect", app: "chrome", text: "drucken" });
  assert.doesNotMatch(JSON.stringify(none), /Speichern|Konto/);

  rows = [1, 2, 3, 13].map((n) => ({
    window: "x" + n,
    title: "Fenster " + n,
    controls: Array.from({ length: 30 }, (_, i) =>
      control(n + "-" + i, "Knopf " + i),
    ),
  }));
  const sample = await ask({ kind: "inspect", app: "edge" });
  assert.equal(sample.length, 1);
  assert.equal(sample[0].controls.length, 8);
  const one = await ask({
    kind: "inspect",
    app: "edge",
    text: "knopf",
    window: "Fenster 3",
  });
  assert.deepEqual(
    one.map((w) => w.title),
    ["Fenster 3"],
  );
  assert.equal(one[0].controls.length, 12);
  const digit = await ask({
    kind: "inspect",
    app: "edge",
    text: "7",
    window: "Fenster 3",
  });
  assert.deepEqual(
    digit[0].controls.map((c) => c.label),
    ["Knopf 7"],
  );
});

test("an unchanged inspection renews tokens without listing them again", async () => {
  let rows = [
    {
      window: "w",
      title: "T",
      controls: [control("a", "Speichern"), control("b", "Suche", "fill")],
    },
  ];
  const { ask, targets } = fakeWindows(() => rows);
  const job = { kind: "inspect", app: "notepad", text: "speichern suche" };
  const [first] = await ask(job);
  const [save, search] = first.controls.map((c) => c.target);
  targets.get(save).expires = Date.now() + 5;
  const again = await ask(job);
  assert.equal(again.unchanged, true);
  assert(targets.get(save).expires > Date.now() + 40000);

  // A changed caption is a different control. Its old token must die.
  rows = [
    {
      window: "w",
      title: "T",
      controls: [
        control("a2", "Speichern unter"),
        control("b", "Suche", "fill"),
      ],
    },
  ];
  const [next] = await ask(job);
  assert.equal(targets.has(save), false);
  assert.equal(next.controls[1].target, search);
  assert.notEqual(next.controls[0].target, save);

  targets.get(search).expires = Date.now() - 1;
  const [renewed] = await ask(job);
  assert.notEqual(renewed.controls[1].target, search);
});

test("opening an app samples the screen locally before reporting no change", async () => {
  const frames = ["a", "a", "a", "a", "b"];
  const make = (action, isRoutine) => {
    let reads = 0;
    const guard = new Guard({
      routine: isRoutine,
      access: { close() {}, run: async () => null },
      bounds: () => null,
      read: async () => frames[Math.min(reads++, frames.length - 1)],
      delay: async () => {},
    });
    guard.observation = { frame: "a", map: null };
    return guard
      .after({ action, text: "chrome" }, false)
      .then(() => [guard.unverified, reads]);
  };
  assert.deepEqual(await make("open", true), [false, 5]);
  assert.deepEqual(await make("open", false), [true, 2]);
  assert.deepEqual(await make("press", true), [true, 2]);
});
