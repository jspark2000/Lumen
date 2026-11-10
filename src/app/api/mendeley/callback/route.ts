import { MendeleyError, mendeleyCallback } from "@/lib/mendeley-server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function page(title: string, message: string, status: number) {
  return new Response(
    `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lumen · Mendeley</title>` +
      `<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f1f2f3;color:#1f2126">` +
      `<main style="max-width:420px;padding:32px;text-align:center"><h1 style="font-size:18px;margin:0 0 12px">${escape(title)}</h1><p style="font-size:14px;line-height:1.7;color:#50535a;margin:0">${escape(message)}</p></main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}

// Mendeley sends the browser here after login, so this is a cross-site
// navigation by design. The one-time state value issued by this server is
// what proves the request belongs to a login started in Lumen.
export async function GET(request: Request) {
  const host = request.headers.get("host") || "";
  let hostname = "";
  try {
    hostname = new URL(`http://${host}`).hostname;
  } catch {}
  if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname))
    return page("연결할 수 없습니다", "로컬 주소에서만 Mendeley에 연결할 수 있습니다.", 403);
  try {
    await mendeleyCallback(request);
    return page("Mendeley에 연결되었습니다", "이 창을 닫고 Lumen으로 돌아가세요.", 200);
  } catch (error) {
    const safe = error instanceof MendeleyError ? error : new MendeleyError("unavailable", "Mendeley 연결에 실패했습니다. 다시 시도해 주세요.", 502);
    return page("Mendeley 연결 실패", safe.message, safe.status);
  }
}
