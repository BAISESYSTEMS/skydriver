// Run the installed, unmodified Claude Code CLI with the user's own sign-in.
// The CLI keeps the credentials. This file never reads them. It supplies two
// tools, the screen and the request, and every action still passes through the
// same checks as the API adapter.
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { homedir, tmpdir } = require("node:os");
const { join, delimiter } = require("node:path");
const { existsSync } = require("node:fs");
const { Claude } = require("./claude");
const { claudeUsage } = require("./usage");

const server = "opensky";
const prefix = "mcp__" + server + "__";
const maxRounds = 20;
const missing =
  "Install Claude Code, sign in with your Claude plan, then refresh Settings.";
const signedOut =
  "Claude Code is not signed in with a Claude plan. Run “claude auth login” in a terminal, then try again.";

function command(env = process.env, exists = existsSync) {
  const win = process.platform === "win32";
  const home = homedir();
  const name = win ? "claude.exe" : "claude";
  const folders = [
    join(home, ".local", "bin"),
    ...(win
      ? [
          join(env.LOCALAPPDATA || home, "Microsoft", "WinGet", "Links"),
          join(
            env.APPDATA || home,
            "npm/node_modules/@anthropic-ai/claude-code/bin",
          ),
        ]
      : ["/opt/homebrew/bin", "/usr/local/bin"]),
    ...(env.PATH || env.Path || "").split(delimiter),
  ];
  for (const dir of folders.filter(Boolean)) {
    const file = join(dir, name);
    if (exists(file)) return file;
  }
  throw Error(missing);
}

// An API key or another provider in the environment would replace the plan
// and bill someone's account, so none of them reach the CLI.
function environment(source = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(source))
    if (
      /^(?:CLAUDE_CONFIG_DIR|CLAUDE_CODE_GIT_BASH_PATH)$/i.test(key) ||
      !/^(?:ANTHROPIC_|CLAUDE)|_API_KEY$/i.test(key)
    )
      env[key] = value;
  return {
    ...env,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1",
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: "16000",
    CLAUDE_CODE_MAX_RETRIES: "2",
    ENABLE_TOOL_SEARCH: "false",
  };
}

// No built-in tools, user settings, hooks, plugins, memory or saved sessions.
function options(model, system, tools) {
  return [
    "-p",
    ...["--input-format", "stream-json"],
    ...["--output-format", "stream-json"],
    "--verbose",
    "--include-partial-messages",
    ...["--tools", ""],
    ...["--setting-sources", ""],
    "--strict-mcp-config",
    ...[
      "--mcp-config",
      JSON.stringify({
        mcpServers: { [server]: { type: "sdk", name: server } },
      }),
    ],
    ...(tools.length
      ? ["--allowedTools", tools.map(({ name }) => prefix + name).join(",")]
      : []),
    ...["--permission-mode", "dontAsk"],
    "--disable-slash-commands",
    "--no-session-persistence",
    "--no-chrome",
    ...["--model", model],
    ...["--effort", "low"],
    ...["--system-prompt", system],
  ];
}

// One process handles one request. Ending it is a reliable Stop, and old
// screenshots never reach the next request.
class Session {
  constructor({ model, system, tools = [], launch = start, silence = 120000 }) {
    Object.assign(this, { tools, silence });
    this.owners = new Map();
    this.running = 0;
    this.ready = new Promise((resolve, reject) => {
      this.opened = resolve;
      this.refused = reject;
    });
    this.result = new Promise((resolve, reject) => {
      this.finished = resolve;
      this.failed = reject;
    });
    // Either can fail before anyone waits for it.
    this.ready.catch(() => {});
    this.result.catch(() => {});
    try {
      this.child = launch(options(model, system, tools));
    } catch (error) {
      this.close(error);
      return;
    }
    this.child.once("error", () =>
      this.close(
        Error("Could not launch Claude Code. Check the installation."),
      ),
    );
    this.child.once("exit", () =>
      this.close(
        Error("Claude Code stopped. Run “claude update” and try again."),
      ),
    );
    this.child.stdin.on("error", () => {});
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      if (this.closed) return;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      this.watch();
      try {
        this.receive(message);
      } catch (error) {
        this.close(error);
      }
    });
    this.watch();
    this.write({
      type: "control_request",
      request_id: "start",
      request: { subtype: "initialize" },
    });
  }
  write(message) {
    if (!this.closed) this.child.stdin.write(JSON.stringify(message) + "\n");
  }
  // Only silence from Claude counts, not the time an action takes.
  watch() {
    clearTimeout(this.timer);
    if (this.closed || this.running || this.idle) return;
    this.timer = setTimeout(
      () => this.close(Error("Claude did not answer in time.")),
      this.silence,
    );
  }
  close(error = Error("Cancelled")) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.refused(error);
    this.failed(error);
    for (const message of new Set(this.owners.values())) message.end();
    this.child?.kill();
  }
  ask(content, handlers) {
    Object.assign(this, handlers);
    this.idle = false;
    this.watch();
    this.write({
      type: "user",
      message: { role: "user", content },
      parent_tool_use_id: null,
    });
    return this.result;
  }

  receive(message) {
    if (message?.type === "control_response") {
      if (message.response?.request_id !== "start") return;
      const account = message.response.response?.account;
      if (
        !account?.subscriptionType ||
        account.apiKeySource ||
        (account.apiProvider && account.apiProvider !== "firstParty")
      )
        throw Error(signedOut);
      this.idle = true;
      this.watch();
      this.opened(String(account.subscriptionType));
    } else if (message?.type === "control_request") this.control(message);
    else if (message?.type === "stream_event") {
      if (!message.parent_tool_use_id) this.stream(message.event);
    } else if (message?.type === "system" && message.subtype === "init") {
      // An older CLI could ignore an option. Never continue with other tools.
      const expected = this.tools.map(({ name }) => prefix + name);
      if (
        !Array.isArray(message.tools) ||
        message.tools.length !== expected.length ||
        !message.tools.every((name) => expected.includes(name))
      )
        throw Error(
          "Claude Code started with unexpected tools. Nothing was run.",
        );
    } else if (message?.type === "assistant" && message.error)
      this.problem = message.error;
    else if (message?.type === "result") {
      if (message.is_error || message.subtype !== "success") {
        if (this.problem === "authentication_failed") throw Error(signedOut);
        const detail =
          typeof message.result === "string" && message.result.trim();
        throw Error(
          detail
            ? "Claude Code: " + detail.slice(0, 240)
            : "Claude Code could not finish this request.",
        );
      }
      if (this.running)
        throw Error("Claude ended the request during an action.");
      this.finished(String(message.result ?? "").trim());
    }
  }

  stream(event) {
    if (event?.type === "message_start") {
      let end;
      const stopped = new Promise((resolve) => (end = resolve));
      this.message = {
        id: event.message?.id,
        stopped,
        end,
        calls: 0,
        usage: {},
        text: "",
      };
      this.onRound?.();
      this.count(event.message?.usage);
    }
    const current = this.message;
    if (!current) return;
    if (
      event.type === "content_block_start" &&
      event.content_block?.type === "tool_use"
    )
      this.owners.set(event.content_block.id, current);
    if (
      event.type === "content_block_delta" &&
      event.delta?.type === "text_delta"
    )
      this.onText?.((current.text += event.delta.text));
    if (event.type === "message_delta") {
      current.stopReason = event.delta?.stop_reason ?? current.stopReason;
      this.count(event.usage);
    }
    if (event.type === "message_stop") {
      // Claude Code would go on by itself or switch the model. Pause instead.
      if (current.stopReason === "refusal")
        throw Error("Claude declined this request. Nothing else was run.");
      if (current.stopReason === "max_tokens")
        throw Error("Claude’s answer was cut off. Nothing from it was run.");
      current.complete = true;
      current.end();
    }
  }
  count(usage) {
    if (!usage) return;
    const { message } = this;
    for (const [key, value] of Object.entries(usage))
      if (Number.isFinite(value)) message.usage[key] = value;
    if (message.id) this.onUsage?.(message.id, claudeUsage(message.usage));
  }

  control({ request_id, request }) {
    const reply = (response) =>
      this.write({ type: "control_response", response });
    if (request?.subtype !== "mcp_message" || request.server_name !== server) {
      reply({ subtype: "error", request_id, error: "Unsupported request" });
      return;
    }
    const { id, method, params } = request.message ?? {};
    const send = (body) =>
      reply({
        subtype: "success",
        request_id,
        response: { mcp_response: { jsonrpc: "2.0", id: id ?? 0, ...body } },
      });
    if (method === "initialize")
      send({
        result: {
          protocolVersion: params?.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: {
            name: server,
            version: require("../package.json").version,
          },
        },
      });
    else if (method === "tools/list")
      send({
        result: {
          tools: this.tools.map(({ name, description, input_schema }) => ({
            name,
            description,
            inputSchema: input_schema,
          })),
        },
      });
    else if (method === "tools/call")
      this.call(params).then(
        (result) => result && send({ result }),
        (error) => this.close(error),
      );
    else if (id == null || method === "ping") send({ result: {} });
    else send({ error: { code: -32601, message: "Method not found" } });
  }

  async call(params) {
    const id = params?._meta?.["claudecode/toolUseId"];
    const message = this.owners.get(id);
    if (!message || !this.onCall) throw Error("Unsupported tool request.");
    // The CLI starts a tool before the message is complete. Wait, because a
    // cut off or declined message must not cause any action.
    await message.stopped;
    if (this.closed) return null;
    if (!message.complete || message.stopReason !== "tool_use")
      throw Error("Claude stopped unexpectedly. Paused.");
    if (++message.calls > 1)
      return tool({
        is_error: true,
        content: [
          {
            type: "text",
            text: "Nothing ran. Send one tool call, then check its result before the next one.",
          },
        ],
      });
    this.running++;
    this.watch();
    try {
      const result = await this.onCall({
        id,
        name: params.name,
        input: params.arguments,
      });
      return result && tool(result);
    } finally {
      this.running--;
      this.watch();
    }
  }
}

// Messages API tool_result to MCP.
function tool({ is_error, content }) {
  return {
    ...(is_error ? { isError: true } : {}),
    content: content.map((block) =>
      block.type === "image"
        ? {
            type: "image",
            data: block.source.data,
            mimeType: block.source.media_type,
          }
        : block,
    ),
  };
}

function start(args) {
  return spawn(command(), args, {
    env: environment(),
    cwd: tmpdir(),
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
}

class ClaudeCode extends Claude {
  // Starting takes less than a second. Do it while the screen is captured.
  begin(active) {
    active.session = new Session({
      model: this.model,
      system: this.system[0].text,
      tools: this.tools,
      ...(this.launch ? { launch: this.launch } : {}),
    });
    active.controller.signal.addEventListener(
      "abort",
      () => active.session.close(),
      { once: true },
    );
  }
  async converse(active, content, signal) {
    const { session } = active;
    const ended = () => signal.aborted || this.current !== active;
    try {
      await session.ready;
      if (ended()) return;
      const earlier = this.history
        .map(
          ({ role, content }) =>
            (role === "user" ? "User: " : "You: ") + content,
        )
        .join("\n");
      return await session.ask(
        [
          ...(earlier
            ? [
                {
                  type: "text",
                  text: "Earlier requests, already finished:\n" + earlier,
                },
              ]
            : []),
          ...content,
        ],
        {
          onRound: () => {
            if (++active.rounds > maxRounds)
              throw Error("Paused after 20 steps.");
            if (!ended()) this.status("Thinking…");
          },
          onText: (text) => !ended() && this.status(text),
          onUsage: (id, totals) => this.usage?.update("main", id, totals),
          onCall: async (call) => {
            if (ended()) return null;
            if (active.seen.has(call.id))
              throw Error("Paused · Duplicate tool request.");
            active.seen.add(call.id);
            this.usage?.check();
            return this.run(active, call);
          },
        },
      );
    } finally {
      session.close();
    }
  }
}

// Asks the CLI who is signed in. This sends no request to a model.
async function claudePlan(launch) {
  const session = new Session({
    model: "claude-opus-5-5",
    system: "Reply briefly.",
    silence: 20000,
    ...(launch ? { launch } : {}),
  });
  try {
    return await session.ready;
  } finally {
    session.close();
  }
}

module.exports = {
  ClaudeCode,
  Session,
  claudePlan,
  command,
  environment,
  options,
};
