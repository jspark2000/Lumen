import { guardLocalRequest } from "@/lib/server-guard";
import { zoteroItems, zoteroErrorResponse } from "@/lib/zotero-server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const rejected = guardLocalRequest(request, "Zotero");
  if (rejected) return rejected;
  try {
    return Response.json(await zoteroItems(request), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return zoteroErrorResponse(error);
  }
}
