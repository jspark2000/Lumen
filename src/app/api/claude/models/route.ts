import { guardLocalRequest } from "@/lib/server-guard";
import { REASONING_EFFORTS } from "@/lib/preferences";
import type { CodexModel } from "@/lib/types";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Claude Code has no local model cache. These aliases always resolve to the
// latest model of each tier, so the list does not go stale with new releases.
const MODELS: CodexModel[] = [
  { id: "fable", name: "Fable · 최고 성능", efforts: REASONING_EFFORTS },
  { id: "opus", name: "Opus", efforts: REASONING_EFFORTS },
  { id: "sonnet", name: "Sonnet · 균형", efforts: REASONING_EFFORTS },
  { id: "haiku", name: "Haiku · 빠르게", efforts: REASONING_EFFORTS },
];

export function GET(request: Request) {
  const rejected = guardLocalRequest(request, "Claude Code");
  if (rejected) return rejected;
  return Response.json({ models: MODELS, source: "aliases" });
}
