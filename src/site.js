/*DATA*/
// A small stand-in for the app. It only acts on this page and sends nothing.
const $ = (id) => document.getElementById(id);
const say = $("say"), reply = $("reply"), marks = $("marks");
let targets = [];
function clear() { targets = []; marks.textContent = ""; }
function mark(kind, text, x, y) {
  const el = document.createElement("span");
  el.className = kind; el.textContent = text;
  if (x != null) el.style.left = x + "px";
  el.style.top = y + "px";
  marks.append(el); return el;
}
function name(el) { return (el.getAttribute("aria-label") || el.textContent).trim().replace(/\s+/g, " "); }
function numbers() {
  clear();
  const found = [...document.querySelectorAll("a, button")].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width && r.top >= 0 && r.bottom <= innerHeight && !el.closest("#bar, dialog");
  });
  targets = found;
  found.forEach((el, i) => {
    const r = el.getBoundingClientRect();
    const b = mark("badge", i + 1, Math.max(14, r.left + scrollX), r.top + scrollY);
    b.style.animationDelay = i * 15 + "ms";
  });
  return t.numbered.replace("{n}", found.length);
}
function theme(id) {
  const c = colors[id], s = document.documentElement.style;
  s.setProperty("--a", c.a); s.setProperty("--b", c.b); s.setProperty("--on", c.on); s.setProperty("--link", c.link);
  $("themeShot").src = root + "img/theme-" + id + "-" + lang + ".webp";
  for (const b of document.querySelectorAll("[data-theme]")) b.setAttribute("aria-pressed", b.dataset.theme === id);
  return t.themed.replace("{name}", t.themes[id]);
}
async function pick(n) {
  const el = targets[n - 1];
  if (!el) return targets.length ? t.noNumber : t.first;
  $("reviewTarget").textContent = "#" + n + " · " + name(el);
  const box = $("review");
  box.returnValue = "cancel";
  box.showModal();
  const choice = await new Promise((done) => box.addEventListener("close", () => done(box.returnValue), { once: true }));
  clear();
  if (choice !== "allow") return t.cancelled;
  setTimeout(() => el.click(), 60);
  return t.clicked.replace("{name}", name(el));
}
async function run(text) {
  const q = text.trim().toLowerCase().replace(/[.!?]$/, "");
  let m;
  if (/^(show numbers|zeige? (die )?nummern)$/.test(q)) return numbers();
  if (/^(hide numbers|nummern ausblenden)$/.test(q)) { clear(); return t.hidden; }
  if ((m = /^(?:click|klicke?)(?: auf)?(?: nummer)? (\d+)$/.exec(q))) return pick(+m[1]);
  if ((m = /^(?:theme|farbe|colou?r) (\S+)$/.exec(q))) {
    const id = Object.keys(colors).find((k) => k === m[1] || t.themes[k].toLowerCase() === m[1]);
    return id ? theme(id) : t.noTheme;
  }
  if ((m = /^label (.{1,60})$/i.exec(text.trim()))) {
    clear(); mark("tag", m[1], null, scrollY + innerHeight * 0.3); return t.labelled;
  }
  if ((m = /^(?:scroll|scrolle?) (down|up|runter|nach unten|hoch|nach oben)$/.exec(q))) {
    clear(); scrollBy({ top: (/down|unten|runter/.test(m[1]) ? 0.8 : -0.8) * innerHeight }); return t.scrolled;
  }
  return q ? t.unknown : t.empty;
}
async function send(text) { say.value = ""; reply.textContent = await run(text); }
$("bar").addEventListener("submit", (e) => { e.preventDefault(); send(say.value); });
for (const b of document.querySelectorAll("[data-say]")) b.addEventListener("click", () => send(b.dataset.say));
for (const b of document.querySelectorAll("[data-theme]")) b.addEventListener("click", () => theme(b.dataset.theme));
addEventListener("resize", clear);
addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("review").open) clear(); });
