import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { guardLocalRequest } from "@/lib/server-guard";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const rejected = guardLocalRequest(request, "Antigravity");
  if (rejected) return rejected;
  const run = (args: string[]) => promisify(execFile)(process.env.AGY_BIN || "agy", args, { timeout: 12000 });
  const [version, account] = await Promise.allSettled([run(["--version"]), run(["usage", "--json"])]);
  const installed = version.status === "fulfilled";
  const authenticated = installed && account.status === "fulfilled";
  return Response.json({ installed, authenticated, model: process.env.AGY_MODEL || "Antigravity default",
    version: version.status === "fulfilled" ? version.value.stdout.trim() : undefined,
    message: !installed ? "Antigravity CLI를 설치하거나 AGY_BIN을 지정해 주세요." :
      authenticated ? "로컬 Antigravity가 연결되었습니다." : "터미널에서 agy를 실행해 로그인 및 연결을 확인해 주세요.",
  }, { headers: { "Cache-Control": "no-store" } });
}
