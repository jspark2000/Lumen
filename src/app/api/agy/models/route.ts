import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { guardLocalRequest } from "@/lib/server-guard";
import { isValidModel } from "@/lib/preferences";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const rejected = guardLocalRequest(request, "Antigravity");
  if (rejected) return rejected;
  try {
    const { stdout } = await promisify(execFile)(process.env.AGY_BIN || "agy", ["models"], { timeout: 12000 });
    const models = stdout.split(/\r?\n/).flatMap(line => {
      const [id, name] = line.trim().split("\t");
      return id && name && isValidModel(id) ? [{ id, name, efforts: [] }] : [];
    });
    return Response.json({ models });
  } catch {
    return Response.json({ models: [] }, { status: 503 });
  }
}
