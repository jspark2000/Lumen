import { guardLocalRequest, readBoundedJson } from "@/lib/server-guard";
import { mendeleyConfigure, mendeleyErrorResponse } from "@/lib/mendeley-server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const rejected = guardLocalRequest(request, "Mendeley");
  if (rejected) return rejected;
  try {
    await mendeleyConfigure(await readBoundedJson(request, 4096).catch(() => null));
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return mendeleyErrorResponse(error);
  }
}
