import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { guardLocalRequest } from "@/lib/server-guard";
import { REASONING_EFFORTS } from "@/lib/preferences";
import type { CodexModel, ReasoningEffort } from "@/lib/types";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const rejected = guardLocalRequest(request);
  if (rejected) return rejected;
  try {
    // Only expose picker metadata, never cache identity or authentication data.
    const cache = JSON.parse(
      await readFile(
        join(
          process.env.CODEX_HOME || join(homedir(), ".codex"),
          "models_cache.json",
        ),
        "utf8",
      ),
    );
    const models: CodexModel[] = Array.isArray(cache.models)
      ? cache.models
          .filter(
            (m: Record<string, unknown>) =>
              m.visibility === "list" &&
              typeof m.slug === "string" &&
              /^[a-zA-Z0-9._:/-]{1,100}$/.test(m.slug),
          )
          .map(
            (m: {
              slug: string;
              display_name?: string;
              supported_reasoning_levels?: { effort: string }[];
            }) => ({
              id: m.slug,
              name:
                typeof m.display_name === "string" ? m.display_name : m.slug,
              efforts: (m.supported_reasoning_levels || [])
                .map((e) => e.effort)
                .filter((e): e is ReasoningEffort =>
                  REASONING_EFFORTS.includes(e as ReasoningEffort),
                ),
            }),
          )
      : [];
    return Response.json({ models, source: "local-cache" });
  } catch {
    return Response.json({ models: [], source: "unavailable" });
  }
}
