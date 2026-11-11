import { createHash } from "node:crypto";
import type { AIRequest } from "./types";

type Source = NonNullable<AIRequest["retrievalSource"]>;
// Version covers extraction/chunk ordering. Contents and outline also form the key.
export const RETRIEVAL_INDEX_VERSION = 1;
export class PaperCache {
  private entries = new Map<string, { source: Source; bytes: number; expires: number }>();
  private bytes = 0;
  constructor(private maxBytes = 32 * 1024 * 1024, private ttl = 30 * 60_000) {}
  get(id: string): Source | undefined {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (entry.expires <= Date.now()) { this.remove(id); return; }
    this.entries.delete(id);
    entry.expires = Date.now() + this.ttl;
    this.entries.set(id, entry);
    return entry.source;
  }
  put(source: Source) {
    const serialized = JSON.stringify([RETRIEVAL_INDEX_VERSION, source]);
    const id = createHash("sha256").update(serialized).digest("hex");
    const existing = this.get(id);
    if (existing) return { id, source: existing, hit: true };
    // Reserve overhead for JS strings, postings and chunks, not only wire bytes.
    const bytes = Buffer.byteLength(serialized) * 6;
    for (const [key, entry] of this.entries) if (entry.expires <= Date.now()) this.remove(key);
    while (this.entries.size && this.bytes + bytes > this.maxBytes) this.remove(this.entries.keys().next().value!);
    if (bytes <= this.maxBytes) {
      this.entries.set(id, { source, bytes, expires: Date.now() + this.ttl });
      this.bytes += bytes;
      return { id, source, hit: false };
    }
    return { id: undefined, source, hit: false };
  }
  private remove(id: string) {
    const entry = this.entries.get(id);
    if (entry) this.bytes -= entry.bytes;
    this.entries.delete(id);
  }
}
const state = globalThis as typeof globalThis & { lumenPaperCache?: PaperCache };
export const paperCache = state.lumenPaperCache ??= new PaperCache();
