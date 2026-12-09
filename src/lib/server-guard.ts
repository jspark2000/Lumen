export function guardLocalRequest(
  request: Request,
  service: "Codex" | "Antigravity" | "Claude Code" | "Zotero" | "Mendeley" = "Codex",
): Response | null {
  const host = request.headers.get("host") || new URL(request.url).host;
  let hostname: string;
  try {
    hostname = new URL(`http://${host}`).hostname;
  } catch {
    return Response.json(
      { error: "유효하지 않은 요청입니다." },
      { status: 400 },
    );
  }
  if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
    return Response.json(
      { error: `로컬 주소에서만 ${service}에 연결할 수 있습니다.` },
      { status: 403 },
    );
  }
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json(
      { error: "다른 사이트의 요청은 허용되지 않습니다." },
      { status: 403 },
    );
  }
  if (origin) {
    try {
      if (new URL(origin).host !== host)
        return Response.json(
          { error: "요청 출처가 일치하지 않습니다." },
          { status: 403 },
        );
    } catch {
      return Response.json(
        { error: "유효하지 않은 요청 출처입니다." },
        { status: 403 },
      );
    }
  }
  return null;
}

export async function readBoundedJson(
  request: Request,
  limit = 10 * 1024 * 1024,
): Promise<unknown> {
  if (!request.headers.get("content-type")?.includes("application/json"))
    throw new Error("JSON 요청이 필요합니다.");
  if (Number(request.headers.get("content-length")) > limit)
    throw new Error("요청이 너무 큽니다.");
  if (!request.body) throw new Error("요청이 비어 있습니다.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("요청이 너무 큽니다.");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    await reader.cancel().catch(() => {});
  }
}
