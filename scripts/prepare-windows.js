// Collect everything the Windows package ships beside the app. Every download
// has a pinned checksum, so a changed file stops the build. Run on Windows.
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..");
const cache = join(root, "packaging", "cache");
const tools = join(root, "packaging", "tools", "win32-x64");
const windows = process.env.SystemRoot || "C:\\Windows";
const downloads = {
  codex: {
    file: "codex-0.178.0-win32-x64.tgz",
    url: "https://registry.npmjs.org/@openai/codex/-/codex-0.178.0-win32-x64.tgz",
    sha512:
      "/U9I4O4fMDw6NHxvFhgtWnE0LVnQHIOz/dE8ktVFCH/K6dE/3AeDTa2/02KJ9/Itle7zxIyTjYepypJJmLnzAg==",
  },
  whisper: {
    file: "whisper-bin-x64-b5907.zip",
    url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
    sha256: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
  },
  model: {
    file: "ggml-base.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
    sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
  },
};

function matches(file, { sha256, sha512 }) {
  if (!fs.existsSync(file)) return false;
  const data = fs.readFileSync(file);
  return sha512
    ? createHash("sha512").update(data).digest("base64") === sha512
    : createHash("sha256").update(data).digest("hex") === sha256;
}
async function fetchFile(entry) {
  const file = join(cache, entry.file);
  if (matches(file, entry)) return file;
  console.log("Downloading " + entry.url);
  const response = await fetch(entry.url);
  if (!response.ok) throw Error(entry.url + " returned " + response.status);
  fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  if (!matches(file, entry)) {
    fs.rmSync(file);
    throw Error("Checksum does not match: " + entry.url);
  }
  return file;
}
// Windows includes a tar that reads tgz and zip.
function unpack(archive, folder) {
  fs.mkdirSync(folder, { recursive: true });
  execFileSync(join(windows, "System32", "tar.exe"), [
    "-xf",
    archive,
    "-C",
    folder,
  ]);
  return folder;
}

async function main() {
  if (process.platform !== "win32") throw Error("Run this on Windows.");
  fs.mkdirSync(cache, { recursive: true });
  fs.rmSync(tools, { recursive: true, force: true });
  const temp = fs.mkdtempSync(join(cache, "unpack-"));
  try {
    // Codex stays complete and unmodified, with its own license files.
    const codex = unpack(await fetchFile(downloads.codex), join(temp, "codex"));
    fs.cpSync(
      join(codex, "package", "vendor", "x86_64-pc-windows-msvc"),
      join(tools, "codex"),
      { recursive: true },
    );
    const whisper = unpack(
      await fetchFile(downloads.whisper),
      join(temp, "whisper"),
    );
    const target = join(tools, "whisper");
    fs.mkdirSync(target, { recursive: true });
    for (const name of fs.readdirSync(join(whisper, "Release")))
      if (/^(?:whisper-server\.exe|whisper\.dll|ggml.*\.dll)$/.test(name))
        fs.copyFileSync(join(whisper, "Release", name), join(target, name));
    fs.copyFileSync(
      await fetchFile(downloads.model),
      join(target, "ggml-base.bin"),
    );
    // A fresh Windows can lack the Microsoft runtime whisper.cpp needs.
    for (const name of [
      "msvcp140.dll",
      "vcruntime140.dll",
      "vcruntime140_1.dll",
      "vcomp140.dll",
    ])
      fs.copyFileSync(join(windows, "System32", name), join(target, name));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  const framework = join(windows, "Microsoft.NET", "Framework64", "v4.0.30319");
  execFileSync(
    join(framework, "csc.exe"),
    [
      "/nologo",
      "/target:exe",
      "/out:" + join(root, "app", "WindowActions.exe"),
      "/r:" + join(framework, "WPF", "UIAutomationClient.dll"),
      "/r:" + join(framework, "WPF", "UIAutomationTypes.dll"),
      "/r:" + join(framework, "WPF", "WindowsBase.dll"),
      "/r:" + join(framework, "System.Web.Extensions.dll"),
      join(root, "app", "WindowActions.cs"),
    ],
    { stdio: "inherit" },
  );
  console.log("Windows tools are ready in " + tools);
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
