import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { POST } from "../src/app/api/claude/route";
import { GET as status } from "../src/app/api/claude/status/route";
import { GET as models } from "../src/app/api/claude/models/route";
import { readPreferences, getAISettings } from "../src/lib/preferences";

process.env.CLAUDE_BIN = resolve("tests/fixtures/claude-cli.mjs");
const local = { host: "127.0.0.1:3000" };
const body = {
  mode: "chat", title: "Paper", page: 1, pageText: "",
  context: "[p. 1] Attention is all you need.", question: "핵심은?",
};
const ask = (payload: object, headers: Record<string, string> = local) =>
  POST(new Request("http://127.0.0.1:3000/api/claude", {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload),
  }));
const events = async (response: Response) =>
  (await response.text()).trim().split("\n").map((line) => JSON.parse(line));

test("Claude Code streams text deltas and finishes with the result", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lumen-claude-test-"));
  process.env.FAKE_CLAUDE_CAPTURE = join(directory, "capture.json");
  try {
    const response = await ask({ ...body, model: "sonnet", reasoning: "high", image: `data:image/png;base64,${Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]).toString("base64")}` });
    assert.equal(response.status, 200);
    const stream = await events(response);
    assert.deepEqual(stream.filter((event) => event.type === "delta").map((event) => event.text), ["안녕", "하세요"]);
    assert.equal(stream.at(-1).type, "done");
    assert.equal(stream.find((event) => event.type === "metrics").model, "claude-test-1");
    const capture = JSON.parse(await readFile(process.env.FAKE_CLAUDE_CAPTURE, "utf8"));
    // Every tool, MCP server, settings source and saved session is disabled.
    for (const flag of ["-p", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"])
      assert.ok(capture.args.includes(flag), flag);
    assert.equal(capture.args[capture.args.indexOf("--tools") + 1], "");
    assert.equal(capture.args[capture.args.indexOf("--setting-sources") + 1], "");
    assert.equal(capture.args[capture.args.indexOf("--model") + 1], "sonnet");
    assert.equal(capture.args[capture.args.indexOf("--effort") + 1], "high");
    assert.match(capture.cwd, /lumen-claude-/);
    const message = JSON.parse(capture.input).message;
    assert.match(message.content[0].text, /핵심은\?/);
    assert.equal(message.content[1].source.media_type, "image/png");
  } finally {
    delete process.env.FAKE_CLAUDE_CAPTURE;
    await rm(directory, { recursive: true, force: true });
  }
});

test("Claude Code failures become a login hint without leaking CLI output", async () => {
  process.env.FAKE_CLAUDE_FAIL = "1";
  try {
    const stream = await events(await ask(body));
    const error = stream.find((event) => event.type === "error");
    assert.match(error.message, /claude auth login/);
    assert.ok(!stream.some((event) => event.type === "done"));
  } finally {
    delete process.env.FAKE_CLAUDE_FAIL;
  }
});

test("Claude Code routes reject remote hosts and invalid requests", async () => {
  assert.equal((await ask(body, { host: "example.com" })).status, 403);
  assert.equal((await ask({ ...body, mode: "shell" })).status, 400);
  assert.equal((await status(new Request("http://example.com/api/claude/status", { headers: { host: "example.com" } }))).status, 403);
});

test("Claude Code status exposes only the login flag, and models are aliases", async () => {
  const result = await (await status(new Request("http://127.0.0.1:3000/api/claude/status", { headers: local }))).json();
  assert.equal(result.installed, true);
  assert.equal(result.authenticated, true);
  assert.ok(!JSON.stringify(result).includes("secret@example.com"));
  const list = await (await models(new Request("http://127.0.0.1:3000/api/claude/models", { headers: local }))).json();
  assert.deepEqual(list.models.map((model: { id: string }) => model.id), [
    "fable", "opus", "sonnet", "haiku",
    "claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5",
  ]);
});

test("provider preference restores safely and keeps translation models apart", () => {
  assert.equal(readPreferences({ aiProvider: "other" }).aiProvider, "codex");
  const claude = readPreferences({ aiProvider: "claude", translationModel: "gpt-x", claudeTranslationModel: "haiku", reasoning: "high" });
  assert.deepEqual(getAISettings("opus", claude, true), { model: "haiku" });
  assert.deepEqual(getAISettings("opus", claude), { model: "opus", reasoning: "high" });
  assert.deepEqual(getAISettings("gpt-y", { ...claude, aiProvider: "codex" }, true), { model: "gpt-x" });
});
