export type MendeleyStatus = {
  // App credentials exist (environment or saved on this computer).
  configured: boolean;
  // Credentials come from environment variables and cannot be edited here.
  managed: boolean;
  connected: boolean;
  name?: string;
  // The exact URL to register as the app's redirect URL at dev.mendeley.com.
  redirectUri: string;
};
export type MendeleyFolder = { id: string; name: string; parentId: string | null };
export type MendeleyDocument = {
  id: string;
  title: string;
  authors: string;
  year?: number;
  source?: string;
  type?: string;
  doi?: string;
  hasFile: boolean;
};
export type MendeleyPage = {
  items: MendeleyDocument[];
  start: number;
  nextStart: number | null;
  total: number;
  // The library is larger than the number of references Lumen loads.
  truncated: boolean;
};
export type MendeleyReference = Pick<MendeleyDocument, "id" | "title">;

export const MENDELEY_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function mendeleySourceId(document: { id: string }) {
  return `mendeley:${document.id}`;
}

export function mendeleyFolderTree(folders: MendeleyFolder[]) {
  const ids = new Set(folders.map((folder) => folder.id));
  const children = new Map<string | null, MendeleyFolder[]>();
  for (const folder of folders) {
    const parent = folder.parentId && ids.has(folder.parentId) && folder.parentId !== folder.id ? folder.parentId : null;
    children.set(parent, [...(children.get(parent) || []), folder]);
  }
  for (const siblings of children.values())
    siblings.sort((a, b) => a.name.localeCompare(b.name, "ko", { numeric: true }));
  const rows: (MendeleyFolder & { depth: number })[] = [];
  const visited = new Set<string>();
  const append = (folder: MendeleyFolder) => {
    const stack = [{ ...folder, depth: 0 }];
    while (stack.length) {
      const row = stack.pop()!;
      if (visited.has(row.id)) continue;
      visited.add(row.id);
      rows.push(row);
      const descendants = children.get(row.id) || [];
      for (let i = descendants.length - 1; i >= 0; i--)
        stack.push({ ...descendants[i], depth: row.depth + 1 });
    }
  };
  for (const root of children.get(null) || []) append(root);
  // Keep cyclic metadata navigable.
  for (const folder of folders) if (!visited.has(folder.id)) append(folder);
  return rows;
}

// Restore a reference only, never a URL.
export function readMendeleyReference(value: string | null): MendeleyReference | null {
  try {
    const reference = JSON.parse(value || "null") as MendeleyReference | null;
    if (!reference || typeof reference.id !== "string" || !MENDELEY_ID.test(reference.id) ||
      typeof reference.title !== "string" || reference.title.length > 1000)
      return null;
    return { id: reference.id, title: reference.title };
  } catch {
    return null;
  }
}
