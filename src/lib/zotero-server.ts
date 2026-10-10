import { open, type FileHandle } from "node:fs/promises";
import { basename, win32 } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  ZOTERO_KEY,
  ZOTERO_LIBRARY,
  ZOTERO_SERVER_ID,
  type ZoteroPdf,
  type ZoteroLibrary,
  type ZoteroCollection,
} from "./zotero-types";

const BASE = "http://127.0.0.1:23119/api/";
const PAGE_SIZE = 24;
const MAX_PDF = 100 * 1024 * 1024;
const MAX_JSON = 4 * 1024 * 1024;

export class ZoteroError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 502,
    public headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

type Item = {
  key: string;
  meta?: { numChildren?: number };
  data: {
    key?: string;
    itemType: string;
    title?: string;
    filename?: string;
    contentType?: string;
    linkMode?: string;
    deleted?: boolean | number;
  };
};

export function zoteroParams(request: Request) {
  const query = new URL(request.url).searchParams;
  const library = query.get("library") || "user";
  const serverId = query.get("serverId") || undefined;
  if (
    !ZOTERO_LIBRARY.test(library) ||
    (serverId && !ZOTERO_SERVER_ID.test(serverId))
  )
    throw new ZoteroError(
      "invalid-request",
      "유효하지 않은 Zotero 요청입니다.",
      400,
    );
  return {
    query,
    library,
    serverId,
    prefix: library === "user" ? "users/0" : `groups/${library.slice(6)}`,
  };
}

function serverIdOf(response: Response) {
  const value = response.headers.get("Zotero-Server-ID");
  return value && ZOTERO_SERVER_ID.test(value) ? value : undefined;
}

async function api(path: string, signal: AbortSignal, serverId?: string) {
  signal.throwIfAborted();
  try {
    // Fixed loopback destination and GET only: no connector, auth, or writes.
    const response = await fetch(`${BASE}${path}`, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
      headers: {
        Accept: "application/json, text/plain",
        "User-Agent": "Lumen-Paper-Reader",
        "Zotero-API-Version": "3",
        "Zotero-Allowed-Request": "true",
        ...(serverId ? { "Zotero-Server-ID": serverId } : {}),
      },
    });
    const actualId = serverIdOf(response);
    if (response.status === 412 || (serverId && actualId !== serverId)) {
      await response.body?.cancel();
      throw new ZoteroError(
        "instance-changed",
        "Zotero 라이브러리가 변경되었습니다. 목록을 새로고침해 주세요.",
        409,
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 403)
        throw new ZoteroError(
          "api-disabled",
          "Zotero의 로컬 API가 비활성화되어 있습니다.",
          503,
        );
      if (response.status === 404)
        throw new ZoteroError(
          "not-found",
          "Zotero 항목이나 로컬 PDF를 찾을 수 없습니다.",
          404,
        );
      throw new ZoteroError(
        "api-error",
        "Zotero 데이터를 읽을 수 없습니다. Zotero를 확인한 뒤 다시 시도해 주세요.",
      );
    }
    return response;
  } catch (error) {
    if (error instanceof ZoteroError) throw error;
    signal.throwIfAborted();
    throw new ZoteroError(
      "unavailable",
      "Zotero에 연결할 수 없습니다. 같은 컴퓨터에서 Zotero를 실행해 주세요.",
      503,
    );
  }
}

async function boundedText(response: Response, max = MAX_JSON) {
  if (!response.body)
    throw new ZoteroError("invalid-response", "Zotero 응답이 비어 있습니다.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > max)
        throw new ZoteroError(
          "too-large",
          "Zotero 응답이 너무 큽니다. 검색 범위를 줄여 주세요.",
        );
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function json(response: Response): Promise<unknown> {
  try {
    return JSON.parse(await boundedText(response));
  } catch (error) {
    if (error instanceof ZoteroError) throw error;
    throw new ZoteroError(
      "invalid-response",
      "Zotero 응답 형식을 읽을 수 없습니다.",
    );
  }
}

function item(value: unknown): Item | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Item;
  return typeof candidate.key === "string" &&
    ZOTERO_KEY.test(candidate.key) &&
    candidate.data &&
    typeof candidate.data.itemType === "string"
    ? candidate
    : null;
}
function items(value: unknown) {
  if (!Array.isArray(value))
    throw new ZoteroError(
      "invalid-response",
      "Zotero 목록을 읽을 수 없습니다.",
    );
  return value.map(item).filter((value): value is Item => !!value);
}
function isPdf(value: Item) {
  const data = value.data;
  return (
    !data.deleted &&
    data.itemType === "attachment" &&
    ["imported_file", "imported_url", "linked_file"].includes(
      data.linkMode || "",
    ) &&
    (data.contentType === "application/pdf" ||
      (typeof data.filename === "string" && /\.pdf$/i.test(data.filename)))
  );
}
function name(value: unknown, fallback: string) {
  return typeof value === "string"
    ? basename(win32.basename(value))
        .replace(/[\x00-\x1f\x7f]/g, "")
        .slice(0, 255) || fallback
    : fallback;
}
function title(value: unknown, fallback: string) {
  return typeof value === "string"
    ? value.trim().slice(0, 1000) || fallback
    : fallback;
}

export async function zoteroLibraries(request: Request) {
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12000)]);
  const response = await api("users/0/groups?format=json&limit=100", signal);
  const groups = await json(response);
  if (!Array.isArray(groups))
    throw new ZoteroError(
      "invalid-response",
      "Zotero 라이브러리를 읽을 수 없습니다.",
    );
  const libraries: ZoteroLibrary[] = [{ id: "user", name: "내 라이브러리" }];
  for (const group of groups.slice(0, 100)) {
    const id = String(group?.id ?? group?.data?.id ?? "");
    if (/^[1-9]\d{0,15}$/.test(id))
      libraries.push({
        id: `group:${id}`,
        name: title(group?.data?.name, `그룹 ${id}`),
      });
  }
  return { libraries, serverId: serverIdOf(response) };
}

export async function zoteroCollections(request: Request) {
  const { prefix, serverId } = zoteroParams(request);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12000)]);
  // The local API returns all collections when limit is omitted. The response
  // stays bounded by MAX_JSON and contains metadata only, including hierarchy.
  const response = await api(
    `${prefix}/collections?format=json`,
    signal,
    serverId,
  );
  const values = await json(response);
  if (!Array.isArray(values))
    throw new ZoteroError(
      "invalid-response",
      "Zotero 컬렉션을 읽을 수 없습니다.",
    );
  const collections = new Map<string, ZoteroCollection>();
  for (const value of values) {
    if (
      !value ||
      typeof value.key !== "string" ||
      !ZOTERO_KEY.test(value.key) ||
      !value.data ||
      typeof value.data.name !== "string" ||
      value.data.deleted
    )
      continue;
    const parent = value.data.parentCollection;
    collections.set(value.key, {
      key: value.key,
      name: title(value.data.name, "이름 없는 컬렉션"),
      parentKey:
        typeof parent === "string" && ZOTERO_KEY.test(parent) ? parent : null,
    });
  }
  return {
    collections: [...collections.values()],
    serverId: serverIdOf(response),
  };
}

export async function zoteroItems(request: Request) {
  const { query, library, serverId, prefix } = zoteroParams(request);
  const search = query.get("q") || "";
  const collection = query.get("collection") || "";
  const start = Number(query.get("start") || 0);
  if (
    search.length > 200 ||
    (collection !== "" && !ZOTERO_KEY.test(collection)) ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    start > 1000000
  )
    throw new ZoteroError(
      "invalid-request",
      "검색어나 페이지 번호가 유효하지 않습니다.",
      400,
    );
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15000)]);
  const params = new URLSearchParams({
    format: "json",
    limit: String(PAGE_SIZE),
    start: String(start),
    sort: "dateModified",
    direction: "desc",
    qmode: "titleCreatorYear",
  });
  if (search.trim()) params.set("q", search.trim());
  const scope = collection ? `${prefix}/collections/${collection}` : prefix;
  const response = await api(`${scope}/items/top?${params}`, signal, serverId);
  const instance = serverIdOf(response);
  const rawRows = await json(response);
  const rows = items(rawRows);
  const rowCount = (rawRows as unknown[]).length;
  if (rowCount > PAGE_SIZE)
    throw new ZoteroError(
      "invalid-response",
      "Zotero 목록 범위가 유효하지 않습니다.",
    );
  const pdfs: ZoteroPdf[][] = [];
  // Only 24 metadata rows per page, with at most two child lookups at once.
  for (let offset = 0; offset < rows.length; offset += 2) {
    signal.throwIfAborted();
    pdfs.push(
      ...(await Promise.all(
        rows.slice(offset, offset + 2).map(async (parent) => {
          if (parent.data.deleted) return [];
          let children: Item[];
          if (parent.data.itemType === "attachment") children = [parent];
          else if (
            parent.data.itemType === "note" ||
            parent.meta?.numChildren === 0
          )
            return [];
          else {
            try {
              children = items(
                await json(
                  await api(
                    `${prefix}/items/${parent.key}/children?format=json&limit=100&itemType=attachment`,
                    signal,
                    instance,
                  ),
                ),
              );
            } catch (error) {
              if (error instanceof ZoteroError && error.code === "not-found")
                return [];
              throw error;
            }
          }
          const attachments = children.filter(isPdf);
          return attachments.map((attachment) => {
            const filename = name(
              attachment.data.filename,
              `${attachment.key}.pdf`,
            );
            const paperTitle = title(
              parent.data.title,
              title(attachment.data.title, filename),
            );
            return {
              key: attachment.key,
              library,
              serverId: instance,
              name: filename,
              title:
                attachments.length > 1
                  ? `${paperTitle} · ${filename}`
                  : paperTitle,
            };
          });
        }),
      )),
    );
  }
  const total = Number(response.headers.get("Total-Results"));
  const next = start + rowCount;
  const hasNext =
    response.headers.has("Total-Results") &&
    Number.isSafeInteger(total) &&
    total >= 0
      ? next < total
      : rowCount === PAGE_SIZE;
  return {
    items: pdfs.flat(),
    start,
    nextStart: hasNext && rowCount ? next : null,
    serverId: instance,
  };
}

export async function zoteroPdf(request: Request, head = false) {
  const { query, prefix, serverId } = zoteroParams(request);
  const key = query.get("key") || "";
  if (!ZOTERO_KEY.test(key))
    throw new ZoteroError(
      "invalid-request",
      "유효하지 않은 Zotero PDF 항목입니다.",
      400,
    );
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12000)]);
  const metadataResponse = await api(
    `${prefix}/items/${key}?format=json`,
    signal,
    serverId,
  );
  const attachment = item(await json(metadataResponse));
  if (!attachment || attachment.key !== key || !isPdf(attachment))
    throw new ZoteroError(
      "not-pdf",
      "로컬 PDF 첨부 파일만 열 수 있습니다.",
      415,
    );
  const instance = serverIdOf(metadataResponse);
  const fileResponse = await api(
    `${prefix}/items/${key}/file/view/url`,
    signal,
    instance,
  );
  const fileUrl = new URL((await boundedText(fileResponse, 8192)).trim());
  if (
    fileUrl.protocol !== "file:" ||
    (fileUrl.hostname && fileUrl.hostname !== "localhost")
  )
    throw new ZoteroError(
      "not-local",
      "로컬에 저장된 Zotero PDF만 열 수 있습니다.",
      415,
    );
  let file: FileHandle | undefined;
  try {
    // The browser never supplies a filesystem path. Only the attachment URL
    // resolved by the local Zotero API is opened, with read-only permissions.
    file = await open(fileURLToPath(fileUrl), "r");
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 5)
      throw new ZoteroError("not-pdf", "올바른 PDF 파일이 아닙니다.", 415);
    if (stat.size > MAX_PDF)
      throw new ZoteroError(
        "too-large",
        "100MB 이하의 PDF만 열 수 있습니다.",
        413,
      );
    const magic = Buffer.alloc(5);
    await file.read(magic, 0, 5, 0);
    if (magic.toString("ascii") !== "%PDF-")
      throw new ZoteroError("not-pdf", "올바른 PDF 파일이 아닙니다.", 415);
    request.signal.throwIfAborted();
    const filename = name(
      attachment.data.filename,
      name(fileURLToPath(fileUrl), `${key}.pdf`),
    );
    const headers = new Headers({
      "Content-Type": "application/pdf",
      "Cache-Control": "private, no-store",
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(filename).replace(/'/g, "%27")}`,
    });
    let start = 0;
    let end = stat.size - 1;
    const range = !head && request.headers.get("range");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2]))
        throw new ZoteroError(
          "invalid-range",
          "PDF 요청 범위가 유효하지 않습니다.",
          416,
          { "Content-Range": `bytes */${stat.size}` },
        );
      if (!match[1]) start = Math.max(0, stat.size - Number(match[2]));
      else {
        start = Number(match[1]);
        if (match[2]) end = Math.min(end, Number(match[2]));
      }
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start > end ||
        start >= stat.size ||
        (!match[1] && Number(match[2]) === 0)
      )
        throw new ZoteroError(
          "invalid-range",
          "PDF 요청 범위가 유효하지 않습니다.",
          416,
          { "Content-Range": `bytes */${stat.size}` },
        );
      headers.set("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    }
    headers.set("Content-Length", String(end - start + 1));
    if (head) return new Response(null, { headers });
    const stream = file.createReadStream({
      start,
      end,
      autoClose: true,
      signal: request.signal,
      highWaterMark: 64 * 1024,
    });
    const body = Readable.toWeb(stream, {
      strategy: {
        highWaterMark: 64 * 1024,
        size: (chunk: Uint8Array) => chunk.byteLength,
      },
    }) as ReadableStream<Uint8Array>;
    file = undefined; // The stream owns the handle and closes it on cancel/EOF.
    return new Response(body, { status: range ? 206 : 200, headers });
  } catch (error) {
    if (error instanceof ZoteroError) throw error;
    request.signal.throwIfAborted();
    throw new ZoteroError(
      "file-unavailable",
      "PDF 파일을 읽을 수 없습니다. Zotero에서 파일이 로컬에 있는지 확인해 주세요.",
      404,
    );
  } finally {
    await file?.close();
  }
}

export function zoteroErrorResponse(error: unknown) {
  const safe =
    error instanceof ZoteroError
      ? error
      : new ZoteroError(
          "unavailable",
          "Zotero 연결을 확인한 뒤 다시 시도해 주세요.",
          503,
        );
  return Response.json(
    { error: safe.message, code: safe.code },
    {
      status: safe.status,
      headers: { "Cache-Control": "no-store", ...safe.headers },
    },
  );
}
