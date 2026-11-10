import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { guardLocalRequest } from "@/lib/server-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const run = promisify(execFile);

export async function GET(request: Request) {
  const rejected = guardLocalRequest(request, "Claude Code");
  if (rejected) return rejected;
  const binary = process.env.CLAUDE_BIN || "claude";
  try {
    const [version, login] = await Promise.allSettled([
      run(binary, ["--version"], { timeout: 8000, maxBuffer: 16384 }),
      run(binary, ["auth", "status", "--json"], { timeout: 8000, maxBuffer: 65536 }),
    ]);
    const installed = version.status === "fulfilled";
    let authenticated = false;
    if (installed && login.status === "fulfilled") {
      // Only the login flag is read; account details never leave the server.
      try {
        authenticated = JSON.parse(login.value.stdout).loggedIn === true;
      } catch {
        authenticated = false;
      }
    }
    return Response.json(
      {
        installed,
        authenticated,
        version: installed ? version.value.stdout.trim() : undefined,
        model: process.env.CLAUDE_MODEL || "Claude default",
        message: !installed
          ? "Claude Code CLI를 설치하고 서버를 다시 시작해 주세요."
          : !authenticated
            ? "터미널에서 claude auth login을 실행해 주세요."
            : "로컬 Claude Code가 연결되었습니다.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({
      installed: false,
      authenticated: false,
      message: "Claude Code 연결 상태를 확인할 수 없습니다.",
    });
  }
}
