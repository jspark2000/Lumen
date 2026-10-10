import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { GET as libraries } from "../src/app/api/zotero/libraries/route";
import { GET as collections } from "../src/app/api/zotero/collections/route";
import { GET as items } from "../src/app/api/zotero/items/route";
import { GET as pdf, HEAD as head } from "../src/app/api/zotero/pdf/route";
import {
  readZoteroReference,
  zoteroPdfUrl,
  zoteroSourceId,
  zoteroCollectionTree,
} from "../src/lib/zotero-types";
import { loadZoteroSource } from "../src/lib/zotero-client";

const attachment = {
  key: "PDF00001",
  data: {
    itemType: "attachment",
    title: "Full Text",
    filename: "paper.pdf",
    contentType: "application/pdf",
    linkMode: "imported_file",
  },
};
const parent = {
  key: "PAPER001",
  meta: { numChildren: 2 },
  data: { itemType: "journalArticle", title: "A Zotero paper" },
};
const json = (value: unknown, extra: Record<string, string> = {}) =>
  Response.json(value, {
    headers: { "Zotero-Server-ID": "server-1", ...extra },
  });
const request = (path: string, options: RequestInit = {}) =>
  new Request(`http://127.0.0.1:3000/api/zotero/${path}`, options);

async function withApi(
  run: () => Promise<void>,
  handle: (url: URL, init: RequestInit) => Promise<Response> | Response,
) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "http://127.0.0.1:23119");
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "manual");
    assert.equal(new Headers(init.headers).get("Zotero-API-Key"), null);
    assert.equal(new Headers(init.headers).get("Zotero-API-Version"), "3");
    assert.ok(
      !url.pathname.includes("connector") &&
        !url.pathname.includes("authorize"),
    );
    return handle(url, init);
  };
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

test("Zotero reads only local group metadata and returns personal/group library choices", async () => {
  await withApi(
    async () => {
      const response = await libraries(request("libraries"));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        libraries: [
          { id: "user", name: "내 라이브러리" },
          { id: "group:123", name: "Research Group" },
        ],
        serverId: "server-1",
      });
    },
    (url) => {
      assert.equal(url.pathname, "/api/users/0/groups");
      assert.equal(url.searchParams.get("limit"), "100");
      return json([
        { id: 123, data: { name: "Research Group", owner: "private" } },
        { id: "../../../", data: { name: "unsafe" } },
      ]);
    },
  );
});

test("Zotero returns all collection metadata and hierarchy for personal and group libraries", async () => {
  await withApi(
    async () => {
      for (const library of ["user", "group:123"]) {
        const response = await collections(
          request(`collections?library=${library}&serverId=server-1`),
        );
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        const result = await response.json();
        assert.equal(result.serverId, "server-1");
        assert.equal(result.collections.length, 103);
        assert.deepEqual(result.collections.slice(0, 2), [
          { key: "COLL0001", name: "AI", parentKey: null },
          { key: "COLL0002", name: "Transformers", parentKey: "COLL0001" },
        ]);
        assert.ok(!JSON.stringify(result).includes("private"));
      }
    },
    (url, init) => {
      assert.match(
        url.pathname,
        /^\/api\/(users\/0|groups\/123)\/collections$/,
      );
      assert.equal(
        url.searchParams.has("limit"),
        false,
        "Local API must not truncate the collection tree at 100 rows",
      );
      assert.equal(
        new Headers(init.headers).get("Zotero-Server-ID"),
        "server-1",
      );
      return json([
        {
          key: "COLL0001",
          data: { name: "AI", parentCollection: false },
          links: { private: "private" },
        },
        {
          key: "COLL0002",
          data: { name: "Transformers", parentCollection: "COLL0001" },
        },
        { key: "DELETED1", data: { name: "private", deleted: true } },
        { key: "../../..", data: { name: "private" } },
        null,
        ...Array.from({ length: 101 }, (_, i) => ({
          key: `COL${String(i).padStart(5, "0")}`,
          data: { name: `Collection ${i}`, parentCollection: false },
        })),
      ]);
    },
  );
});

test("collection items use the selected collection endpoint and retain scoped search/pagination and PDF lookup", async () => {
  const calls: string[] = [];
  await withApi(
    async () => {
      const response = await items(
        request(
          "items?library=group:123&collection=COLL0002&q=transformer&start=24&serverId=server-1",
        ),
      );
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.items[0].key, attachment.key);
      assert.equal(result.items[0].library, "group:123");
      assert.equal(result.start, 24);
      assert.equal(result.nextStart, null);
      assert.deepEqual(calls, [
        "/api/groups/123/collections/COLL0002/items/top",
        "/api/groups/123/items/PAPER001/children",
      ]);
    },
    (url) => {
      calls.push(url.pathname);
      if (url.pathname.endsWith("/top")) {
        assert.equal(url.searchParams.get("q"), "transformer");
        assert.equal(url.searchParams.get("start"), "24");
        assert.equal(url.searchParams.get("limit"), "24");
        return json([parent], { "Total-Results": "25" });
      }
      return json([attachment]);
    },
  );
});

test("collection hierarchy keeps children under parents and safely handles orphaned or cyclic metadata", () => {
  const result = zoteroCollectionTree([
    { key: "COLL0002", name: "Child", parentKey: "COLL0001" },
    { key: "COLL0001", name: "AI", parentKey: null },
    { key: "ORPHAN01", name: "Orphan", parentKey: "MISSING1" },
    { key: "CYCLE001", name: "Cycle one", parentKey: "CYCLE002" },
    { key: "CYCLE002", name: "Cycle two", parentKey: "CYCLE001" },
  ]);
  assert.deepEqual(
    result.slice(0, 2).map(({ key, depth }) => ({ key, depth })),
    [
      { key: "COLL0001", depth: 0 },
      { key: "COLL0002", depth: 1 },
    ],
  );
  assert.equal(result.length, 5);
  assert.equal(new Set(result.map((value) => value.key)).size, 5);
  assert.equal(result.find((value) => value.key === "ORPHAN01")?.depth, 0);
});

test("Zotero lists PDF-only children using parent titles without retrieving file paths or private fields", async () => {
  const calls: string[] = [];
  await withApi(
    async () => {
      const response = await items(
        request("items?q=A%20Zotero&start=0&serverId=server-1"),
      );
      const result = await response.json();
      assert.deepEqual(result, {
        items: [
          {
            key: "PDF00001",
            library: "user",
            serverId: "server-1",
            title: "A Zotero paper",
            name: "paper.pdf",
          },
        ],
        start: 0,
        nextStart: null,
        serverId: "server-1",
      });
      assert.ok(!JSON.stringify(result).includes("private"));
      assert.ok(
        !calls.some(
          (path) => path.includes("file") || path.includes("fulltext"),
        ),
      );
    },
    (url, init) => {
      calls.push(url.pathname);
      assert.equal(
        new Headers(init.headers).get("Zotero-Server-ID"),
        "server-1",
      );
      if (url.pathname.endsWith("/top")) {
        assert.equal(url.searchParams.get("limit"), "24");
        assert.equal(url.searchParams.get("q"), "A Zotero");
        return json(
          [
            parent,
            {
              key: "NOPDF001",
              meta: { numChildren: 0 },
              data: { itemType: "book", title: "Without PDF" },
            },
          ],
          { "Total-Results": "2" },
        );
      }
      assert.equal(url.pathname, "/api/users/0/items/PAPER001/children");
      return json([
        attachment,
        {
          ...attachment,
          key: "IMAGE001",
          data: {
            ...attachment.data,
            contentType: "image/png",
            filename: "figure.png",
          },
        },
        {
          ...attachment,
          key: "REMOTE01",
          data: { ...attachment.data, linkMode: "linked_url" },
        },
        {
          ...attachment,
          key: "TRASH001",
          data: { ...attachment.data, deleted: 1 },
        },
        {
          key: "NOTE0001",
          data: {
            itemType: "note",
            note: "private annotation",
            title: "private",
          },
        },
      ]);
    },
  );
});

test("standalone PDFs, multiple attachments, groups, and bounded pagination work", async () => {
  await withApi(
    async () => {
      const response = await items(request("items?library=group:123&start=24"));
      const result = await response.json();
      assert.equal(result.nextStart, 26);
      assert.equal(result.items.length, 3);
      assert.equal(result.items[0].library, "group:123");
      assert.equal(result.items[0].title, "Standalone PDF");
      assert.equal(result.items[1].title, "A Zotero paper · paper.pdf");
      assert.equal(result.items[2].title, "A Zotero paper · supplement.pdf");
    },
    (url) => {
      assert.ok(url.pathname.startsWith("/api/groups/123/"));
      return url.pathname.endsWith("/top")
        ? json(
            [
              {
                ...attachment,
                data: { ...attachment.data, title: "Standalone PDF" },
              },
              parent,
            ],
            { "Total-Results": "60" },
          )
        : json([
            attachment,
            {
              ...attachment,
              key: "PDF00002",
              data: {
                ...attachment.data,
                filename: "supplement.pdf",
                linkMode: "linked_file",
              },
            },
          ]);
    },
  );
});

test("metadata lookup concurrency never exceeds two and abort stops later batches", async () => {
  let pending = 0,
    peak = 0,
    childCalls = 0;
  let abortedRun = false;
  const controller = new AbortController();
  await withApi(
    async () => {
      const result = await items(request("items"));
      assert.equal(result.status, 200);
      assert.equal(peak, 2);
      assert.equal(childCalls, 6);
      childCalls = 0;
      abortedRun = true;
      const interrupted = await items(
        request("items", { signal: controller.signal }),
      );
      assert.notEqual(interrupted.status, 200);
      assert.ok(childCalls <= 2);
    },
    async (url) => {
      if (url.pathname.endsWith("/top"))
        return json(
          Array.from({ length: 6 }, (_, i) => ({
            ...parent,
            key: `PAPER00${i}`,
          })),
        );
      peak = Math.max(peak, ++pending);
      childCalls++;
      await delay(5);
      pending--;
      if (controller.signal.aborted) return json([]);
      if (childCalls <= 2 && peak === 2 && abortedRun) controller.abort();
      return json([attachment]);
    },
  );
});

test("guards reject cross-origin access and path/URL injection before contacting Zotero", async () => {
  await withApi(
    async () => {
      for (const call of [libraries, collections, items, pdf]) {
        assert.equal(
          (
            await call(
              request("items", { headers: { Origin: "https://evil.example" } }),
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await call(
              request("items", { headers: { "Sec-Fetch-Site": "cross-site" } }),
            )
          ).status,
          403,
        );
      }
      for (const path of [
        "items?library=../../",
        "items?start=-1",
        "items?start=Infinity",
        "items?collection=../../",
        "items?collection=https://evil.example",
        "collections?library=../../",
        `items?q=${"x".repeat(201)}`,
        "pdf?key=../../secret",
        "pdf?key=PDF00001&serverId=x%0Ainject",
        "pdf?key=PDF00001&library=http://evil.example",
      ]) {
        const call = path.startsWith("pdf")
          ? pdf
          : path.startsWith("collections")
            ? collections
            : items;
        assert.equal((await call(request(path))).status, 400);
      }
    },
    () => {
      assert.fail("Invalid requests must not contact Zotero");
    },
  );
});

test("disabled, offline, malformed, and instance-changed APIs produce safe actionable errors", async () => {
  for (const [response, code, status] of [
    [new Response("private prefs path", { status: 403 }), "api-disabled", 503],
    [new Response("untrusted body", { status: 500 }), "api-error", 502],
    [new Response("not JSON"), "invalid-response", 502],
  ] as const) {
    await withApi(
      async () => {
        const result = await libraries(request("libraries"));
        assert.equal(result.status, status);
        const body = await result.text();
        assert.ok(body.includes(code));
        assert.ok(!body.includes("private") && !body.includes("untrusted"));
      },
      () => response,
    );
  }
  await withApi(
    async () =>
      assert.equal((await libraries(request("libraries"))).status, 503),
    () => {
      throw new Error("ECONNREFUSED private path");
    },
  );
  await withApi(
    async () =>
      assert.equal(
        (await items(request("items?serverId=old-instance"))).status,
        409,
      ),
    () => json([]),
  );
  await withApi(
    async () =>
      assert.equal(
        (await collections(request("collections?serverId=old-instance")))
          .status,
        409,
      ),
    () => json([]),
  );
});

async function fileApi(
  run: () => Promise<void>,
  fileUrl = pathToFileURL(resolve("tests/fixtures/two-column.pdf")).href,
  data = attachment,
) {
  await withApi(run, (url) =>
    url.pathname.endsWith("/url")
      ? new Response(fileUrl, { headers: { "Zotero-Server-ID": "server-1" } })
      : json(data),
  );
}

test("Zotero PDF GET streams the original bytes; HEAD checks without a body; file contents stay unchanged", async () => {
  const before = await readFile("tests/fixtures/two-column.pdf");
  await fileApi(async () => {
    const response = await pdf(request("pdf?key=PDF00001&serverId=server-1"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.equal(response.headers.get("accept-ranges"), "bytes");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), before);
    const responseHead = await head(
      request("pdf?key=PDF00001", { method: "HEAD" }),
    );
    assert.equal(responseHead.status, 200);
    assert.equal(responseHead.body, null);
    assert.equal(
      Number(responseHead.headers.get("content-length")),
      before.length,
    );
    assert.deepEqual(await readFile("tests/fixtures/two-column.pdf"), before);
  });
});

test("PDF byte ranges return precise data and reject invalid or multiple ranges", async () => {
  const bytes = await readFile("tests/fixtures/two-column.pdf");
  await fileApi(async () => {
    for (const [range, start, end] of [
      ["bytes=0-4", 0, 4],
      ["bytes=5-", 5, bytes.length - 1],
      ["bytes=-10", bytes.length - 10, bytes.length - 1],
    ] as const) {
      const result = await pdf(
        request("pdf?key=PDF00001", { headers: { Range: range } }),
      );
      assert.equal(result.status, 206);
      assert.equal(
        result.headers.get("content-range"),
        `bytes ${start}-${end}/${bytes.length}`,
      );
      assert.deepEqual(
        Buffer.from(await result.arrayBuffer()),
        bytes.subarray(start, end + 1),
      );
    }
    for (const range of [
      "bytes=999999-",
      "bytes=2-1",
      "bytes=-0",
      "bytes=",
      "bytes=0-1,3-4",
    ]) {
      const result = await pdf(
        request("pdf?key=PDF00001", { headers: { Range: range } }),
      );
      assert.equal(result.status, 416);
      assert.equal(
        result.headers.get("content-range"),
        `bytes */${bytes.length}`,
      );
    }
  });
});

test("only API-resolved local PDFs can be read; links, unrelated files, missing files, and redirects are denied", async () => {
  for (const [url, status] of [
    ["https://evil.example/secret.pdf", 415],
    ["file://evil.example/shared/secret.pdf", 415],
    [pathToFileURL(resolve("package.json")).href, 415],
    [pathToFileURL(resolve("tests/fixtures/not-present.pdf")).href, 404],
  ] as const) {
    await fileApi(async () => {
      const response = await pdf(request("pdf?key=PDF00001"));
      assert.equal(response.status, status);
      assert.ok(!(await response.text()).includes(resolve(".")));
    }, url);
  }
  await fileApi(
    async () =>
      assert.equal((await pdf(request("pdf?key=PDF00001"))).status, 415),
    undefined,
    { ...attachment, data: { ...attachment.data, linkMode: "linked_url" } },
  );
  await withApi(
    async () =>
      assert.equal((await pdf(request("pdf?key=PDF00001"))).status, 502),
    () =>
      new Response(null, {
        status: 302,
        headers: { Location: "https://evil.example" },
      }),
  );
});

test("cancelled PDF streams release their reader without affecting the attachment", async () => {
  await fileApi(async () => {
    const result = await pdf(request("pdf?key=PDF00001"));
    await result.body!.cancel();
    assert.ok(
      (await readFile("tests/fixtures/two-column.pdf"))
        .subarray(0, 5)
        .equals(Buffer.from("%PDF-")),
    );
  });
});

test("saved references partition sessions by Zotero instance/library and cannot restore arbitrary URLs", () => {
  const pdf = {
    key: "PDF00001",
    library: "user",
    serverId: "server-1",
    title: "Paper",
    name: "paper.pdf",
  };
  assert.deepEqual(readZoteroReference(JSON.stringify(pdf)), pdf);
  assert.deepEqual(
    readZoteroReference(
      JSON.stringify({
        ...pdf,
        file: "https://evil.example",
        path: "/private",
      }),
    ),
    pdf,
  );
  assert.equal(zoteroSourceId(pdf), "zotero:server-1:user:PDF00001");
  assert.notEqual(
    zoteroSourceId(pdf),
    zoteroSourceId({ ...pdf, serverId: "server-2" }),
  );
  assert.notEqual(
    zoteroSourceId(pdf),
    zoteroSourceId({ ...pdf, library: "group:123" }),
  );
  assert.equal(
    new URL(zoteroPdfUrl(pdf), "http://localhost").searchParams.get("serverId"),
    "server-1",
  );
  for (const value of [
    null,
    "bad JSON",
    JSON.stringify({ ...pdf, key: 12345678 }),
    JSON.stringify({ ...pdf, library: "../../" }),
    JSON.stringify({ ...pdf, serverId: "\r\nheader" }),
  ])
    assert.equal(readZoteroReference(value), null);
});

test("opening a Zotero reference performs HEAD only and returns a streaming source without a blob", async () => {
  const original = globalThis.fetch;
  const reference = {
    key: "PDF00001",
    library: "user",
    serverId: "server-1",
    title: "Paper",
    name: "paper.pdf",
  };
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(init?.method, "HEAD");
      assert.equal(String(input), zoteroPdfUrl(reference));
      return new Response(null, { headers: { "Content-Length": "12345" } });
    };
    const source = await loadZoteroSource(
      reference,
      new AbortController().signal,
    );
    assert.equal(source.file, zoteroPdfUrl(reference));
    assert.equal(source.size, 12345);
    assert.ok(!("blob" in source));
    globalThis.fetch = async () => new Response(null, { status: 404 });
    await assert.rejects(
      loadZoteroSource(reference, new AbortController().signal),
      /로컬/,
    );
  } finally {
    globalThis.fetch = original;
  }
});
