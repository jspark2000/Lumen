import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mendeleyFolderTree, readMendeleyReference } from "../src/lib/mendeley-types";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const local = { host: "127.0.0.1:3000" };
const get = (path: string, headers: Record<string, string> = local) =>
  new Request(`http://127.0.0.1:3000${path}`, { headers });
let directory = "";
const calls: { url: string; auth: string | null; body?: string }[] = [];
const realFetch = globalThis.fetch;
let refreshes = 0;
let expireFirstToken = false;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "lumen-mendeley-test-"));
  process.env.LUMEN_DATA_DIR = directory;
  delete process.env.MENDELEY_CLIENT_ID;
  delete process.env.MENDELEY_CLIENT_SECRET;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ url: url.href, auth, body: init?.body ? String(init.body) : undefined });
    const json = (value: unknown, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(value), { headers: { "content-type": "application/json", ...headers } });
    if (url.host === "storage.example") return new Response(Buffer.from("%PDF-1.7 test"), { headers: { "content-length": "13" } });
    assert.equal(url.origin, "https://api.mendeley.com");
    if (url.pathname === "/oauth/token") {
      assert.equal(auth, `Basic ${Buffer.from("773:s3cret!").toString("base64")}`);
      const form = new URLSearchParams(String(init?.body));
      if (form.get("grant_type") === "refresh_token") refreshes++;
      return json({ access_token: `access-${refreshes}`, refresh_token: `refresh-${refreshes}`, expires_in: 3600 });
    }
    if (expireFirstToken && auth === "Bearer access-0") return new Response("{}", { status: 401 });
    assert.match(auth || "", /^Bearer access-/);
    if (url.pathname === "/profiles/me") return json({ display_name: "Ada Lovelace", email: "ada@example.com" });
    if (url.pathname === "/documents") {
      if (!url.searchParams.get("marker"))
        return json([
          { id: ID(1), title: "Attention Is All You Need", authors: [{ first_name: "Ashish", last_name: "Vaswani" }], year: 2017, source: "NeurIPS", file_attached: true, identifiers: { doi: "10.1/x" } },
          { id: "not-an-id", title: "dropped" },
        ], { link: '<https://api.mendeley.com/documents?marker=abc>; rel="next", <https://api.mendeley.com/documents>; rel="first"' });
      return json([{ id: ID(2), title: "Deep  Residual\nLearning", authors: [], year: 2016, file_attached: false }]);
    }
    if (url.pathname === "/folders") return json([{ id: ID(10), name: "ML" }, { id: ID(11), name: "Vision", parent_id: ID(10) }]);
    if (url.pathname === `/folders/${ID(11)}/documents`) return json([{ id: ID(2) }]);
    if (url.pathname === "/files") {
      return json(url.searchParams.get("document_id") === ID(1)
        ? [{ id: ID(20), mime_type: "text/plain", file_name: "notes.txt" }, { id: ID(21), mime_type: "application/pdf", file_name: "paper.pdf", size: 13 }]
        : []);
    }
    if (url.pathname === `/files/${ID(21)}`) return new Response(null, { status: 303, headers: { location: "https://storage.example/signed?x=1" } });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
});
after(async () => {
  globalThis.fetch = realFetch;
  await rm(directory, { recursive: true, force: true });
});

test("Mendeley connects with OAuth, lists the bibliography and opens a PDF", async () => {
  const server = await import("../src/lib/mendeley-server");
  let status = await server.mendeleyStatus(get("/api/mendeley/status"));
  assert.deepEqual(status, { configured: false, managed: false, connected: false, name: undefined, redirectUri: "http://127.0.0.1:3000/api/mendeley/callback" });
  await assert.rejects(server.mendeleyAuthorizeUrl(get("/api/mendeley/authorize")), /먼저 등록/);
  await assert.rejects(server.mendeleyConfigure({ clientId: "abc", clientSecret: "x" }), /정확히/);
  await server.mendeleyConfigure({ clientId: " 773 ", clientSecret: "s3cret!" });

  const authorize = new URL(await server.mendeleyAuthorizeUrl(get("/api/mendeley/authorize")));
  assert.equal(authorize.origin + authorize.pathname, "https://api.mendeley.com/oauth/authorize");
  assert.equal(authorize.searchParams.get("client_id"), "773");
  assert.equal(authorize.searchParams.get("scope"), "all");
  assert.equal(authorize.searchParams.get("response_type"), "code");
  assert.equal(authorize.searchParams.get("redirect_uri"), status.redirectUri);
  const state = authorize.searchParams.get("state")!;

  // A forged or replayed state never reaches the token endpoint.
  await assert.rejects(server.mendeleyCallback(get("/api/mendeley/callback?code=abc&state=forged")), /만료/);
  await server.mendeleyCallback(get(`/api/mendeley/callback?code=abc&state=${state}`));
  await assert.rejects(server.mendeleyCallback(get(`/api/mendeley/callback?code=abc&state=${state}`)), /만료/);
  const exchange = calls.find((call) => call.url.endsWith("/oauth/token"))!;
  assert.match(exchange.body!, /grant_type=authorization_code/);
  assert.match(exchange.body!, /redirect_uri=http%3A%2F%2F127\.0\.0\.1%3A3000%2Fapi%2Fmendeley%2Fcallback/);

  status = await server.mendeleyStatus(get("/api/mendeley/status"));
  assert.equal(status.connected, true);
  assert.equal(status.name, "Ada Lovelace");
  // Tokens and the secret stay in a private file, never in the status.
  assert.ok(!JSON.stringify(status).includes("access-") && !JSON.stringify(status).includes("s3cret"));
  assert.equal((await stat(join(directory, "mendeley.json"))).mode & 0o777, 0o600);

  const page = await server.mendeleyDocuments(get("/api/mendeley/documents"));
  assert.equal(page.total, 2);
  assert.deepEqual(page.items[0], { id: ID(1), title: "Attention Is All You Need", authors: "Vaswani, Ashish", year: 2017, source: "NeurIPS", type: undefined, doi: "10.1/x", hasFile: true });
  assert.equal(page.items[1].title, "Deep Residual Learning");
  assert.equal(page.items[1].hasFile, false);
  assert.equal((await server.mendeleyDocuments(get("/api/mendeley/documents?q=vaswani%202017"))).total, 1);
  assert.equal((await server.mendeleyDocuments(get("/api/mendeley/documents?q=nothing"))).total, 0);
  const inFolder = await server.mendeleyDocuments(get(`/api/mendeley/documents?folder=${ID(11)}`));
  assert.deepEqual(inFolder.items.map((item) => item.id), [ID(2)]);
  await assert.rejects(server.mendeleyDocuments(get("/api/mendeley/documents?folder=../x")), /유효하지/);
  // The library is cached: filtering did not download it again.
  assert.equal(calls.filter((call) => new URL(call.url).pathname === "/documents").length, 2);

  const { folders } = await server.mendeleyFolders(get("/api/mendeley/folders"));
  assert.deepEqual(mendeleyFolderTree(folders).map((row) => [row.name, row.depth]), [["ML", 0], ["Vision", 1]]);

  const pdf = await server.mendeleyPdf(get(`/api/mendeley/pdf?document=${ID(1)}`));
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(await pdf.text(), "%PDF-1.7 test");
  // The signed storage link is fetched without the Mendeley token.
  assert.equal(calls.find((call) => call.url.startsWith("https://storage.example"))!.auth, null);
  await assert.rejects(server.mendeleyPdf(get(`/api/mendeley/pdf?document=${ID(2)}`)), /첨부된 PDF가 없습니다/);
  await assert.rejects(server.mendeleyPdf(get("/api/mendeley/pdf?document=1")), /유효하지/);

  // An expired access token is refreshed once and the rotated tokens are saved.
  expireFirstToken = true;
  await server.mendeleyFolders(get("/api/mendeley/folders"));
  assert.equal(refreshes, 1);
  assert.equal(JSON.parse(await readFile(join(directory, "mendeley.json"), "utf8")).refreshToken, "refresh-1");

  await server.mendeleyDisconnect();
  status = await server.mendeleyStatus(get("/api/mendeley/status"));
  assert.equal(status.connected, false);
  assert.equal(status.configured, true);
  await assert.rejects(server.mendeleyDocuments(get("/api/mendeley/documents")), /연결해 주세요/);
});

test("Mendeley routes are local-only and the callback rejects unknown logins", async () => {
  const { GET: statusRoute } = await import("../src/app/api/mendeley/status/route");
  const { GET: callbackRoute } = await import("../src/app/api/mendeley/callback/route");
  assert.equal((await statusRoute(get("/api/mendeley/status", { host: "example.com" }))).status, 403);
  assert.equal((await statusRoute(get("/api/mendeley/status", { ...local, "sec-fetch-site": "cross-site" }))).status, 403);
  assert.equal((await callbackRoute(get("/api/mendeley/callback?code=a&state=b", { host: "example.com" }))).status, 403);
  const rejected = await callbackRoute(get("/api/mendeley/callback?code=a&state=<script>", { ...local, "sec-fetch-site": "cross-site" }));
  assert.equal(rejected.status, 400);
  assert.ok(!(await rejected.text()).includes("<script>"));
});

test("saved Mendeley references restore only an id and title", () => {
  assert.deepEqual(readMendeleyReference(JSON.stringify({ id: ID(1), title: "T", url: "http://evil" })), { id: ID(1), title: "T" });
  assert.equal(readMendeleyReference(JSON.stringify({ id: "../../etc", title: "T" })), null);
  assert.equal(readMendeleyReference("not json"), null);
});
