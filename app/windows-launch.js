const fs = require("node:fs");
const path = require("node:path").win32;
const { spawn } = require("node:child_process");

const locations = {
  "chrome.exe": ["Google Chrome", "Google/Chrome/Application"],
  "msedge.exe": ["Microsoft Edge", "Microsoft/Edge/Application"],
  "firefox.exe": ["Mozilla Firefox", "Mozilla Firefox"],
  "notepad.exe": ["Editor", "System32"],
  "explorer.exe": ["Explorer", ""],
  "calc.exe": ["Rechner", "System32"],
};

function resolveWindowsApp(
  exe,
  shell,
  env = process.env,
  exists = fs.existsSync,
) {
  if (!Object.hasOwn(locations, exe)) throw Error("Unsupported app");
  const [label, folder] = locations[exe];
  const system = ["calc.exe", "notepad.exe", "explorer.exe"].includes(exe);
  const roots = system
    ? [env.SystemRoot]
    : [
        env.ProgramW6432,
        env.ProgramFiles,
        env["ProgramFiles(x86)"],
        env.LOCALAPPDATA,
      ];
  for (const root of new Set(roots.filter(Boolean))) {
    const file = path.join(root, folder, exe);
    if (exists(file)) return file;
  }
  // Resolve only the expected executable. Never forward shortcut arguments.
  for (const root of [env.ProgramData, env.APPDATA].filter(Boolean)) {
    const menu = path.join(root, "Microsoft/Windows/Start Menu/Programs");
    for (const dir of ["", label, "Accessories", "System Tools"]) {
      const link = path.join(menu, dir, label + ".lnk");
      if (!exists(link)) continue;
      try {
        const { target } = shell.readShortcutLink(link);
        if (
          /^[A-Za-z]:[\\/]/.test(target) &&
          path.basename(target).toLowerCase() === exe &&
          exists(target)
        )
          return target;
      } catch {
        // A broken link must not prevent checking the other Start menu.
      }
    }
  }
  return exe;
}

async function launchWindowsApp(exe, shell) {
  const file = resolveWindowsApp(exe, shell);
  await new Promise((resolve, reject) => {
    const child = spawn(file, [], { detached: true, stdio: "ignore" });
    child.once("error", (e) =>
      reject(
        e.code === "ENOENT"
          ? Error(locations[exe][0] + " wasn’t found on this PC.")
          : e,
      ),
    );
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
module.exports = { resolveWindowsApp, launchWindowsApp };
