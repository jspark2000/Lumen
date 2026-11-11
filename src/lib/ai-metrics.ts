export type AIMetrics = {
  requestId: string;
  provider?: string;
  mode?: string;
  elapsedMs?: number;
  stages?: Record<string, number>;
  usage?: Record<string, number>;
  success?: boolean;
  cancelled?: boolean;
  cacheHit?: boolean;
};

export function requestTiming(request: Request) {
  const started = performance.now();
  const supplied = request.headers.get("x-lumen-request-id");
  const requestId = supplied && /^[a-zA-Z0-9-]{1,80}$/.test(supplied) ? supplied : crypto.randomUUID();
  const stages: Record<string, number> = {};
  return {
    requestId,
    mark(name: string) { stages[name] ??= Math.round(performance.now() - started); },
    snapshot() { return { requestId, stages: { ...stages }, elapsedMs: Math.round(performance.now() - started) }; },
  };
}
