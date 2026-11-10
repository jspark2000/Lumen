import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  MENDELEY_ID,
  type MendeleyDocument,
  type MendeleyFolder,
  type MendeleyPage,
  type MendeleyStatus,
} from "./mendeley-types";

const API = "https://api.mendeley.com";
const PAGE_SIZE = 30;
const MAX_DOCUMENTS = 5000;
const MAX_PDF = 100 * 1024 * 1024;
const MAX_JSON = 16 * 1024 * 1024;
const CACHE_MS = 2 * 60 * 1000;
const ACCEPT = {
  document: "application/vnd.mendeley-document.1+json",
  folder: "application/vnd.mendeley-folder.1+json",
  file: "application/vnd.mendeley-file.1+json",
  profile: "application/vnd.mendeley-profiles.1+json",
};

export class MendeleyError extends Error {
  constructor(public code: string, message: string, public status = 502) {
    super(message);
  }
}

type Store = {
  clientId?: string;
  clientSecret?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  // Mendeley expects the same redirect URL again when refreshing a token.
  redirectUri?: string;
  name?: string;
};
type Library = { at: number; documents: MendeleyDocument[]; truncated: boolean };
type Memory = {
  pending: Map<string, { redirectUri: string; expires: number }>;
  refreshing?: Promise<string>;
  library?: Library;
  loading?: Promise<Library>;
  folders: Map<string, { at: number; ids: Set<string> }>;
};
const state = globalThis as typeof globalThis & { lumenMendeley?: Memory };
const memory: Memory = (state.lumenMendeley ??= { pending: new Map(), folders: new Map() });

// Tokens stay in a private file on this computer and are never sent to the browser.
const storePath = () => join(process.env.LUMEN_DATA_DIR || join(homedir(), ".lumen"), "mendeley.json");
async function readStore(): Promise<Store> {
  try {
    const value = JSON.parse(await readFile(storePath(), "utf8"));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}
async function writeStore(store: Store) {
  const path = storePath();
  await mkdir(join(path, ".."), { recursive: true, mode: 0o700 });
  await writeFile(`${path}.tmp`, JSON.stringify(store), { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}
function clearCache() {
  memory.library = undefined;
  memory.loading = undefined;
  memory.folders.clear();
}

async function credentials() {
  const id = process.env.MENDELEY_CLIENT_ID;
  const secret = process.env.MENDELEY_CLIENT_SECRET;
  if (id && secret) return { id, secret, managed: true };
  const store = await readStore();
  return store.clientId && store.clientSecret
    ? { id: store.clientId, secret: store.clientSecret, managed: false }
    : null;
}

function redirectUriOf(request: Request) {
  // The local-request guard has already limited the host to this computer.
  const host = request.headers.get("host") || new URL(request.url).host;
  return `http://${host}/api/mendeley/callback`;
}

export async function mendeleyStatus(request: Request): Promise<MendeleyStatus> {
  const [client, store] = await Promise.all([credentials(), readStore()]);
  return {
    configured: !!client,
    managed: !!client?.managed,
    connected: !!client && !!store.refreshToken,
    name: store.refreshToken ? store.name : undefined,
    redirectUri: redirectUriOf(request),
  };
}

export async function mendeleyConfigure(input: unknown) {
  const value = input as { clientId?: unknown; clientSecret?: unknown } | null;
  const clientId = typeof value?.clientId === "string" ? value.clientId.trim() : "";
  const clientSecret = typeof value?.clientSecret === "string" ? value.clientSecret.trim() : "";
  if (!/^\d{1,12}$/.test(clientId) || !/^[\x21-\x7e]{4,200}$/.test(clientSecret))
    throw new MendeleyError("invalid-request", "애플리케이션 ID(숫자)와 Secret을 정확히 입력해 주세요.", 400);
  // New app credentials invalidate tokens issued to the previous app.
  await writeStore({ clientId, clientSecret });
  clearCache();
}

export async function mendeleyDisconnect() {
  const store = await readStore();
  await writeStore({ clientId: store.clientId, clientSecret: store.clientSecret });
  clearCache();
}

export async function mendeleyAuthorizeUrl(request: Request) {
  const client = await credentials();
  if (!client)
    throw new MendeleyError("not-configured", "Mendeley 애플리케이션 ID와 Secret을 먼저 등록해 주세요.", 409);
  const now = Date.now();
  for (const [key, value] of memory.pending) if (value.expires < now) memory.pending.delete(key);
  if (memory.pending.size > 20) memory.pending.clear();
  const token = randomBytes(24).toString("base64url");
  const redirectUri = redirectUriOf(request);
  memory.pending.set(token, { redirectUri, expires: now + 10 * 60 * 1000 });
  const query = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "all",
    state: token,
  });
  return `${API}/oauth/authorize?${query}`;
}

async function tokenRequest(body: Record<string, string>) {
  const client = await credentials();
  if (!client) throw new MendeleyError("not-configured", "Mendeley 애플리케이션이 등록되지 않았습니다.", 409);
  let response: Response;
  try {
    response = await fetch(`${API}/oauth/token`, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${client.id}:${client.secret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams(body),
    });
  } catch {
    throw new MendeleyError("unavailable", "Mendeley에 연결할 수 없습니다. 인터넷 연결을 확인해 주세요.", 503);
  }
  const text = (await response.text()).slice(0, 65536);
  if (response.status === 401)
    throw new MendeleyError("bad-client", "Mendeley 애플리케이션 ID 또는 Secret이 올바르지 않습니다.", 401);
  if (!response.ok)
    throw new MendeleyError("auth", "Mendeley 로그인이 만료되었습니다. 다시 연결해 주세요.", 401);
  let json: { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
  try {
    json = JSON.parse(text);
  } catch {
    throw new MendeleyError("invalid-response", "Mendeley 로그인 응답을 읽을 수 없습니다.");
  }
  if (typeof json.access_token !== "string" || !json.access_token)
    throw new MendeleyError("invalid-response", "Mendeley 로그인 응답을 읽을 수 없습니다.");
  return {
    accessToken: json.access_token,
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : undefined,
    expiresAt: Date.now() + (Number(json.expires_in) > 0 ? Number(json.expires_in) : 3600) * 1000,
  };
}

export async function mendeleyCallback(request: Request) {
  const query = new URL(request.url).searchParams;
  const pending = memory.pending.get(query.get("state") || "");
  memory.pending.delete(query.get("state") || "");
  if (!pending || pending.expires < Date.now())
    throw new MendeleyError("invalid-state", "로그인 요청이 만료되었습니다. Lumen에서 다시 연결해 주세요.", 400);
  const code = query.get("code") || "";
  if (query.get("error") || !/^[\x21-\x7e]{1,2000}$/.test(code))
    throw new MendeleyError("denied", "Mendeley 연결이 취소되었습니다.", 400);
  const tokens = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: pending.redirectUri });
  const store = await readStore();
  await writeStore({ ...store, ...tokens, refreshToken: tokens.refreshToken || store.refreshToken, redirectUri: pending.redirectUri, name: undefined });
  clearCache();
  try {
    const profile = (await json(await api("/profiles/me", ACCEPT.profile, AbortSignal.timeout(10000)))) as { display_name?: unknown };
    if (typeof profile?.display_name === "string")
      await writeStore({ ...(await readStore()), name: profile.display_name.slice(0, 120) });
  } catch {
    /* The name is cosmetic; the connection already succeeded. */
  }
}

async function accessToken(force = false): Promise<string> {
  const store = await readStore();
  if (!store.refreshToken) throw new MendeleyError("auth", "Mendeley에 연결해 주세요.", 401);
  if (!force && store.accessToken && (store.expiresAt || 0) - 60000 > Date.now()) return store.accessToken;
  // One refresh at a time: Mendeley may rotate the refresh token on each use.
  const refreshing = (memory.refreshing ??= (async () => {
    try {
      const tokens = await tokenRequest({
        grant_type: "refresh_token",
        refresh_token: store.refreshToken!,
        redirect_uri: store.redirectUri || "",
      });
      await writeStore({ ...(await readStore()), ...tokens, refreshToken: tokens.refreshToken || store.refreshToken });
      return tokens.accessToken;
    } catch (error) {
      if (error instanceof MendeleyError && error.code === "auth") await mendeleyDisconnect();
      throw error;
    } finally {
      memory.refreshing = undefined;
    }
  })());
  return refreshing;
}

async function api(pathOrUrl: string, accept: string | undefined, signal: AbortSignal, retry = true): Promise<Response> {
  // Pagination links are followed as given, but only on the Mendeley API host.
  const url = new URL(pathOrUrl, API);
  if (url.origin !== API) throw new MendeleyError("invalid-response", "Mendeley 응답 주소가 올바르지 않습니다.");
  const token = await accessToken();
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      headers: { Authorization: `Bearer ${token}`, ...(accept ? { Accept: accept } : {}) },
    });
  } catch {
    signal.throwIfAborted();
    throw new MendeleyError("unavailable", "Mendeley에 연결할 수 없습니다. 인터넷 연결을 확인해 주세요.", 503);
  }
  if (response.status === 401 && retry) {
    await response.body?.cancel();
    await accessToken(true);
    return api(pathOrUrl, accept, signal, false);
  }
  if (response.status >= 300 && response.status < 400) return response;
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401) throw new MendeleyError("auth", "Mendeley 로그인이 만료되었습니다. 다시 연결해 주세요.", 401);
    if (response.status === 404) throw new MendeleyError("not-found", "Mendeley 항목을 찾을 수 없습니다.", 404);
    if (response.status === 429) throw new MendeleyError("rate-limited", "Mendeley 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.", 429);
    throw new MendeleyError("api-error", "Mendeley 데이터를 읽을 수 없습니다. 잠시 후 다시 시도해 주세요.");
  }
  return response;
}

async function json(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new MendeleyError("invalid-response", "Mendeley 응답이 비어 있습니다.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_JSON) throw new MendeleyError("too-large", "Mendeley 응답이 너무 큽니다.");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (error) {
    if (error instanceof MendeleyError) throw error;
    throw new MendeleyError("invalid-response", "Mendeley 응답 형식을 읽을 수 없습니다.");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function nextLink(response: Response) {
  for (const part of (response.headers.get("link") || "").split(/,\s*(?=<)/)) {
    const match = /^<([^>]+)>\s*;.*\brel="?next"?/i.exec(part.trim());
    if (match) return match[1];
  }
  return null;
}

async function all(path: string, accept: string, signal: AbortSignal, pages: number) {
  const rows: unknown[] = [];
  let next: string | null = path;
  let more = false;
  for (let page = 0; next; page++) {
    if (page >= pages) {
      more = true;
      break;
    }
    const response = await api(next, accept, signal);
    const body = await json(response);
    if (!Array.isArray(body)) throw new MendeleyError("invalid-response", "Mendeley 목록을 읽을 수 없습니다.");
    rows.push(...body);
    next = nextLink(response);
  }
  return { rows, more };
}

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

function toDocument(value: unknown): MendeleyDocument | null {
  const row = value as Record<string, unknown> | null;
  if (!row || typeof row.id !== "string" || !MENDELEY_ID.test(row.id)) return null;
  const names = (Array.isArray(row.authors) ? row.authors : [])
    .map((author: { first_name?: unknown; last_name?: unknown } | null) =>
      [text(author?.last_name, 80), text(author?.first_name, 80)].filter(Boolean).join(", "))
    .filter(Boolean);
  const identifiers = row.identifiers as { doi?: unknown } | undefined;
  return {
    id: row.id,
    title: text(row.title, 500) || "제목 없음",
    authors: names.length > 3 ? `${names.slice(0, 3).join("; ")} 외 ${names.length - 3}명` : names.join("; "),
    year: Number.isInteger(row.year) ? (row.year as number) : undefined,
    source: text(row.source, 200) || undefined,
    type: text(row.type, 40) || undefined,
    doi: text(identifiers?.doi, 200) || undefined,
    hasFile: row.file_attached === true,
  };
}

async function library(signal: AbortSignal, refresh: boolean): Promise<Library> {
  if (!refresh && memory.library && Date.now() - memory.library.at < CACHE_MS) return memory.library;
  if (refresh) clearCache();
  // The reference list is loaded once and filtered here: the API documents no
  // search over a personal library and no folder filter on /documents.
  memory.loading ??= (async () => {
    try {
      const { rows, more } = await all(
        "/documents?view=all&limit=500&sort=last_modified&order=desc",
        ACCEPT.document,
        AbortSignal.timeout(90000),
        MAX_DOCUMENTS / 500,
      );
      const loaded = {
        at: Date.now(),
        documents: rows.map(toDocument).filter((value): value is MendeleyDocument => !!value),
        truncated: more,
      };
      memory.library = loaded;
      return loaded;
    } finally {
      memory.loading = undefined;
    }
  })();
  const loading = memory.loading;
  return new Promise<Library>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    loading.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export async function mendeleyFolders(request: Request) {
  const { rows } = await all("/folders?limit=500", ACCEPT.folder, AbortSignal.any([request.signal, AbortSignal.timeout(30000)]), 4);
  const folders: MendeleyFolder[] = [];
  for (const value of rows as Record<string, unknown>[]) {
    if (!value || typeof value.id !== "string" || !MENDELEY_ID.test(value.id)) continue;
    folders.push({
      id: value.id,
      name: text(value.name, 200) || "이름 없는 폴더",
      parentId: typeof value.parent_id === "string" && MENDELEY_ID.test(value.parent_id) ? value.parent_id : null,
    });
  }
  return { folders };
}

async function folderIds(folder: string, signal: AbortSignal) {
  const cached = memory.folders.get(folder);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.ids;
  const { rows } = await all(`/folders/${folder}/documents?limit=500`, ACCEPT.document, signal, MAX_DOCUMENTS / 500);
  const ids = new Set<string>();
  for (const value of rows as { id?: unknown }[])
    if (typeof value?.id === "string" && MENDELEY_ID.test(value.id)) ids.add(value.id);
  memory.folders.set(folder, { at: Date.now(), ids });
  return ids;
}

export async function mendeleyDocuments(request: Request): Promise<MendeleyPage> {
  const query = new URL(request.url).searchParams;
  const search = (query.get("q") || "").trim().toLowerCase();
  const folder = query.get("folder") || "";
  const start = Number(query.get("start") || 0);
  if (search.length > 200 || (folder && !MENDELEY_ID.test(folder)) || !Number.isSafeInteger(start) || start < 0 || start > MAX_DOCUMENTS)
    throw new MendeleyError("invalid-request", "검색어나 페이지 번호가 유효하지 않습니다.", 400);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(90000)]);
  const loaded = await library(signal, query.get("refresh") === "1");
  let documents = loaded.documents;
  if (folder) {
    const ids = await folderIds(folder, signal);
    documents = documents.filter((document) => ids.has(document.id));
  }
  if (search) {
    const terms = search.split(/\s+/).filter(Boolean);
    documents = documents.filter((document) => {
      const haystack = `${document.title} ${document.authors} ${document.year || ""} ${document.source || ""} ${document.doi || ""}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }
  const items = documents.slice(start, start + PAGE_SIZE);
  return {
    items,
    start,
    nextStart: start + PAGE_SIZE < documents.length ? start + PAGE_SIZE : null,
    total: documents.length,
    truncated: loaded.truncated,
  };
}

export async function mendeleyPdf(request: Request) {
  const id = new URL(request.url).searchParams.get("document") || "";
  if (!MENDELEY_ID.test(id)) throw new MendeleyError("invalid-request", "유효하지 않은 Mendeley 항목입니다.", 400);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(120000)]);
  const files = await json(await api(`/files?document_id=${id}`, ACCEPT.file, signal));
  const file = (Array.isArray(files) ? files : []).find(
    (value: { id?: unknown; mime_type?: unknown; file_name?: unknown }) =>
      typeof value?.id === "string" && MENDELEY_ID.test(value.id) &&
      (value.mime_type === "application/pdf" || (typeof value.file_name === "string" && /\.pdf$/i.test(value.file_name))),
  ) as { id: string; size?: unknown } | undefined;
  if (!file) throw new MendeleyError("no-pdf", "이 서지에는 Mendeley에 첨부된 PDF가 없습니다.", 404);
  if (typeof file.size === "number" && file.size > MAX_PDF)
    throw new MendeleyError("too-large", "100MB 이하의 PDF만 열 수 있습니다.", 413);
  const redirect = await api(`/files/${file.id}`, undefined, signal);
  const location = redirect.headers.get("location");
  await redirect.body?.cancel();
  let target: URL;
  try {
    target = new URL(location || "", API);
  } catch {
    throw new MendeleyError("invalid-response", "Mendeley 파일 주소를 읽을 수 없습니다.");
  }
  if (redirect.status < 300 || redirect.status >= 400 || target.protocol !== "https:")
    throw new MendeleyError("invalid-response", "Mendeley 파일 주소를 읽을 수 없습니다.");
  let download: Response;
  try {
    // The signed storage link is fetched without the Mendeley access token.
    download = await fetch(target, { redirect: "follow", cache: "no-store", signal });
  } catch {
    signal.throwIfAborted();
    throw new MendeleyError("unavailable", "Mendeley에서 PDF를 내려받을 수 없습니다.", 503);
  }
  if (!download.ok || !download.body) {
    await download.body?.cancel();
    throw new MendeleyError("file-unavailable", "Mendeley에서 PDF를 내려받을 수 없습니다.", 404);
  }
  if (Number(download.headers.get("content-length")) > MAX_PDF) {
    await download.body.cancel();
    throw new MendeleyError("too-large", "100MB 이하의 PDF만 열 수 있습니다.", 413);
  }
  const reader = download.body.getReader();
  const first = await reader.read();
  if (first.done || Buffer.from(first.value.subarray(0, 5)).toString("ascii") !== "%PDF-") {
    await reader.cancel().catch(() => {});
    throw new MendeleyError("not-pdf", "올바른 PDF 파일이 아닙니다.", 415);
  }
  let sent = first.value.byteLength;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(first.value);
    },
    async pull(controller) {
      const { value, done } = await reader.read();
      if (done) return controller.close();
      sent += value.byteLength;
      if (sent > MAX_PDF) {
        await reader.cancel().catch(() => {});
        return controller.error(new Error("PDF too large"));
      }
      controller.enqueue(value);
    },
    cancel: () => reader.cancel().catch(() => {}),
  });
  const length = download.headers.get("content-length");
  return new Response(body, {
    headers: {
      "Content-Type": "application/pdf",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...(length && !download.headers.get("content-encoding") ? { "Content-Length": length } : {}),
    },
  });
}

export function mendeleyErrorResponse(error: unknown) {
  const safe = error instanceof MendeleyError
    ? error
    : new MendeleyError("unavailable", "Mendeley 연결을 확인한 뒤 다시 시도해 주세요.", 503);
  return Response.json(
    { error: safe.message, code: safe.code },
    { status: safe.status, headers: { "Cache-Control": "no-store" } },
  );
}
