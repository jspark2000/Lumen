import { requestTiming } from "@/lib/ai-metrics";
import { inputBudget, providerBudget } from "@/lib/ai-budget";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guardLocalRequest } from "@/lib/server-guard";
import { estimateTextTokens } from "@/lib/ai-context";
import { paperEvidenceTool, RETRIEVAL_LIMITS } from "@/lib/paper-retrieval";
import { aiState, assistantInstructions, buildPrompt, prepareAIRequest, retrievalInstructions } from "@/lib/ai-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const state = aiState;

// Only the app-server protocol fields used by this read-only integration.
type RpcMessage = {
  id?: number | string;
  method?: string;
  result?: { thread?: { id?: string }; turn?: { id?: string }; model?: string };
  error?: { message?: string };
  params?: {
    threadId?: string;
    turnId?: string;
    itemId?: string;
    callId?: string;
    tool?: string;
    namespace?: string | null;
    arguments?: unknown;
    tokenUsage?: { total?: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number; reasoningOutputTokens?: number } };
    delta?: string;
    willRetry?: boolean;
    error?: { message?: string };
    turn?: { id?: string; status?: string; error?: { message?: string } };
    item?: { id?: string; type?: string; text?: string };
  };
};

export async function POST(request: Request) {
  const timing = requestTiming(request);
  const rejected = guardLocalRequest(request);
  if (rejected) return rejected;
  const prepared = await prepareAIRequest(request, timing);
  if (prepared instanceof Response) {
    console.info("[Lumen AI result]", JSON.stringify({ ...timing.snapshot(), provider: "codex", success: false, status: prepared.status }));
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
  const prompt = buildPrompt(input, Boolean(retrieval), false);
  const instructions = retrieval ? retrievalInstructions : assistantInstructions;
  const budget = inputBudget(prompt, instructions, retrieval ? JSON.stringify(paperEvidenceTool) : "", Boolean(imageBuffer),
    providerBudget("codex", input.model || process.env.CODEX_MODEL));
  if (!budget.fits) return Response.json({ error: "모델 입력 한도를 초과할 것으로 예상됩니다. 더 큰 입력 한도를 설정하거나 질문 범위를 줄여 주세요.", code: "INPUT_BUDGET_EXCEEDED", budget }, { status: 413 });
  timing.mark("promptReadyMs");
  let usage: NonNullable<RpcMessage["params"]>["tokenUsage"];
  let resolvedModel = input.model || process.env.CODEX_MODEL;
  let toolAttempts = 0;
  console.info("[Lumen AI input]", JSON.stringify({
    requestId: timing.requestId,
    provider: "codex",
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
    directory = await mkdtemp(join(tmpdir(), "lumen-codex-"));
    if (imageBuffer)
      await writeFile(join(directory, `page.${imageExtension}`), imageBuffer, {
        mode: 0o600,
      });
  } catch {
    state.lumenCodexRequests--;
    if (directory)
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    return Response.json(
      { error: "Codex 요청을 준비할 수 없습니다." },
      { status: 500 },
    );
  }

  // A desktop shutdown can begin while the private directory is being created.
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
      if (process.platform !== "win32" && child.pid)
        process.kill(-child.pid, "SIGKILL");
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
        if (!finished)
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      const finish = async (error?: string) => {
        if (finished) return;
        const metrics = { provider: "codex", mode: input.mode, model: resolvedModel, retrieval: retrieval?.stats(), ...timing.snapshot(), cacheHit, budget,
          usage: usage?.total, success: !error, cancelled: request.signal.aborted };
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
          console.info("[Lumen AI result]", JSON.stringify({ ...timing.snapshot(), provider: "codex", mode: input.mode, success: false, cancelled: true, shutdown: true }));
          finished = true;
          stopProcess();
          try { controller.close(); } catch { /* The renderer may already be gone. */ }
        }
        await cleanup();
      };
      (state.lumenCodexShutdownHandlers ??= new Set()).add(shutdownHandler);
      if (documentId) send({ type: "document", id: documentId });
      const args = [
        "app-server",
        "--listen",
        "stdio://",
        "-c",
        'approval_policy="never"',
        "-c",
        'sandbox_mode="read-only"',
        "-c",
        "mcp_servers={}",
        "-c",
        "notify=[]",
        "-c",
        'web_search="disabled"',
        "-c",
        "features.shell_tool=false",
        "-c",
        "features.multi_agent=false",
        "-c",
        "features.apps=false",
        "-c",
        "features.plugins=false",
        "-c",
        "features.hooks=false",
        "-c",
        "features.browser_use=false",
        "-c",
        "features.code_mode=false",
        "-c",
        "features.memories=false",
      ];
      const model = input.model || process.env.CODEX_MODEL;
      if (model) args.push("-c", `model=${JSON.stringify(model)}`);
      if (input.reasoning)
        args.push("-c", `model_reasoning_effort="${input.reasoning}"`);
      child = spawn(
        /* turbopackIgnore: true */ process.env.CODEX_BIN || "codex",
        args,
        {
          cwd: directory,
          detached: process.platform !== "win32",
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      timing.mark("spawnedMs");
      let buffer = "";
      let answer = "";
      let stderr = "";
      let threadId = "";
      let turnId = "";
      let stage: "initialize" | "thread" | "turn" | "stream" = "initialize";
      const items = new Map<string, string>();
      const completedItems = new Set<string>();
      const maxOutput = 2 * 1024 * 1024;
      const rpc = (message: object) => {
        if (!finished) child!.stdin.write(JSON.stringify(message) + "\n");
      };
      const fail = (message = "") =>
        void finish(
          /login|auth|credential|401/i.test(message)
            ? "Codex 로그인이 필요합니다. 터미널에서 codex login을 실행해 주세요."
            : "Codex 요청에 실패했습니다. 로그인 상태, 모델 접근 권한과 사용 한도를 확인해 주세요. 최신 Codex CLI가 필요합니다.",
        );
      const publish = () => {
        const next = [...items.values()].filter(Boolean).join("\n\n");
        if (next.length > maxOutput || items.size > 256) {
          void finish("Codex 응답 크기를 초과했습니다.");
          return;
        }
        if (next === answer) return;
        // Deltas keep each network frame small. Completed items are authoritative
        // and can correct a partial message without duplicating the final text.
        if (next.startsWith(answer))
          send({ type: "delta", text: next.slice(answer.length) });
        else send({ type: "answer", text: next });
        answer = next;
      };
      const handleEvent = (line: string) => {
        if (finished || !line.trim()) return;
        let event: RpcMessage;
        try {
          event = JSON.parse(line);
        } catch {
          fail();
          return;
        }
        if (!event || typeof event !== "object") return;
        if (event.method && event.id !== undefined) {
          const params = event.params;
          if (event.method === "item/tool/call" && retrieval && params?.threadId === threadId && params.turnId === turnId &&
            params.tool === paperEvidenceTool.name && !params.namespace) {
            if (++toolAttempts > RETRIEVAL_LIMITS.rounds + 1) {
              void finish("추가 검색 한도를 초과했습니다. 질문 범위를 좁혀 다시 시도해 주세요.");
              return;
            }
            const result = retrieval.call(params.arguments);
            send({ type: "status", message: `관련 근거를 추가로 확인하고 있습니다 (${retrieval.stats().rounds}/${RETRIEVAL_LIMITS.rounds}).` });
            rpc({ id: event.id, result: { contentItems: [{ type: "inputText", text: JSON.stringify(result) }], success: true } });
            return;
          }
          // All other tools, approvals and credential requests remain disabled.
          rpc({
            id: event.id,
            error: { code: -32601, message: "Tools are disabled in Lumen." },
          });
          fail();
          return;
        }
        if (event.id !== undefined) {
          if (event.error) {
            fail(event.error.message);
            return;
          }
          if (event.id === 1 && stage === "initialize") {
            timing.mark("initializedMs");
            stage = "thread";
            rpc({ method: "initialized", params: {} });
            rpc({
              id: 2,
              method: "thread/start",
              params: {
                model,
                cwd: directory,
                serviceTier: input.fastMode ? "fast" : "default",
                approvalPolicy: "never",
                sandbox: "read-only",
                ephemeral: true,
                baseInstructions: retrieval ? retrievalInstructions : assistantInstructions,
                ...(retrieval ? { dynamicTools: [paperEvidenceTool] } : {}),
              },
            });
          } else if (event.id === 2 && stage === "thread") {
            resolvedModel = event.result?.model || resolvedModel;
            const id = event.result?.thread?.id;
            if (typeof id !== "string" || !id) {
              fail();
              return;
            }
            threadId = id;
            stage = "turn";
            rpc({
              id: 3,
              method: "turn/start",
              params: {
                threadId,
                effort: input.reasoning,
                input: [
                  { type: "text", text: prompt, text_elements: [] },
                  ...(imageBuffer
                    ? [
                        {
                          type: "localImage",
                          path: join(directory, `page.${imageExtension}`),
                        },
                      ]
                    : []),
                ],
              },
            });
          } else if (event.id === 3 && stage === "turn") {
            const id = event.result?.turn?.id;
            if (typeof id !== "string" || !id || (turnId && turnId !== id)) {
              fail();
              return;
            }
            turnId = id;
            stage = "stream";
          }
          return;
        }
        const params = event.params;
        if (!threadId || params?.threadId !== threadId) return;
        if (event.method === "thread/tokenUsage/updated" && params.turnId === turnId) {
          usage = params.tokenUsage;
          return;
        }
        if (event.method === "turn/started" && !turnId && params.turn?.id) {
          turnId = params.turn.id;
          send({ type: "status", message: "Codex가 논문을 읽고 있습니다." });
        }
        if (event.method === "turn/completed" && params.turn?.id === turnId) {
          if (params.turn.status === "completed") {
            // Success is a completed turn, never just EOF or item/completed.
            if (answer.trim()) send({ type: "answer", text: answer });
            void finish(
              answer.trim() ? undefined : "Codex가 답변을 반환하지 않았습니다.",
            );
          } else fail(params.turn.error?.message);
          return;
        }
        if (!turnId || params.turnId !== turnId) return;
        if (
          event.method === "item/agentMessage/delta" &&
          typeof params.itemId === "string" &&
          typeof params.delta === "string" &&
          !completedItems.has(params.itemId)
        ) {
          items.set(
            params.itemId,
            (items.get(params.itemId) || "") + params.delta,
          );
          publish();
        } else if (
          event.method === "item/completed" &&
          params.item?.type === "agentMessage" &&
          typeof params.item.id === "string" &&
          typeof params.item.text === "string"
        ) {
          items.set(params.item.id, params.item.text);
          completedItems.add(params.item.id);
          publish();
        } else if (event.method === "error" && !params.willRetry) {
          fail(params.error?.message);
        }
      };
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (data: string) => {
        buffer += data;
        if (buffer.length > maxOutput) {
          void finish("Codex 응답 크기를 초과했습니다.");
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
      child.on(
        "error",
        (error: NodeJS.ErrnoException) =>
          void finish(
            error.code === "ENOENT"
              ? "Codex CLI를 찾을 수 없습니다. npm install -g @openai/codex 후 서버를 다시 시작해 주세요."
              : "Codex를 실행할 수 없습니다.",
          ),
      );
      child.on("close", (code) => {
        if (buffer.trim()) handleEvent(buffer);
        if (finished) return;
        if (code !== 0)
          void finish(
            /login|auth|credential|401/i.test(stderr)
              ? "Codex 로그인이 필요합니다. 터미널에서 codex login을 실행해 주세요."
              : "Codex 실행에 실패했습니다. 최신 Codex CLI의 app-server 지원을 확인해 주세요.",
          );
        else void finish("Codex 연결이 중단되었습니다. 다시 시도해 주세요.");
      });
      const timeout = Number(process.env.CODEX_TIMEOUT_MS) || 180000;
      timer = setTimeout(
        () =>
          void finish("Codex 응답 시간이 초과되었습니다. 다시 시도해 주세요."),
        Math.min(Math.max(timeout, 10000), 600000),
      );
      abortHandler = () => void finish("요청이 취소되었습니다.");
      request.signal.addEventListener("abort", abortHandler, { once: true });
      if (request.signal.aborted) {
        void finish("요청이 취소되었습니다.");
        return;
      }
      send({ type: "status", message: "로컬 Codex에 연결하고 있습니다." });
      rpc({
        id: 1,
        method: "initialize",
        params: {
          clientInfo: {
            name: "lumen_paper_reader",
            title: "Lumen",
            version: "0.1.0",
          },
          capabilities: { experimentalApi: Boolean(retrieval) },
        },
      });
    },
    async cancel() {
      if (finished) return;
      console.info("[Lumen AI result]", JSON.stringify({ ...timing.snapshot(), provider: "codex", mode: input.mode, success: false, cancelled: true }));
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
