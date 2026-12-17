const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { join } = require("node:path");
const { cleanName } = require("./controls/map");
const { unpacked } = require("./bundled");
const apps = Object.freeze({
  chrome: "chrome",
  edge: "msedge",
  firefox: "firefox",
  notepad: "Notepad",
  calculator: "CalculatorApp",
  files: "explorer",
  spotify: "Spotify",
  slack: "slack",
});
function query(data, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(unpacked(join(__dirname, "WindowActions.exe")), [], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
      signal,
      timeout: 5000,
    });
    let text = "";
    const fail = () =>
      reject(
        Error(
          "Control unavailable or changed. Verify state; never repeat an uncertain action.",
        ),
      );
    child.once("error", fail);
    child.stdin.once("error", fail);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      text += chunk;
      if (text.length > 150000) child.kill();
    });
    child.once("close", (code) => {
      if (code !== 0 || signal.aborted) return fail();
      try {
        resolve(JSON.parse(text));
      } catch {
        fail();
      }
    });
    child.stdin.end(JSON.stringify(data));
  });
}
// Share as little as possible: the named labels from at most two windows, or a
// short sample of the front window. Everything else stays on this computer.
const sensitive =
  /passwort|kennwort|pin\b|sicherheitscode|zahlungs|credit card|kreditkarte/i;
const maxControls = 12;
const sample = 8;
const plain = (text) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const words = (text) =>
  typeof text === "string"
    ? [
        ...new Set(
          plain(text.slice(0, 200)).match(/[\p{L}\p{N}]{2,}|\p{N}/gu) ?? [],
        ),
      ]
    : [];
// A number must match as a whole: 3 is not 13.
const has = (text, word) =>
  /^\p{N}+$/u.test(word)
    ? (text.match(/\p{N}+/gu) ?? []).includes(word)
    : text.includes(word);

function inspect(app, { text, window }, rows, targets) {
  const now = Date.now();
  const wanted = words(text);
  const titles = words(window);
  const usable = (Array.isArray(rows) ? rows : []).map((row) => ({
    id: row.window,
    title: cleanName(row.title).slice(0, 60),
    controls: (row.controls ?? [])
      .map((c) => ({ id: c.id, kind: c.kind, label: cleanName(c.name) }))
      .filter(
        (c) =>
          c.label &&
          ["fill", "invoke"].includes(c.kind) &&
          !sensitive.test(c.label),
      ),
  }));
  const key = (windowId, controlId, kind) =>
    windowId + ":" + controlId + ":" + kind;
  const present = new Set(
    usable.flatMap((row) => row.controls.map((c) => key(row.id, c.id, c.kind))),
  );
  // Keep tokens of controls that still exist. The model already knows them.
  const known = new Map();
  const shown = new Map();
  for (const [token, item] of targets) {
    const id = key(item.window, item.control, item.kind);
    if (item.expires < now || (item.app === app && !present.has(id)))
      targets.delete(token);
    else if (item.app === app) {
      known.set(id, token);
      shown.set(token, item.list);
    }
  }
  if (!usable.length)
    return { windows: 0, note: "No usable window of this app." };
  const named = titles.length
    ? usable.filter((row) => titles.every((w) => has(plain(row.title), w)))
    : usable;
  if (!named.length)
    return {
      windows: usable.length,
      note: "No window title matches. Use the screenshot.",
    };

  let left = wanted.length ? maxControls : sample;
  let renewed = 0;
  const found = [];
  for (const row of named) {
    if (found.length >= (wanted.length ? 2 : 1) || !left) break;
    const controls = [];
    for (const c of row.controls) {
      if (!left) break;
      const label = plain(c.label);
      if (wanted.length && !wanted.some((w) => has(label, w))) continue;
      left--;
      const id = key(row.id, c.id, c.kind);
      let target = known.get(id);
      if (target) renewed++;
      else target = randomBytes(9).toString("hex");
      targets.set(target, {
        app,
        kind: c.kind,
        window: row.id,
        control: c.id,
        expires: now + 45000,
      });
      controls.push({ label: c.label, kind: c.kind, target });
    }
    if (controls.length)
      // One window needs no title. Titles can contain private text.
      found.push({
        ...(usable.length > 1 ? { title: row.title || "Unnamed window" } : {}),
        controls,
      });
  }
  if (!found.length)
    return {
      windows: named.length,
      note: "No matching control. Use the screenshot or other label words.",
    };
  // Say "unchanged" only for exactly the list this reply would repeat.
  const tokens = found.flatMap((row) => row.controls.map((c) => c.target));
  const total = tokens.length;
  const list = tokens.join();
  const same = renewed === total && tokens.every((t) => shown.get(t) === list);
  for (const token of tokens) targets.get(token).list = list;
  if (same)
    return {
      unchanged: true,
      note:
        "Same " +
        total +
        " controls as before. Your earlier tokens for them are valid for another 45 seconds.",
    };
  return found;
}

async function runWindow(
  { kind, app, ref, text, window },
  targets,
  signal,
  request = query,
) {
  const name = kind === "inspect" ? app : ref.app;
  if (!Object.hasOwn(apps, name)) throw Error("Unsupported app");
  const reply = await request(
    {
      kind,
      process: apps[name],
      window: ref?.window,
      control: ref?.control,
      text: kind === "fill" ? text : undefined,
    },
    signal,
  );
  signal.throwIfAborted();
  if (kind === "inspect")
    return inspect(name, { text, window }, reply, targets);
  if (!reply.sent) throw Error("Verify target before proceeding");
  return "Action requested. Inspect to verify.";
}
module.exports = { runWindow, apps };
