import type { Page } from "@playwright/test";
import type { Message, Note } from "../src/lib/types";
type Session = {
  messages?: Message[]; notes?: Note[]; translations?: Record<number, string>;
  translationVersions?: Record<number, number>; bookmarked?: boolean;
  summary?: { text: string }; briefSummary?: { text: string };
};
export function savedSession(page: Page, id = "demo-attention"): Promise<Session> {
  return page.evaluate(id => new Promise((resolve, reject) => {
    const request = indexedDB.open("lumen-reader", 2);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("sessions")) { db.close(); resolve({}); return; }
      const query = db.transaction("sessions").objectStore("sessions").getAll(IDBKeyRange.bound([id], [id, "\uffff"]));
      query.onsuccess = () => { db.close(); resolve(Object.fromEntries(query.result.map(row => [row.field, row.value]))); };
      query.onerror = () => { db.close(); reject(query.error); };
    };
  }), id);
}
