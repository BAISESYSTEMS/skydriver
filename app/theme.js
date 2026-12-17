// Colour themes. Shared by the main process, the bar, the overlay and the
// approval window, so every surface derives its colours from the same values.
const themes = {
  red: { label: "Red", from: "#f4434f", to: "#8f0a2c" },
  orange: { label: "Orange", from: "#ff9d42", to: "#b02c06" },
  yellow: { label: "Yellow", from: "#ffe066", to: "#eb9a05" },
  green: { label: "Green", from: "#43d08a", to: "#0a6144" },
  teal: { label: "Teal", from: "#37d3cf", to: "#0c5878" },
  blue: { label: "Blue", from: "#4ea6ff", to: "#1a3bbd" },
  violet: { label: "Violet", from: "#a472ff", to: "#4a1b96" },
  pink: { label: "Pink", from: "#ff5cb3", to: "#a00b68" },
  rose: { label: "Rose", from: "#ffc9d3", to: "#dc7a94" },
};
const tints = { off: 0, soft: 9, strong: 22 };
const defaultTheme = {
  id: "red",
  from: "#f4434f",
  to: "#8f0a2c",
  angle: 135,
  tint: "soft",
};

// Only known names, hex colours and whole degrees ever reach a style sheet
// or the saved preferences. Anything else falls back to the default.
function normalizeTheme(value) {
  const v = value && typeof value === "object" ? value : {};
  const hex = (color, fallback) =>
    typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
      ? color.toLowerCase()
      : fallback;
  const known = (list, name) =>
    typeof name === "string" && Object.hasOwn(list, name);
  return {
    id: v.id === "custom" || known(themes, v.id) ? v.id : defaultTheme.id,
    from: hex(v.from, defaultTheme.from),
    to: hex(v.to, defaultTheme.to),
    angle:
      Number.isFinite(v.angle) && v.angle >= 0 && v.angle <= 360
        ? Math.round(v.angle)
        : defaultTheme.angle,
    tint: known(tints, v.tint) ? v.tint : defaultTheme.tint,
  };
}

const channels = (hex) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
function mix(a, b, amount) {
  const target = channels(b);
  return (
    "#" +
    channels(a)
      .map((v, i) =>
        Math.round(v + (target[i] - v) * amount)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
function luminance(hex) {
  const [r, g, b] = channels(hex).map((v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
// Move a colour along the given steps only as far as readable text needs.
// Passing through the gradient's own second colour keeps it from going muddy.
function readable(color, against, steps, ratio = 4.6) {
  for (const towards of steps) {
    for (let i = 0; i <= 50; i++) {
      const next = mix(color, towards, i / 50);
      if (contrast(next, against) >= ratio) return next;
    }
    color = towards;
  }
  return color;
}

function palette(value) {
  const theme = normalizeTheme(value);
  const { from, to } = theme.id === "custom" ? theme : themes[theme.id];
  const middle = mix(from, to, 0.5);
  const [deep, pale] =
    luminance(from) < luminance(to) ? [from, to] : [to, from];
  const fills = (on, steps) =>
    [from, to].map((color) => readable(color, on, steps));
  // White text suits most gradients, dark text the pale ones. For a free
  // choice of colours, keep whichever leaves the gradient closer to it.
  const ink = mix(deep, "#000000", 0.78);
  const onWhite = fills("#ffffff", [deep, "#000000"]);
  const onInk = fills(ink, [pale, "#ffffff"]);
  const change = (colors) =>
    [from, to].reduce(
      (sum, color, i) =>
        sum +
        channels(color).reduce(
          (part, v, k) => part + Math.abs(v - channels(colors[i])[k]),
          0,
        ),
      0,
    );
  const white =
    theme.id === "custom"
      ? change(onWhite) <= change(onInk)
      : luminance(middle) < 0.36;
  const on = white ? "#ffffff" : ink;
  const [fillFrom, fillTo] = white ? onWhite : onInk;
  return {
    from,
    to,
    on,
    fillFrom,
    fillTo,
    light: readable(middle, "#fbf7f8", [deep, "#000000"], 5.2),
    dark: readable(middle, "#2b262a", [pale, "#ffffff"], 5.2),
    angle: theme.angle,
    tint: tints[theme.tint],
  };
}

function applyTheme(doc, value) {
  const p = palette(value);
  for (const [name, text] of Object.entries({
    from: p.from,
    to: p.to,
    on: p.on,
    "fill-from": p.fillFrom,
    "fill-to": p.fillTo,
    "accent-light": p.light,
    "accent-dark": p.dark,
    angle: p.angle + "deg",
    tint: p.tint + "%",
  }))
    doc.documentElement.style.setProperty("--" + name, text);
  return p;
}

// The tray cannot read SVG files. Draw the same mark in the chosen colours.
function drawLogo(canvas, value) {
  const p = palette(value);
  const c = canvas.getContext("2d");
  c.setTransform(canvas.width / 128, 0, 0, canvas.height / 128, 0, 0);
  const fill = c.createLinearGradient(13, 0, 115, 128);
  fill.addColorStop(0, p.from);
  fill.addColorStop(1, p.to);
  c.fillStyle = fill;
  c.beginPath();
  c.roundRect(0, 0, 128, 128, 38);
  c.fill();
  c.strokeStyle = c.fillStyle = p.on;
  c.lineCap = c.lineJoin = "round";
  c.lineWidth = 11;
  c.stroke(new Path2D("M101.3 56.7A38 38 0 1 1 71.3 26.7"));
  c.lineWidth = 5;
  const pointer = new Path2D("M92 36L42 56L66 62L72 86Z");
  c.fill(pointer);
  c.stroke(pointer);
  return canvas.toDataURL("image/png");
}

if (typeof module !== "undefined")
  module.exports = {
    themes,
    tints,
    defaultTheme,
    normalizeTheme,
    contrast,
    palette,
    applyTheme,
  };
