// Programs that ship inside the installed Windows app. Running from source has
// none of them and keeps using what is installed on the computer.
const { join } = require("node:path");
const { existsSync } = require("node:fs");

function bundled(
  parts,
  {
    root = process.resourcesPath,
    source = process.defaultApp,
    exists = existsSync,
  } = {},
) {
  if (!root || source) return "";
  const file = join(root, "tools", ...parts);
  return exists(file) ? file : "";
}
const codexFile = (options) => bundled(["codex", "bin", "codex.exe"], options);
const whisperFile = (options) =>
  bundled(["whisper", "whisper-server.exe"], options);
// Windows cannot start a program from inside the app archive.
const unpacked = (file) =>
  file.replace(/([\\/])app\.asar(?=[\\/])/, "$1app.asar.unpacked");

module.exports = { bundled, codexFile, whisperFile, unpacked };
