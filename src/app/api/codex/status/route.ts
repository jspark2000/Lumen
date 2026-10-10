import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { guardLocalRequest } from "@/lib/server-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const run = promisify(execFile);

export async function GET(request: Request) {
  const rejected = guardLocalRequest(request);
  if (rejected) return rejected;
  const binary = process.env.CODEX_BIN || "codex";
  try {
    const [version, login] = await Promise.allSettled([
      run(binary, ["--version"], { timeout: 8000, maxBuffer: 16384 }),
      run(binary, ["login", "status"], { timeout: 8000, maxBuffer: 16384 }),
    ]);
    const installed = version.status === "fulfilled";
    const authenticated = installed && login.status === "fulfilled";
    return Response.json(
      {
        installed,
        authenticated,
        version: installed ? version.value.stdout.trim() : undefined,
        model: process.env.CODEX_MODEL || "Codex default",
        message: !installed
          ? "Codex CLI를 설치하고 서버를 다시 시작해 주세요."
          : !authenticated
            ? "터미널에서 codex login을 실행해 주세요."
            : "로컬 Codex가 연결되었습니다.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({
      installed: false,
      authenticated: false,
      message: "Codex 연결 상태를 확인할 수 없습니다.",
    });
  }
}
