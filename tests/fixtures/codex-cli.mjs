#!/usr/bin/env node
// Deterministic stdio app-server stand-in. Never contacts a model or runs tools.
import { createInterface } from "node:readline";
import { stat } from "node:fs/promises";

const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let initialized = false;
let threadParams;
let retrievalMetadata;
const retrievalResults = [];
const threadId = "test-thread";
const turnId = "test-turn";
const notify = (method, params) =>
  send({ method, params: { threadId, turnId, ...params } });
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (typeof message.id === "string" && message.id.startsWith("retrieval-") && message.result) {
    retrievalResults.push(JSON.parse(message.result.contentItems[0].text));
    if (retrievalResults.length < 6) {
      send({ id: `retrieval-${retrievalResults.length + 1}`, method: "item/tool/call", params: {
        threadId, turnId, callId: `call-${retrievalResults.length + 1}`, namespace: null, tool: "collect_paper_evidence",
        arguments: { actions: [{ kind: "search", query: ["beam", "warmup", "validation", "evaluation", "optimization", "SECRET"][retrievalResults.length] }] },
      } });
    } else {
      notify("thread/tokenUsage/updated", { tokenUsage: { total: { inputTokens: 1234, outputTokens: 100, cachedInputTokens: 400 } } });
      notify("item/completed", { item: { id: "answer", type: "agentMessage", text: JSON.stringify({ ...retrievalMetadata, retrievalResults }) } });
      notify("turn/completed", { turn: { id: turnId, status: "completed" } });
    }
  } else if (message.method === "initialize") {
    send({ id: message.id, result: { userAgent: "test-codex" } });
  } else if (message.method === "initialized") {
    initialized = true;
  } else if (message.method === "thread/start") {
    threadParams = message.params;
    send({ id: message.id, result: { thread: { id: threadId } } });
  } else if (message.method === "turn/start") {
    const prompt = message.params.input.find(
      (item) => item.type === "text",
    ).text;
    const image = message.params.input.find(
      (item) => item.type === "localImage",
    );
    const imageStat = image ? await stat(image.path) : null;
    const metadata = {
      args: process.argv.slice(2),
      cwd: process.cwd(),
      pid: process.pid,
      hasQuestion: prompt.includes("USER_QUESTION"),
      prompt,
      initialized,
      threadParams,
      turnParams: message.params,
      imageMode: imageStat ? imageStat.mode & 0o777 : null,
    };
    notify("turn/started", { turn: { id: turnId, status: "inProgress" } });
    send({ id: message.id, result: { turn: { id: turnId } } });
    if (prompt.includes("__retrieval")) {
      retrievalMetadata = metadata;
      send({ id: "retrieval-1", method: "item/tool/call", params: {
        threadId: prompt.includes("__retrieval_wrong_thread__") ? "another-thread" : threadId,
        turnId, callId: "call-1", namespace: null, tool: "collect_paper_evidence",
        arguments: { actions: [{ kind: "search", query: "beam" }] },
      } });
      continue;
    }
    notify("item/reasoning/summaryTextDelta", {
      delta: "Never display reasoning.",
    });
    const streaming = prompt.includes("__stream__");
    const holding = prompt.includes("__hold__");
    const text = streaming
      ? "첫 문장입니다.\n\n두 번째 문장입니다."
      : JSON.stringify(metadata);
    if (streaming) {
      notify("item/agentMessage/delta", { itemId: "a", delta: "첫 문장" });
      await delay(150);
      notify("item/completed", {
        item: { id: "a", type: "agentMessage", text: "첫 문장입니다." },
      });
      notify("item/agentMessage/delta", {
        threadId: "another-thread",
        itemId: "x",
        delta: "Wrong thread.",
      });
      notify("item/agentMessage/delta", {
        turnId: "old-turn",
        itemId: "x",
        delta: "Wrong turn.",
      });
      notify("item/agentMessage/delta", {
        itemId: "a",
        delta: "Duplicate after completion.",
      });
      notify("item/agentMessage/delta", { itemId: "b", delta: "두 번째 " });
      await delay(150);
      notify("item/agentMessage/delta", { itemId: "b", delta: "문장입니다." });
      notify("item/completed", {
        item: { id: "b", type: "agentMessage", text: "두 번째 문장입니다." },
      });
    } else {
      const middle = Math.floor(text.length / 2);
      notify("item/agentMessage/delta", {
        itemId: "a",
        delta: text.slice(0, middle),
      });
      if (holding) await delay(30000);
      notify("item/agentMessage/delta", {
        itemId: "a",
        delta: text.slice(middle),
      });
      notify("item/completed", {
        item: { id: "a", type: "agentMessage", text },
      });
    }
    if (prompt.includes("__eof__")) process.exit(0);
    if (prompt.includes("__tool__")) {
      send({
        id: "approval",
        method: "item/commandExecution/requestApproval",
        params: { threadId, turnId },
      });
      continue;
    }
    if (prompt.includes("__failed__")) {
      notify("turn/completed", {
        turn: {
          id: turnId,
          status: "failed",
          error: { message: "model unavailable" },
        },
      });
    } else {
      await delay(20);
      notify("turn/completed", {
        turn: { id: turnId, status: "completed", items: [] },
      });
    }
  }
}
