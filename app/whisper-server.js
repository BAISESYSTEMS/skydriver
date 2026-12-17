// The installed app brings its own Whisper. Start it on this computer only when
// a connection needs speech and nothing answers on the port yet. It never opens
// the microphone, it only turns recordings into text.
const { spawn } = require("node:child_process");
const { dirname } = require("node:path");
const { availableParallelism } = require("node:os");
const { endpoint } = require("./local-services");
const { whisperFile } = require("./bundled");

class WhisperServer {
  constructor({
    file = whisperFile(),
    launch = spawn,
    cores = availableParallelism(),
  } = {}) {
    Object.assign(this, { file, launch, cores });
  }
  // Report whether our server is running or was just started. A reachable port
  // without our server belongs to someone else and is left alone.
  start(reachable) {
    if (this.child) return true;
    if (!this.file || reachable || this.closed) return false;
    // A server that just stopped will not work a moment later either.
    if (Date.now() - this.stopped < 10000) return false;
    const child = this.launch(
      this.file,
      [
        ...["--host", "127.0.0.1"],
        ...["--port", new URL(endpoint("whisper")).port],
        // A relative name also works when the user folder has umlauts.
        ...["-m", "ggml-base.bin"],
        ...["-l", "auto"],
        ...["-t", String(Math.min(8, Math.max(2, this.cores >> 1)))],
      ],
      { cwd: dirname(this.file), windowsHide: true, stdio: "ignore" },
    );
    const ended = () => {
      if (this.child !== child) return;
      this.child = null;
      this.stopped = Date.now();
    };
    child.once("error", ended);
    child.once("exit", ended);
    this.child = child;
    return true;
  }
  close() {
    this.closed = true;
    this.child?.kill();
    this.child = null;
  }
}
module.exports = { WhisperServer };
