import { guardLocalRequest } from "@/lib/server-guard";
import { REASONING_EFFORTS } from "@/lib/preferences";
import type { CodexModel } from "@/lib/types";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Claude Code has no local model cache. The aliases always resolve to the
// latest model of each tier, so they never go stale. The pinned IDs below let
// users choose an exact version; add new releases here as they ship.
const MODELS: CodexModel[] = [
  { id: "fable", name: "Fable · 최고 성능 (최신)", efforts: REASONING_EFFORTS },
  { id: "opus", name: "Opus (최신)", efforts: REASONING_EFFORTS },
  { id: "sonnet", name: "Sonnet · 균형 (최신)", efforts: REASONING_EFFORTS },
  { id: "haiku", name: "Haiku · 빠르게 (최신)", efforts: REASONING_EFFORTS },
  { id: "claude-fable-5-2", name: "Fable 5.2", efforts: REASONING_EFFORTS },
  { id: "claude-opus-5-5", name: "Opus 5.5", efforts: REASONING_EFFORTS },
  { id: "claude-sonnet-5-5", name: "Sonnet 5.5", efforts: REASONING_EFFORTS },
  { id: "claude-haiku-5-5", name: "Haiku 5.5", efforts: REASONING_EFFORTS },
];

export function GET(request: Request) {
  const rejected = guardLocalRequest(request, "Claude Code");
  if (rejected) return rejected;
  return Response.json({ models: MODELS, source: "aliases" });
}
