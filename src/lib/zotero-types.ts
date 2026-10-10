export type ZoteroLibrary = { id: string; name: string };
export type ZoteroPdf = {
  key: string;
  library: string;
  serverId?: string;
  title: string;
  name: string;
};
export type ZoteroLibraries = {
  libraries: ZoteroLibrary[];
  serverId?: string;
};
export type ZoteroPage = {
  items: ZoteroPdf[];
  start: number;
  nextStart: number | null;
  serverId?: string;
};

export const ZOTERO_KEY = /^[A-Z0-9]{8}$/;
export const ZOTERO_LIBRARY = /^(user|group:[1-9]\d{0,15})$/;
export const ZOTERO_SERVER_ID = /^[a-zA-Z0-9._-]{1,128}$/;

export function zoteroSourceId(pdf: ZoteroPdf) {
  return `zotero:${pdf.serverId || "legacy"}:${pdf.library}:${pdf.key}`;
}

export function zoteroPdfUrl(pdf: ZoteroPdf) {
  const query = new URLSearchParams({ key: pdf.key, library: pdf.library });
  if (pdf.serverId) query.set("serverId", pdf.serverId);
  return `/api/zotero/pdf?${query}`;
}

// Restore a reference only, never a filesystem path or arbitrary fetch URL.
export function readZoteroReference(value: string | null): ZoteroPdf | null {
  try {
    const pdf = JSON.parse(value || "null") as ZoteroPdf | null;
    if (
      !pdf ||
      typeof pdf.key !== "string" ||
      !ZOTERO_KEY.test(pdf.key) ||
      typeof pdf.library !== "string" ||
      !ZOTERO_LIBRARY.test(pdf.library) ||
      (pdf.serverId !== undefined &&
        (typeof pdf.serverId !== "string" ||
          !ZOTERO_SERVER_ID.test(pdf.serverId))) ||
      typeof pdf.title !== "string" ||
      pdf.title.length > 1600 ||
      typeof pdf.name !== "string" ||
      pdf.name.length > 255
    )
      return null;
    return {
      key: pdf.key,
      library: pdf.library,
      ...(pdf.serverId ? { serverId: pdf.serverId } : {}),
      title: pdf.title,
      name: pdf.name,
    };
  } catch {
    return null;
  }
}
