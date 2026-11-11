import type { PaperData } from "./types";

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("lumen-reader", 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("sessions")) db.createObjectStore("sessions");
      if (!db.objectStoreNames.contains("analysis")) db.createObjectStore("analysis", { keyPath: "id" });
      if (!db.objectStoreNames.contains("analysis-meta")) {
        const meta = db.createObjectStore("analysis-meta", { keyPath: "id" });
        const cursor = request.transaction!.objectStore("analysis").openCursor();
        cursor.onsuccess = () => { if (cursor.result) { const { id, bytes, savedAt } = cursor.result.value; meta.put({ id, bytes, savedAt }); cursor.result.continue(); } };
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
  });
}
async function transaction<T>(store: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    let result: IDBRequest<T>;
    try { result = run(tx.objectStore(store)); } catch (error) { db.close(); reject(error); return; }
    tx.oncomplete = () => { db.close(); resolve(result.result); };
    tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

const fields = ["messages", "summary", "briefSummary", "notes", "translations", "translationVersions", "bookmarked"] as const;
export async function readReaderSession(id: string): Promise<Record<string, unknown> | null> {
  let legacy: Record<string, unknown> | null = null;
  try { legacy = JSON.parse(localStorage.getItem(`lumen-session:${id}`) || "null"); } catch {}
  const values = await transaction("sessions", "readonly", store => store.getAll(IDBKeyRange.bound([id], [id, "\uffff"])));
  const session = Object.assign({}, legacy, ...values.map((value: { field: string; value: unknown }) => ({ [value.field]: value.value })));
  const page = Number(localStorage.getItem(`lumen-page:${id}`));
  if (page > 0) session.page = page;
  if (legacy) {
    await writeReaderSession(id, session);
    localStorage.removeItem(`lumen-session:${id}`); // Only after successful migration.
  }
  return Object.keys(session).length ? session : null;
}
export async function writeReaderSession(id: string, changes: Record<string, unknown>) {
  const entries = fields.filter(field => changes[field] !== undefined);
  if (!entries.length) return;
  await transaction("sessions", "readwrite", store => {
    let request!: IDBRequest;
    for (const field of entries) request = store.put({ field, value: changes[field] }, [id, field]);
    return request;
  });
}

export const PDF_ANALYSIS_VERSION = 2;
export async function analysisKey(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return `${PDF_ANALYSIS_VERSION}:${Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("")}`;
}
export async function readAnalysis(id: string): Promise<PaperData | undefined> {
  const result = await transaction("analysis", "readonly", store => store.get(id));
  return result?.data;
}
export async function saveAnalysis(id: string, data: PaperData) {
  const bytes = data.pages.reduce((n, page) => n + (page.text.length + (page.translationText?.length || 0)) * 2 +
    (page.figures.length + (page.equations?.length || 0)) * 2048, 0);
  if (bytes > 20 * 1024 * 1024) return;
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["analysis", "analysis-meta"], "readwrite");
    const store = tx.objectStore("analysis");
    const meta = tx.objectStore("analysis-meta");
    const request = meta.getAll();
    request.onsuccess = () => {
      const existing = request.result.filter(item => item.id !== id).sort((a, b) => a.savedAt - b.savedAt);
      let total = bytes + existing.reduce((n, item) => n + item.bytes, 0);
      while (existing.length && (existing.length >= 8 || total > 64 * 1024 * 1024)) {
        const oldest = existing.shift()!; total -= oldest.bytes; store.delete(oldest.id); meta.delete(oldest.id);
      }
      const savedAt = Date.now();
      store.put({ id, data, bytes, savedAt });
      meta.put({ id, bytes, savedAt });
    };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
