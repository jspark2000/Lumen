import { guardLocalRequest } from "@/lib/server-guard";
import { zoteroPdf, zoteroErrorResponse } from "@/lib/zotero-server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function respond(request: Request, head: boolean) {
  const rejected = guardLocalRequest(request, "Zotero");
  if (rejected)
    return head ? new Response(null, { status: rejected.status }) : rejected;
  try {
    return await zoteroPdf(request, head);
  } catch (error) {
    const response = zoteroErrorResponse(error);
    return head
      ? new Response(null, {
          status: response.status,
          headers: response.headers,
        })
      : response;
  }
}
export function GET(request: Request) {
  return respond(request, false);
}
export function HEAD(request: Request) {
  return respond(request, true);
}
