import type { PaperMetadata, SavedPaper } from "./types";

function metadata({
  id,
  name,
  title,
  size,
  updatedAt,
}: SavedPaper): PaperMetadata {
  return { id, name, title, size, updatedAt };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("lumen-library", 2);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion < 1)
        db.createObjectStore("papers", { keyPath: "id" });
      const index = db.createObjectStore("paper-metadata", { keyPath: "id" });
      // Upgrade in the same transaction: preserve every existing PDF and add
      // lightweight metadata without accumulating all blobs in JS memory.
      const cursor = request.transaction!.objectStore("papers").openCursor();
      cursor.onsuccess = () => {
        if (!cursor.result) return;
        index.put(metadata(cursor.result.value));
        cursor.result.continue();
      };
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
}

async function transaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore, tx: IDBTransaction) => IDBRequest<T>,
  stores: string[] = ["papers"],
): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let request: IDBRequest<T>;
    try {
      request = operation(tx.objectStore(stores[0]), tx);
    } catch (error) {
      tx.abort();
      db.close();
      reject(error);
      return;
    }
    tx.oncomplete = () => {
      db.close();
      resolve(request.result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export const savePaper = (paper: SavedPaper) =>
  transaction(
    "readwrite",
    (store, tx) => {
      tx.objectStore("paper-metadata").put(metadata(paper));
      return store.put(paper);
    },
    ["papers", "paper-metadata"],
  );
export const getPaper = (id: string) =>
  transaction<SavedPaper | undefined>("readonly", (store) => store.get(id));
export const listPapers = async () =>
  (
    await transaction<PaperMetadata[]>("readonly", (store) => store.getAll(), [
      "paper-metadata",
    ])
  ).sort((a, b) => b.updatedAt - a.updatedAt);
