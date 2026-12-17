const { chineseCommands, spoken } = require("../commands");
const { hit } = require("./map");

const words =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
for (const tens of ["twenty", "thirty", "forty"]) {
  words.push(tens, ...words.slice(1, 10).map((one) => tens + " " + one));
}
const chinese = [..."零一二三四五六七八九"];
for (const tens of ["十", "二十", "三十", "四十"]) {
  chinese.push(tens, ...chinese.slice(1, 10).map((one) => tens + one));
}
const german = {};
const units = "null ein zwei drei vier fünf sechs sieben acht neun".split(" ");
"null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn"
  .split(" ")
  .forEach((word, i) => (german[word] = i));
["zwanzig", "dreißig", "vierzig"].forEach((tens, i) => {
  german[tens] = 20 + i * 10;
  units.slice(1).forEach((unit, j) => {
    german[unit + "und" + tens] = 21 + i * 10 + j;
  });
});
const limit = 48;
const lifetime = 20000;

function selection(value, names) {
  const index = /^[1-9]\d?$/.test(value) ? Number(value) : names.indexOf(value);
  return index > 0 && index <= limit ? index : 0;
}

// Zero reserves malformed selections locally. Never guess a target or ask a
// model to interpret an expired number, an extra clause or a partial match.
function numberCommand(input, active = false, language) {
  if (chineseCommands(language)) {
    const phrase = input.trim().replace(/[。！.!]$/, "");
    if (/^(?:显示编号|顯示編號)$/.test(phrase)) return "show";
    if (/^(?:隐藏编号|隱藏編號)$/.test(phrase)) return "hide";
    const pick = /^(?:点击编号|點擊編號) *(.*)$/s.exec(phrase);
    if (pick) return selection(pick[1], chinese);
    if (active && /^(?:点击|點擊)/.test(phrase)) return 0;
  }
  const text = spoken(input);
  if (/^show (?:the )?numbers$/.test(text)) return "show";
  if (/^hide (?:the )?numbers$/.test(text)) return "hide";
  if (["de", "auto"].includes(language)) {
    const phrase = text.replace(/^bitte,? /, "").replace(/,? bitte$/, "");
    if (
      /^(?:zeige?|zeig mir) (?:mir )?(?:die |alle )?nummern(?: an)?$/.test(
        phrase,
      ) ||
      /^nummern (?:an)?zeigen$/.test(phrase)
    )
      return "show";
    if (
      /^(?:nummern (?:ausblenden|verstecken)|(?:blende|verstecke) (?:die )?nummern(?: aus)?)$/.test(
        phrase,
      )
    )
      return "hide";
    const pick =
      /^(?:klicke?|drücke?)(?: (?:auf )?(?:die )?(nummer )?(.+))?$/.exec(
        phrase,
      );
    if (pick) {
      const [, named, value = ""] = pick;
      const index = /^[1-9]\d?$/.test(value) ? Number(value) : german[value];
      if (index > 0 && index <= limit) return index;
      if (active || named || /^[+\-#]?\d/.test(value) || index != null)
        return 0;
    }
  }
  const match = /^click (?:number )?(.+)$/.exec(text);
  if (!match) return active && text === "click" ? 0 : undefined;
  const value = match[1].replaceAll("-", " ");
  const index = selection(value, words);
  if (index) return index;
  if (
    active ||
    /^click (?:number\b|[+\-#]?\d|(?:fifty|sixty|seventy|eighty|ninety)\b)/.test(
      text,
    ) ||
    words.includes(value.split(" ")[0])
  )
    return 0;
}

// Anchor badges to the top left so the label stays readable. Only the
// badge positions (logical pixels) leave the main process.
function layout(items, { width, height }) {
  const points = [],
    targets = [];
  const ordered = items
    .slice()
    .sort((a, b) => a.top - b.top || a.left - b.left);
  for (const item of ordered) {
    if (hit(items, item.x, item.y) !== item) continue;
    const x = Math.max(
      18,
      Math.min(width - 18, Math.round((item.left * width) / 1000)),
    );
    const y = Math.max(
      16,
      Math.min(height - 16, Math.round((item.top * height) / 1000)),
    );
    if (points.some((p) => Math.abs(p.x - x) < 36 && Math.abs(p.y - y) < 32))
      continue;
    points.push({ x, y });
    targets.push(item);
    if (targets.length === limit) break;
  }
  return { points, targets };
}

class Numbers {
  constructor({ guard, size, show, hide, click, expire }) {
    Object.assign(this, { guard, size, show, hide, click, expire });
  }
  get active() {
    return !!this.targets;
  }
  clear(keepAccess = false) {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.targets = null;
    this.hide();
    if (!keepAccess) this.guard.access.close();
  }
  async run(command) {
    const { guard } = this;
    if (command === "show") {
      this.clear();
      const { signal } = guard;
      const items = await guard.map();
      if (signal.aborted) return;
      const { points, targets } = layout(items, this.size());
      if (!targets.length)
        return "No supported controls found in the active window.";
      this.targets = targets;
      this.expires = Date.now() + lifetime;
      this.timer = setTimeout(() => {
        this.clear();
        this.expire?.();
      }, lifetime);
      this.show(points);
      return "Say or type “click 1” or “hide numbers”.";
    }
    const item =
      Number.isInteger(command) && Date.now() < this.expires
        ? this.targets?.[command - 1]
        : null;
    if (!item) {
      this.clear();
      return command === "hide"
        ? "Numbers hidden."
        : "No matching number. Try “show numbers”.";
    }
    // Consume the list before awaiting approval. The guard still needs the
    // original native references to check the exact control and window.
    this.clear(true);
    const { signal } = guard;
    await guard.select({ ...item, number: command });
    signal.throwIfAborted();
    await this.click({ action: "click", x: item.x, y: item.y });
    return "Done";
  }
}
module.exports = { Numbers, numberCommand };
