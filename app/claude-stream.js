// Collect one streamed Messages API reply. Blocks go back to the API exactly
// as received, including thinking signatures, so nothing is dropped here.
const { events } = require("./chat-stream");

function invalid() {
  throw Error("Claude sent an invalid response.");
}

async function readClaude(response, signal, { onText, onUsage } = {}) {
  const type = response.headers?.get?.("content-type") ?? "";
  if (!/^\s*text\/event-stream\s*(?:;|$)/i.test(type)) invalid();
  const content = [];
  const inputs = new Map();
  const open = new Set();
  const usage = {};
  let stopReason = null;
  let text = "";
  const block = (index) => (open.has(index) ? content[index] : invalid());
  const append = (item, key, value) => {
    if (typeof value !== "string") invalid();
    item[key] = (item[key] ?? "") + value;
  };
  const count = (next) => {
    if (!next) return;
    // message_delta repeats running totals. Missing fields keep their value.
    for (const [key, value] of Object.entries(next))
      if (Number.isFinite(value)) usage[key] = value;
    onUsage?.(usage);
  };
  for await (const event of events(response.body, signal)) {
    signal?.throwIfAborted();
    switch (event?.type) {
      case "error":
        throw Error("The Claude stream failed. Try again.");
      case "message_start":
        count(event.message?.usage);
        break;
      case "content_block_start":
        if (event.index !== content.length || !event.content_block?.type)
          invalid();
        content.push({ ...event.content_block });
        open.add(event.index);
        if (event.content_block.type === "tool_use")
          inputs.set(event.index, "");
        break;
      case "content_block_delta": {
        const item = block(event.index);
        const { delta } = event;
        if (delta?.type === "text_delta") {
          append(item, "text", delta.text);
          text += delta.text;
          onText?.(text);
        } else if (delta?.type === "thinking_delta")
          append(item, "thinking", delta.thinking);
        else if (delta?.type === "signature_delta")
          append(item, "signature", delta.signature);
        else if (delta?.type === "input_json_delta") {
          if (
            !inputs.has(event.index) ||
            typeof delta.partial_json !== "string"
          )
            invalid();
          inputs.set(event.index, inputs.get(event.index) + delta.partial_json);
        }
        break;
      }
      case "content_block_stop": {
        const item = block(event.index);
        open.delete(event.index);
        if (!inputs.has(event.index)) break;
        try {
          item.input = JSON.parse(inputs.get(event.index) || "{}");
        } catch {
          // Do not repeat model output in an error message.
          invalid();
        }
        break;
      }
      case "message_delta":
        stopReason = event.delta?.stop_reason ?? stopReason;
        count(event.usage);
        break;
      case "message_stop":
        if (open.size || !stopReason) invalid();
        return { content, stopReason, usage };
    }
  }
  throw Error("The Claude response ended early.");
}
module.exports = { readClaude };
