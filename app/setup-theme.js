// The design page. Every change is visible and saved at once, like the other
// settings that do not depend on a connection.
let theme = normalizeTheme();
function useTheme(value) {
  theme = normalizeTheme(value);
  applyTheme(document, theme);
  for (const button of $("themeList").children)
    button.setAttribute(
      "aria-checked",
      String(button.dataset.theme === theme.id),
    );
  const own = $("themeList").lastElementChild.firstElementChild.style;
  own.setProperty("--a", theme.from);
  own.setProperty("--b", theme.to);
  $("customTheme").hidden = theme.id !== "custom";
  $("themeFrom").value = theme.from;
  $("themeTo").value = theme.to;
  $("themeAngle").value = theme.angle;
  $("themeDegrees").textContent = theme.angle + "°";
  $("themeTint").value = theme.tint;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 36;
  sky.send("trayIcon", drawLogo(canvas, theme));
}
let themeSave;
function changeTheme(change) {
  useTheme({ ...theme, ...change });
  // Dragging a slider or the colour field sends many values. Keep the last.
  clearTimeout(themeSave);
  themeSave = setTimeout(
    () =>
      sky
        .invoke("theme", theme)
        .then(() => (prefs.theme = theme))
        .catch((e) => warning(message(e))),
    150,
  );
}
for (const [id, { label, from, to }] of Object.entries({
  ...themes,
  custom: { ...defaultTheme, label: "Custom" },
})) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.theme = id;
  button.setAttribute("role", "radio");
  const swatch = document.createElement("i");
  swatch.style.setProperty("--a", from);
  swatch.style.setProperty("--b", to);
  const name = document.createElement("span");
  name.textContent = label;
  button.append(swatch, name);
  button.onclick = () => {
    // Start from the colours in use, so "Custom" is a first step, not a reset.
    const start =
      id === "custom" &&
      theme.id !== "custom" &&
      theme.from === defaultTheme.from &&
      theme.to === defaultTheme.to
        ? { from: themes[theme.id].from, to: themes[theme.id].to }
        : {};
    changeTheme({ id, ...start });
  };
  $("themeList").append(button);
}
$("themeFrom").oninput = (e) => changeTheme({ from: e.target.value });
$("themeTo").oninput = (e) => changeTheme({ to: e.target.value });
$("themeAngle").oninput = (e) => changeTheme({ angle: Number(e.target.value) });
$("themeTint").onchange = (e) => changeTheme({ tint: e.target.value });
