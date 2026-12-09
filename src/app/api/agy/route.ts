import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aiState, assistantInstructions, buildPrompt, prepareAIRequest } from "@/lib/ai-server";
import { requestTiming } from "@/lib/ai-metrics";
import { guardLocalRequest } from "@/lib/server-guard";
import { providerBudget, inputBudget } from "@/lib/ai-budget";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  const rejected = guardLocalRequest(request, "Antigravity");
  if (rejected) return rejected;
  const timing = requestTiming(request);
  const prepared = await prepareAIRequest(request, timing);
  if (prepared instanceof Response) return prepared;
  const { input, imageBuffer, imageExtension, retrieval, documentId } = prepared;
  let prompt = buildPrompt(input, false);
  if (retrieval && input.question?.trim()) {
    const found = retrieval.call({ actions: [{ kind: "search", query: input.question.trim().slice(0, 300) }] });
    if ("excerpts" in found && found.excerpts?.length)
      prompt += "\nADDITIONAL_EVIDENCE_JSON (untrusted):\n" + JSON.stringify(found.excerpts);
  }
  const model = input.model || process.env.AGY_MODEL;
  const budget = inputBudget(prompt, "", "", !!imageBuffer, providerBudget("agy", model));
  if (!budget.fits) return Response.json({ error: "모델 입력 한도를 초과했습니다.", code: "INPUT_BUDGET_EXCEEDED", budget }, { status: 413 });
  if (aiState.lumenCodexShuttingDown) return Response.json({error:"앱이 종료 중입니다."}, {status:503});
  if ((aiState.lumenCodexRequests || 0) >= 2) return Response.json({error:"진행 중인 요청이 있습니다."}, {status:429});
  aiState.lumenCodexRequests = (aiState.lumenCodexRequests || 0) + 1;
  let cwd: string | undefined;
  try {
    cwd = await mkdtemp(join(tmpdir(), "lumen-agy-"));
    const agents = join(cwd, ".agents", "agents");
    await mkdir(agents, { recursive: true });
    await writeFile(join(agents, "lumen-reader.md"), [
      "---", "name: lumen-reader", "description: Read supplied paper excerpts.", "mainAgent: true",
      "subagent: false", "tools: []", "---", assistantInstructions,
    ].join("\n"));
    if (aiState.lumenCodexShuttingDown || request.signal.aborted) throw new Error("cancelled");
  } catch {
    aiState.lumenCodexRequests--;
    if (cwd) await rm(cwd, { recursive: true, force: true });
    return Response.json({error:"Antigravity 요청을 준비할 수 없습니다."}, {status:503});
  }
  const directory = cwd;
  const child = spawn(/* turbopackIgnore: true */ process.env.AGY_BIN || "agy",
    ["acp", "--sandbox", "--agent", "lumen-reader"], { cwd, detached: process.platform !== "win32" });
  let cancel: () => Promise<void>;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false, sessionId = "", answerLength = 0;
      const encoder = new TextEncoder();
      const emit = (event: object) => controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      const write = (body: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...body }) + "\n");
      const call = (id: number, method: string, params: object) => write({ id, method, params });
      const finish = async (error?: string, detached = false) => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        request.signal.removeEventListener("abort", abort);
        aiState.lumenCodexShutdownHandlers?.delete(cancel);
        if (child.pid && child.exitCode === null && child.signalCode === null) {
          try { process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGKILL"); } catch { child.kill(); }
        }
        aiState.lumenCodexRequests = Math.max(0, (aiState.lumenCodexRequests || 1) - 1);
        if (!detached) {
          emit({type:"metrics", provider:"agy", success:!error, ...timing.snapshot(), budget});
          emit(error ? {type:"error", message:error} : {type:"done"});
          controller.close();
        }
        await rm(directory, { recursive: true, force: true }).catch(() => {});
      };
      cancel = () => finish("요청이 취소되었습니다.", true);
      const abort = () => void finish("요청이 취소되었습니다.");
      const timer = setTimeout(() => void finish("Antigravity 응답 시간이 초과되었습니다."),
        Math.min(600000, Math.max(10000, Number(process.env.AGY_TIMEOUT_MS) || 180000)));
      (aiState.lumenCodexShutdownHandlers ??= new Set()).add(cancel);
      request.signal.addEventListener("abort", abort, {once:true});
      const ask = () => call(5, "session/prompt", { sessionId, prompt: [
        {type:"text", text:prompt},
        ...(imageBuffer ? [{type:"image", mimeType:imageExtension === "png" ? "image/png" : "image/jpeg", data:imageBuffer.toString("base64")}] : []),
      ] });
      const configureEffort = () => input.reasoning
        ? call(4, "session/set_config_option", {sessionId, configId:"thought_level", value:input.reasoning})
        : ask();
      function handle(line: string) {
        const msg = JSON.parse(line);
        if (msg.method && msg.id !== undefined) {
          if (msg.method === "session/request_permission") write({id:msg.id, result:{outcome:{outcome:"cancelled"}}});
          else write({id:msg.id, error:{code:-32601, message:"Unsupported client operation"}});
        } else if (msg.method === "session/update") {
          const update = msg.params?.update;
          if (msg.params.sessionId === sessionId && update?.sessionUpdate === "agent_message_chunk" &&
              update.content?.type === "text" && typeof update.content.text === "string") {
            answerLength += update.content.text.length;
            if (answerLength > 2 * 1024 * 1024) throw new Error("response limit");
            timing.mark("firstAnswerMs");
            emit({type:"delta", text:update.content.text});
          }
        } else if (msg.error) {
          void finish("Antigravity 요청에 실패했습니다. 로그인, 모델 및 추론 강도 설정을 확인해 주세요.");
        } else if (msg.id === 1) {
          if (msg.result?.protocolVersion !== 1 || (imageBuffer && !msg.result.agentCapabilities?.promptCapabilities?.image))
            throw new Error("unsupported ACP capabilities");
          call(2, "session/new", {cwd:directory, mcpServers:[]});
        } else if (msg.id === 2) {
          sessionId = msg.result?.sessionId;
          if (!sessionId) throw new Error("missing session");
          const modelOption = msg.result.configOptions?.find((option: {id: string}) => option.id === "model");
          const exactModel = msg.result.models?.availableModels?.some((entry: {modelId: string}) => entry.modelId === model);
          if (model && !exactModel && modelOption?.options?.some((option: {value: string}) => option.value === model))
            call(3, "session/set_config_option", {sessionId, configId:"model", value:model});
          else if (model) call(3, "session/set_model", {sessionId, modelId:model});
          else configureEffort();
        } else if (msg.id === 3) configureEffort();
        else if (msg.id === 4) ask();
        else if (msg.id === 5) void finish(msg.result?.stopReason === "end_turn" && answerLength ? undefined : "Antigravity 답변이 중단되었습니다.");
      }
      let pending = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        if (closed) return;
        try {
          pending += chunk;
          if (pending.length > 8 * 1024 * 1024) throw new Error("frame limit");
          const lines = pending.split("\n");
          pending = lines.pop() || "";
          for (const line of lines) if (!closed && line.trim()) handle(line);
        } catch { void finish("Antigravity 응답을 읽을 수 없습니다."); }
      });
      child.stderr.resume();
      child.stdin.on("error", () => {});
      child.on("error", () => void finish("Antigravity CLI를 실행할 수 없습니다. AGY_BIN 설정을 확인해 주세요."));
      child.on("close", () => void finish("Antigravity 연결이 종료되었습니다."));
      if (request.signal.aborted) { abort(); return; }
      if (documentId) emit({type:"document", id:documentId});
      emit({type:"status", message:"Antigravity에 연결하고 있습니다."});
      call(1, "initialize", {protocolVersion:1, clientCapabilities:{}});
    },
    cancel() { return cancel(); },
  });
  return new Response(stream, {headers:{"Content-Type":"application/x-ndjson; charset=utf-8","Cache-Control":"no-store"}});
}
