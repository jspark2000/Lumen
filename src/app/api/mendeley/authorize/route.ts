import { guardLocalRequest } from "@/lib/server-guard";
import { mendeleyAuthorizeUrl, mendeleyErrorResponse } from "@/lib/mendeley-server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const rejected = guardLocalRequest(request, "Mendeley");
  if (rejected) return rejected;
  try {
    return Response.json({ url: await mendeleyAuthorizeUrl(request) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return mendeleyErrorResponse(error);
  }
}
