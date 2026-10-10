import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { askCodex } from "../src/lib/ai-client";
import { browserPerformancePolicy } from "../src/lib/performance";
import type { AIRequest } from "../src/lib/types";

const payload: AIRequest = {
  mode: "chat",
  title: "Test",
  page: 1,
  pageText: "Paper text",
  context: "",
};

async function withStream(
  run: (stream: {
    send: (event: object) => void;
    bytes: (bytes: Uint8Array) => void;
    close: () => void;
    cancelled: () => boolean;
  }) => Promise<void>,
) {
  const originalFetch = globalThis.fetch;
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
    cancel() {
      cancelled = true;
    },
  });
  globalThis.fetch = async () => new Response(body);
  try {
    await run({
      send: (event) =>
        controller.enqueue(
          new TextEncoder().encode(JSON.stringify(event) + "\n"),
        ),
      bytes: (bytes) => controller.enqueue(bytes),
      close: () => controller.close(),
      cancelled: () => cancelled,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("client displays real deltas while the stream remains open and flushes the final batch", async () => {
  await withStream(async ({ send, cancelled }) => {
    const updates: string[] = [];
    const pending = askCodex(payload, new AbortController().signal, (text) =>
      updates.push(text),
    );
    send({ type: "delta", text: "첫 문장" });
    await delay(5);
    assert.deepEqual(updates, ["첫 문장"]);
    send({ type: "delta", text: "입니다." });
    send({ type: "delta", text: " 이어지는 문장" });
    await delay(browserPerformancePolicy().streamInterval + 25);
    assert.equal(updates.at(-1), "첫 문장입니다. 이어지는 문장");
    assert.equal(cancelled(), false);
    send({ type: "delta", text: "입니다." });
    send({ type: "done" });
    assert.equal(await pending, "첫 문장입니다. 이어지는 문장입니다.");
    assert.equal(updates.at(-1), "첫 문장입니다. 이어지는 문장입니다.");
    assert.equal(cancelled(), true);
  });
});

test("split UTF-8 characters and fragmented JSON lines are decoded without corrupting Korean", async () => {
  await withStream(async ({ bytes, close }) => {
    const updates: string[] = [];
    const pending = askCodex(payload, new AbortController().signal, (text) =>
      updates.push(text),
    );
    const encoded = new TextEncoder().encode(
      JSON.stringify({ type: "delta", text: "한국어 수식 $x^2$" }) +
        "\n" +
        JSON.stringify({ type: "done" }),
    );
    for (const byte of encoded) bytes(Uint8Array.of(byte));
    close();
    assert.equal(await pending, "한국어 수식 $x^2$");
    assert.equal(updates.at(-1), "한국어 수식 $x^2$");
  });
});

test("authoritative answer snapshots replace deltas without duplicating the completed response", async () => {
  await withStream(async ({ send }) => {
    const updates: string[] = [];
    const pending = askCodex(payload, new AbortController().signal, (text) =>
      updates.push(text),
    );
    send({ type: "delta", text: "부분 문장" });
    send({ type: "answer", text: "교정된 완문입니다." });
    send({ type: "answer", text: "교정된 완문입니다." });
    send({ type: "done" });
    assert.equal(await pending, "교정된 완문입니다.");
    assert.deepEqual(updates, ["부분 문장", "교정된 완문입니다."]);
  });
});

test("stream errors and EOF preserve partial display but never resolve as complete", async () => {
  for (const explicitError of [true, false]) {
    await withStream(async ({ send, close }) => {
      const updates: string[] = [];
      const pending = askCodex(payload, new AbortController().signal, (text) =>
        updates.push(text),
      );
      send({ type: "delta", text: "지금까지 생성된 답변" });
      if (explicitError)
        send({ type: "error", message: "사용 한도를 확인해 주세요." });
      else close();
      await assert.rejects(
        pending,
        explicitError ? /사용 한도/ : /연결이 중단/,
      );
      assert.equal(updates.at(-1), "지금까지 생성된 답변");
    });
  }
});

test("abort cancels the reader and prevents queued Markdown updates", async () => {
  await withStream(async ({ send, cancelled }) => {
    const abort = new AbortController();
    const updates: string[] = [];
    const pending = askCodex(payload, abort.signal, (text) =>
      updates.push(text),
    );
    send({ type: "delta", text: "첫 문장" });
    await delay(5);
    send({ type: "delta", text: "중단 후 표시되면 안 됩니다." });
    await delay(5);
    abort.abort();
    await assert.rejects(pending, { name: "AbortError" });
    await delay(browserPerformancePolicy().streamInterval + 25);
    assert.deepEqual(updates, ["첫 문장"]);
    assert.equal(cancelled(), true);
  });
});
