import { guardLocalRequest } from "@/lib/server-guard";
import { mendeleyDisconnect, mendeleyErrorResponse } from "@/lib/mendeley-server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const rejected = guardLocalRequest(request, "Mendeley");
  if (rejected) return rejected;
  try {
    await mendeleyDisconnect();
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return mendeleyErrorResponse(error);
  }
}
