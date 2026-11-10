#!/usr/bin/env node
// Minimal stand-in for `claude -p --output-format stream-json`.
import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }
if (args[0] === "auth") { console.log(JSON.stringify({ loggedIn: process.env.FAKE_CLAUDE_LOGGED_OUT ? false : true, email: "secret@example.com" })); process.exit(0); }
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  if (process.env.FAKE_CLAUDE_CAPTURE) writeFileSync(process.env.FAKE_CLAUDE_CAPTURE, JSON.stringify({ args, cwd: process.cwd(), input }));
  const out = (value) => console.log(JSON.stringify(value));
  out({ type: "system", subtype: "init", model: "claude-test-1" });
  if (process.env.FAKE_CLAUDE_FAIL) {
    out({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" });
    process.exit(1);
  }
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hidden" } } });
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "안녕" } } });
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "하세요" } } });
  out({ type: "result", subtype: "success", is_error: false, result: "안녕하세요", usage: { input_tokens: 3, output_tokens: 4 } });
});
