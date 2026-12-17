// Builds index.html (English) and de/index.html. Usage: node build.js <repo> <out>
const fs = require("fs"), path = require("path");
const [repo, out] = process.argv.slice(2).map((p) => path.resolve(p));
const { palette, themes } = require(path.join(repo, "app/theme"));
const T = require("./texts.js");
const version = "0.8.0";
const gh = "https://github.com/BAISESYSTEMS/skydriver";
const setup = `${gh}/releases/download/v${version}/Skydriver-${version}-Setup.exe`;
const colors = Object.fromEntries(Object.keys(themes).map((id) => {
  const p = palette({ id });
  return [id, { a: p.fillFrom, b: p.fillTo, on: p.on, link: p.light }];
}));
const icon = fs.readFileSync(path.join(repo, "assets/icon.svg"), "utf8");
const mark = icon.slice(icon.indexOf("<path"), icon.lastIndexOf("</svg>"));
const css = fs.readFileSync(path.join(__dirname, "site.css"), "utf8");
const js = fs.readFileSync(path.join(__dirname, "site.js"), "utf8");
const page = fs.readFileSync(path.join(__dirname, "page.html"), "utf8");
for (const [lang, t] of Object.entries(T)) {
  const root = lang === "en" ? "" : "../";
  const values = { ...t, lang, root, css, mark, gh, setup, version,
    other: lang === "en" ? "de/" : "../", self: lang === "en" ? "" : "de/",
    js: js.replace("/*DATA*/", () => `const colors=${JSON.stringify(colors)},t=${JSON.stringify(t.demo)},root=${JSON.stringify(root)},lang=${JSON.stringify(lang)};`),
    a: colors.red.a, b: colors.red.b, on: colors.red.on, link: colors.red.link,
    swatches: Object.keys(themes).map((id) => `<button type="button" data-theme="${id}" aria-pressed="${id === "red"}" style="--s:linear-gradient(135deg,${themes[id].from},${themes[id].to})">${t.demo.themes[id]}</button>`).join("\n          "),
    compareRows: t.compare.map(([a, s, o]) => `<tr><th scope="row">${a}</th><td>${s}</td><td>${o}</td></tr>`).join("\n            "),
    limitRows: t.limits.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join("\n          "),
    helpRows: t.help.map(([a, b]) => `<li><strong>${a}</strong> ${b}</li>`).join("\n          "),
    connectRows: t.connect.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join("\n            "),
    chips: t.demo.chips.map((c) => `<button type="button" data-say="${c}">${c}</button>`).join("\n          ") };
  let html = page;
  for (let i = 0; i < 2; i++) html = html.replace(/\{\{(\w+)\}\}/g, (m, k) => { if (!(k in values)) throw Error("missing " + k); return values[k]; });
  const dir = lang === "en" ? out : path.join(out, lang);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), html);
}
fs.writeFileSync(path.join(out, "icon.svg"), icon);
console.log(JSON.stringify(colors));
