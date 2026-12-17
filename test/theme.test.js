const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const {
  themes,
  defaultTheme,
  normalizeTheme,
  contrast,
  palette,
  applyTheme,
} = require("../app/theme");
const { translate, branded, translateDocument } = require("../app/i18n");
const german = require("../app/i18n-de");
const { saveConfig } = require("../app/providers");
const { LocalCommands } = require("../app/commands");
const app = (file) => readFileSync(join(__dirname, "../app", file), "utf8");

test("only known themes, hex colours and degrees are kept", () => {
  assert.deepEqual(normalizeTheme(), defaultTheme);
  const own = {
    id: "custom",
    from: "#00e5ff",
    to: "#ff2bd6",
    angle: 90,
    tint: "strong",
  };
  assert.deepEqual(normalizeTheme(own), own);
  for (const bad of [
    null,
    "red",
    { id: "__proto__", tint: "constructor" },
    { id: ["red"], from: "red;}", to: "url(x)", angle: "90", tint: 3 },
    { from: "#fff", angle: Infinity },
    { angle: 361 },
  ])
    assert.deepEqual(normalizeTheme(bad), defaultTheme);
  assert.equal("extra" in normalizeTheme({ ...own, extra: 1 }), false);
});

test("text stays readable in every theme and with any pair of colours", () => {
  const steps = ["00", "55", "aa", "ff"];
  const colors = steps.flatMap((r) =>
    steps.flatMap((g) => steps.map((b) => "#" + r + g + b)),
  );
  const all = Object.keys(themes).map((id) => ({ id }));
  for (const from of colors)
    for (const to of colors) all.push({ id: "custom", from, to });
  for (const theme of all) {
    const p = palette(theme);
    for (const [text, surface] of [
      [p.on, p.fillFrom],
      [p.on, p.fillTo],
      [p.light, "#fdfbfc"],
      [p.dark, "#1a171a"],
    ])
      assert(contrast(text, surface) >= 4.5, JSON.stringify([theme, p]));
  }
});

test("a theme only sets colour variables", () => {
  const set = new Map();
  applyTheme(
    { documentElement: { style: { setProperty: (k, v) => set.set(k, v) } } },
    { id: "blue", angle: 45, tint: "off" },
  );
  assert.equal(set.get("--from"), themes.blue.from);
  assert.equal(set.get("--angle"), "45deg");
  assert.equal(set.get("--tint"), "0%");
  for (const name of set.keys()) assert.match(name, /^--[a-z-]+$/);
});

test("saving a connection keeps the theme", () => {
  const theme = normalizeTheme({ id: "violet" });
  const prefs = { provider: "chatgpt", model: "vision", preferences: "" };
  assert.deepEqual(saveConfig({ theme }, prefs, {}, {}, true).theme, theme);
});

test("the old blue is gone from every window", () => {
  for (const file of [
    "style.css",
    "label.css",
    "overlay.html",
    "overlay.js",
    "controls/review.css",
    "controls/review-preload.js",
    "../assets/icon.svg",
  ])
    assert.doesNotMatch(
      app(file),
      /#(?:2369f2|308cff|2052e5|155ee9|2379ff|267bff|1765e8|104cc1|245ed5|145aff)/i,
      file,
    );
});

test("the interface says Skydriver in every language", () => {
  assert.equal(branded(translate("de", "Quit Opensky")), "Skydriver beenden");
  assert.equal(branded(translate("en", "Show Opensky")), "Show Skydriver");
  const attrs = { title: "Drag to move Opensky" };
  translateDocument(
    {
      documentElement: {},
      body: {},
      createTreeWalker: () => ({ nextNode: () => null }),
      querySelectorAll: () => [
        {
          hasAttribute: (name) => name in attrs,
          getAttribute: (name) => attrs[name],
          setAttribute: (name, value) => (attrs[name] = value),
        },
      ],
    },
    "en",
  );
  assert.equal(attrs.title, "Drag to move Skydriver");
});

test("German texts keep every placeholder and the approval risks", () => {
  for (const [key, text] of Object.entries(german))
    assert.deepEqual(
      (text.match(/\{[a-z]+\}/g) || []).sort(),
      (key.match(/\{[a-z]+\}/g) || []).sort(),
      key,
    );
  const hint = app("bar.html")
    .match(/<p id="reviewHint">([^<]+)<\/p>/)[1]
    .trim()
    .replace(/\s+/g, " ");
  const text = translate("de", hint);
  assert.match(
    text,
    /tippen.*Tastenkürzel.*aufnehmen.*Zwischenablage.*Nummerierte/,
  );
  assert(text.includes(translate("de", "Ask for clicks only")));
  assert(text.includes(translate("de", "Never ask")));
});

test("every text of the settings has a German version", () => {
  const html = app("bar.html").replace(/<(script|style)[\s\S]*?<\/\1>/g, "");
  const texts = [
    ...html.matchAll(/>([^<>]*[A-Za-z][^<>]*)</g),
    ...html.matchAll(/(?:title|aria-label|placeholder|label)="([^"]+)"/g),
  ].map((m) => m[1].trim().replace(/\s+/g, " "));
  const same =
    /^(Skydriver|Opensky|Gemini Live ·|OpenAI API ·|Claude API ·|OpenRouter API|TrustedRouter API|Vercel AI|DeepSeek API|MonstarX Studio|Ollama$|https:|sk-|ollama pull)/;
  assert.deepEqual(
    texts.filter((text) => !Object.hasOwn(german, text) && !same.test(text)),
    [],
  );
});

test("both spoken names address the app", () => {
  const commands = new LocalCommands();
  for (const name of ["Hey Opensky, ", "Skydriver ", "hey sky driver, "])
    assert.deepEqual(
      commands.match(name + "scroll down", "en"),
      commands.match("scroll down", "en"),
      name,
    );
  assert(commands.match("scroll down", "en"));
});
