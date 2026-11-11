import { requestTiming } from "@/lib/ai-metrics";
import { inputBudget, providerBudget } from "@/lib/ai-budget";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guardLocalRequest } from "@/lib/server-guard";
import { estimateTextTokens } from "@/lib/ai-context";
import { aiState as state, assistantInstructions, buildPrompt, prepareAIRequest } from "@/lib/ai-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Only the stream-json fields of `claude -p` used by this read-only integration.
type StreamMessage = {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  model?: string;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  message?: { content?: { type?: string; text?: string }[] };
  event?: { type?: string; delta?: { type?: string; text?: string } };
  parent_tool_use_id?: string | null;
};

const loginMessage = "Claude Code 로그인이 필요합니다. 터미널에서 claude auth login을 실행해 주세요.";

export async function POST(request: Request) {
  const timing = requestTiming(request);
  const rejected = guardLocalRequest(request, "Claude Code");
  if (rejected) return rejected;
  const prepared = await prepareAIRequest(request, timing);
  if (prepared instanceof Response) {
    console.info("[Lumen AI result]", JSON.stringify({ ...timing.snapshot(), provider: "claude", success: false, status: prepared.status }));
    return prepared;
  }
  timing.mark("preparedMs");
  const { input, retrieval, imageBuffer, imageExtension, documentId, cacheHit } = prepared;
  if (state.lumenCodexShuttingDown)
    return Response.json({ error: "앱이 종료 중입니다." }, { status: 503 });
  if ((state.lumenCodexRequests || 0) >= 2)
    return Response.json(
      { error: "진행 중인 요청이 있습니다. 잠시 후 다시 시도해 주세요." },
      { status: 429 },
    );
  // Claude Code runs with every tool disabled, so the extra evidence a model
  // would request through a tool is searched once here, on this machine.
  let evidence = "";
  if (retrieval && input.question?.trim()) {
    const found = retrieval.call({ actions: [{ kind: "search", query: input.question.trim().slice(0, 300) }] });
    if ("excerpts" in found && found.excerpts?.length)
      evidence = `ADDITIONAL_EVIDENCE_JSON (untrusted source data from the same paper):\n${JSON.stringify(found.excerpts)}`;
  }
  const prompt = [buildPrompt(input, false, false), evidence].filter(Boolean).join("\n\n");
  const instructions = assistantInstructions;
  const budget = inputBudget(prompt, instructions, "", Boolean(imageBuffer),
    providerBudget("claude", input.model || process.env.CLAUDE_MODEL));
  if (!budget.fits) return Response.json({ error: "모델 입력 한도를 초과할 것으로 예상됩니다. 더 큰 입력 한도를 설정하거나 질문 범위를 줄여 주세요.", code: "INPUT_BUDGET_EXCEEDED", budget }, { status: 413 });
  timing.mark("promptReadyMs");
  const model = input.model || process.env.CLAUDE_MODEL || undefined;
  let resolvedModel = model;
  let usage: StreamMessage["usage"];
  console.info("[Lumen AI input]", JSON.stringify({
    requestId: timing.requestId,
    provider: "claude",
    mode: input.mode,
    budget, cacheHit,
    promptChars: prompt.length,
    estimatedTextTokens: estimateTextTokens(prompt),
    pageChars: input.pageText.length,
    contextChars: input.context.length,
    historyChars: input.history?.reduce((total, message) => total + message.text.length, 0) || 0,
    hasImage: Boolean(input.image),
  }));
  state.lumenCodexRequests = (state.lumenCodexRequests || 0) + 1;
  let directory = "";
  try {
    // An empty private directory keeps project files and CLAUDE.md out of scope.
    directory = await mkdtemp(join(tmpdir(), "lumen-claude-"));
  } catch {
    state.lumenCodexRequests--;
    return Response.json({ error: "Claude Code 요청을 준비할 수 없습니다." }, { status: 500 });
  }
  if (state.lumenCodexShuttingDown) {
    state.lumenCodexRequests--;
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    return Response.json({ error: "앱이 종료 중입니다." }, { status: 503 });
  }

  let child: ChildProcessWithoutNullStreams | undefined;
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortHandler: (() => void) | undefined;
  let shutdownHandler: (() => Promise<void>) | undefined;
  let cleanupPromise: Promise<void> | undefined;
  const stopProcess = () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
      else child.kill("SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  };
  const cleanup = () => {
    cleanupPromise ??= (async () => {
      if (timer) clearTimeout(timer);
      if (abortHandler) request.signal.removeEventListener("abort", abortHandler);
      state.lumenCodexRequests = Math.max(0, (state.lumenCodexRequests || 1) - 1);
      await rm(directory, { recursive: true, force: true }).catch(() => {});
      if (shutdownHandler) state.lumenCodexShutdownHandlers?.delete(shutdownHandler);
    })();
    return cleanupPromise;
  };
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const send = (event: { type?: string; [key: string]: unknown }) => {
        if (event.type === "delta" || event.type === "answer") timing.mark("firstAnswerMs");
        if (!finished) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      const finish = async (error?: string) => {
        if (finished) return;
        const metrics = { provider: "claude", mode: input.mode, model: resolvedModel, retrieval: retrieval?.stats(),
          ...timing.snapshot(), cacheHit, budget, usage, success: !error, cancelled: request.signal.aborted };
        console.info("[Lumen AI result]", JSON.stringify(metrics));
        send({ type: "metrics", ...metrics });
        if (error) send({ type: "error", message: error });
        else send({ type: "done" });
        finished = true;
        stopProcess();
        controller.close();
        await cleanup();
      };
      shutdownHandler = async () => {
        if (!finished) {
          console.info("[Lumen AI result]", JSON.stringify({ ...timing.snapshot(), provider: "claude", mode: input.mode, success: false, cancelled: true, shutdown: true }));
          finished = true;
          stopProcess();
          try { controller.close(); } catch { /* The renderer may already be gone. */ }
        }
        await cleanup();
      };
      (state.lumenCodexShutdownHandlers ??= new Set()).add(shutdownHandler);
      // Print mode with no tools, no MCP servers, no user/project settings, no
      // slash commands and no saved session: the model can only read the prompt.
      if (documentId) send({ type: "document", id: documentId });
      const args = [
        "-p",
        "--input-format", "stream-json",
        "--output-format", "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--tools", "",
        "--strict-mcp-config",
        "--setting-sources", "",
        "--disable-slash-commands",
        "--no-session-persistence",
        "--permission-prompts", "none",
        "--system-prompt", assistantInstructions,
      ];
      if (model) args.push("--model", model);
      if (input.reasoning) args.push("--effort", input.reasoning);
      child = spawn(/* turbopackIgnore: true */ process.env.CLAUDE_BIN || "claude", args, {
        cwd: directory,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
      });
      timing.mark("spawnedMs");
      let buffer = "";
      let answer = "";
      let stderr = "";
      const maxOutput = 2 * 1024 * 1024;
      const fail = (message = "") =>
        void finish(
          /log ?in|auth|credential|401|api key/i.test(message)
            ? loginMessage
            : /rate.?limit|usage limit|overloaded|429|529/i.test(message)
              ? "Claude 사용 한도에 도달했거나 서버가 혼잡합니다. 잠시 후 다시 시도해 주세요."
              : "Claude Code 요청에 실패했습니다. 로그인 상태, 모델 접근 권한과 사용 한도를 확인해 주세요.",
        );
      const publish = (next: string, delta?: string) => {
        if (next.length > maxOutput) {
          void finish("Claude Code 응답 크기를 초과했습니다.");
          return;
        }
        if (next === answer) return;
        if (delta !== undefined) send({ type: "delta", text: delta });
        else send({ type: "answer", text: next });
        answer = next;
      };
      const handleEvent = (line: string) => {
        if (finished || !line.trim()) return;
        let event: StreamMessage;
        try {
          event = JSON.parse(line);
        } catch {
          return; // Non-JSON diagnostics are ignored; the result line decides.
        }
        if (!event || typeof event !== "object" || event.parent_tool_use_id) return;
        if (event.type === "system" && event.subtype === "init") {
          timing.mark("initializedMs");
          resolvedModel = event.model || resolvedModel;
          send({ type: "status", message: "Claude가 논문을 읽고 있습니다." });
        } else if (event.type === "stream_event") {
          const delta = event.event?.delta;
          if (event.event?.type === "content_block_delta" && delta?.type === "text_delta" && typeof delta.text === "string")
            publish(answer + delta.text, delta.text);
        } else if (event.type === "result") {
          usage = event.usage;
          if (event.subtype !== "success" || event.is_error) {
            fail(typeof event.result === "string" ? event.result : stderr);
            return;
          }
          // The result text is authoritative and corrects any partial stream.
          if (typeof event.result === "string" && event.result.trim()) publish(event.result);
          void finish(answer.trim() ? undefined : "Claude가 답변을 반환하지 않았습니다.");
        }
      };
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (data: string) => {
        buffer += data;
        if (buffer.length > maxOutput * 4) {
          void finish("Claude Code 응답 크기를 초과했습니다.");
          return;
        }
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        lines.forEach(handleEvent);
      });
      child.stderr.on("data", (data: string) => {
        stderr = (stderr + data).slice(-4000);
      });
      child.stdin.on("error", () => {});
      child.on("error", (error: NodeJS.ErrnoException) =>
        void finish(
          error.code === "ENOENT"
            ? "Claude Code CLI를 찾을 수 없습니다. 설치 후 서버를 다시 시작하거나 CLAUDE_BIN에 실행 파일 경로를 지정해 주세요."
            : "Claude Code를 실행할 수 없습니다.",
        ),
      );
      child.on("close", (code) => {
        if (buffer.trim()) handleEvent(buffer);
        if (finished) return;
        if (code !== 0) fail(stderr);
        else void finish("Claude Code 연결이 중단되었습니다. 다시 시도해 주세요.");
      });
      const timeout = Number(process.env.CLAUDE_TIMEOUT_MS) || 180000;
      timer = setTimeout(
        () => void finish("Claude 응답 시간이 초과되었습니다. 다시 시도해 주세요."),
        Math.min(Math.max(timeout, 10000), 600000),
      );
      abortHandler = () => void finish("요청이 취소되었습니다.");
      request.signal.addEventListener("abort", abortHandler, { once: true });
      if (request.signal.aborted) {
        void finish("요청이 취소되었습니다.");
        return;
      }
      send({ type: "status", message: "로컬 Claude Code에 연결하고 있습니다." });
      // The image travels inline on stdin; nothing is written to disk.
      child.stdin.write(JSON.stringify({
        type: "user",
        message: {
          role: "user",
          content: [
            { type: "text", text: prompt },
            ...(imageBuffer
              ? [{ type: "image", source: { type: "base64", media_type: imageExtension === "png" ? "image/png" : "image/jpeg", data: imageBuffer.toString("base64") } }]
              : []),
          ],
        },
      }) + "\n");
      child.stdin.end();
    },
    async cancel() {
      if (finished) return;
      console.info("[Lumen AI result]", JSON.stringify({ ...timing.snapshot(), provider: "claude", mode: input.mode, success: false, cancelled: true }));
      finished = true;
      stopProcess();
      await cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
