import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { guardLocalRequest } from "@/lib/server-guard";
import { groupAgyModels } from "@/lib/agy-models";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const rejected = guardLocalRequest(request, "Antigravity");
  if (rejected) return rejected;
  try {
    const { stdout } = await promisify(execFile)(process.env.AGY_BIN || "agy", ["models"], { timeout: 12000 });
    return Response.json({ models: groupAgyModels(stdout) });
  } catch {
    return Response.json({ models: [] }, { status: 503 });
  }
}
