"use client";
import { cn } from "@/lib/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Folder,
  LoaderCircle,
  RefreshCw,
  Search,
} from "lucide-react";
import {
  mendeleyFolderTree,
  mendeleySourceId,
  type MendeleyDocument,
  type MendeleyFolder,
  type MendeleyPage,
  type MendeleyReference,
  type MendeleyStatus,
} from "@/lib/mendeley-types";
import { Button } from "./ui/button";

async function getJson<T>(path: string, signal?: AbortSignal, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { signal, cache: "no-store", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw Object.assign(
      new Error(typeof body.error === "string" ? body.error : "Mendeley에 연결할 수 없습니다."),
      { code: body.code as string | undefined },
    );
  return body as T;
}

const stateClassName =
  "library-state flex items-center justify-center flex-col gap-3 min-h-30 py-6 px-3.5 text-center text-[12px] text-subtle leading-[1.7]";
const fieldClassName =
  "w-full border border-solid border-border bg-background py-2.5 px-3 rounded-[6px] text-[12px] focus:border-primary";

export default function MendeleyLibrary({
  activeId,
  onOpen,
}: {
  activeId: string;
  onOpen: (document: MendeleyReference, signal: AbortSignal) => Promise<void>;
}) {
  const [status, setStatus] = useState<MendeleyStatus | null>(null);
  const [statusError, setStatusError] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [editing, setEditing] = useState(false);
  const [working, setWorking] = useState("");
  const [setupError, setSetupError] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [folders, setFolders] = useState<MendeleyFolder[] | null>(null);
  const [folder, setFolder] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [start, setStart] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [response, setResponse] = useState<{ scope: string; page: MendeleyPage } | null>(null);
  const [failure, setFailure] = useState<{ scope: string; message: string } | null>(null);
  const [opening, setOpening] = useState("");
  const [openError, setOpenError] = useState("");
  const openController = useRef<AbortController | null>(null);
  const appliedRefresh = useRef(0);
  const folderRows = useMemo(() => mendeleyFolderTree(folders || []), [folders]);
  const scope = JSON.stringify([folder, search, start, refresh]);
  const result = response?.scope === scope ? response.page : null;
  const error = failure?.scope === scope ? failure.message : "";
  const loading = !!status?.connected && !result && !error;

  const loadStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await getJson<MendeleyStatus>("/api/mendeley/status", signal);
      setStatus(next);
      setStatusError("");
      return next;
    } catch (error) {
      if (!signal?.aborted)
        setStatusError(error instanceof Error ? error.message : "Mendeley 상태를 확인할 수 없습니다.");
      return null;
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => loadStatus(controller.signal));
    return () => controller.abort();
  }, [loadStatus]);
  // Login finishes in another window or the system browser, so poll until it does.
  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    const check = async () => {
      const next = await loadStatus(controller.signal);
      if (next?.connected) setWaiting(false);
    };
    const timer = setInterval(() => void check(), 2000);
    const stop = setTimeout(() => setWaiting(false), 10 * 60 * 1000);
    window.addEventListener("focus", check);
    return () => {
      controller.abort();
      clearInterval(timer);
      clearTimeout(stop);
      window.removeEventListener("focus", check);
    };
  }, [waiting, loadStatus]);
  useEffect(() => {
    const next = query.trim();
    if (next === search) return;
    const timer = setTimeout(() => {
      setSearch(next);
      setStart(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, search]);
  const connected = !!status?.connected;
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const params = new URLSearchParams({ q: search, start: String(start) });
        if (folder) params.set("folder", folder);
        if (appliedRefresh.current !== refresh) params.set("refresh", "1");
        const [page, available] = await Promise.all([
          getJson<MendeleyPage>(`/api/mendeley/documents?${params}`, controller.signal),
          folders === null || appliedRefresh.current !== refresh
            ? getJson<{ folders: MendeleyFolder[] }>("/api/mendeley/folders", controller.signal)
            : null,
        ]);
        controller.signal.throwIfAborted();
        appliedRefresh.current = refresh;
        if (available) setFolders(available.folders);
        setResponse({ scope, page });
        setFailure(null);
      } catch (error) {
        if (controller.signal.aborted) return;
        if ((error as { code?: string }).code === "auth") {
          void loadStatus();
          return;
        }
        setFailure({ scope, message: error instanceof Error ? error.message : "Mendeley 연결에 실패했습니다." });
      }
    })();
    return () => controller.abort();
    // `folders` is only read to decide whether the first load still needs it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, folder, search, start, refresh, scope, loadStatus]);
  useEffect(() => () => openController.current?.abort(), []);

  const saveCredentials = async () => {
    setWorking("save");
    setSetupError("");
    try {
      await getJson("/api/mendeley/config", undefined, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, clientSecret }),
      });
      setClientSecret("");
      setEditing(false);
      await loadStatus();
    } catch (error) {
      setSetupError(error instanceof Error ? error.message : "저장하지 못했습니다.");
    } finally {
      setWorking("");
    }
  };
  const connect = async () => {
    setWorking("connect");
    setSetupError("");
    try {
      const { url } = await getJson<{ url: string }>("/api/mendeley/authorize");
      window.open(url, "_blank", "noopener,noreferrer");
      setWaiting(true);
    } catch (error) {
      setSetupError(error instanceof Error ? error.message : "Mendeley 로그인을 시작할 수 없습니다.");
    } finally {
      setWorking("");
    }
  };
  const disconnect = async () => {
    openController.current?.abort();
    setWorking("disconnect");
    try {
      await getJson("/api/mendeley/disconnect", undefined, { method: "POST" });
    } catch {}
    setFolders(null);
    setResponse(null);
    setFolder("");
    setStart(0);
    await loadStatus();
    setWorking("");
  };
  const chooseFolder = (id: string) => {
    openController.current?.abort();
    setOpening("");
    setOpenError("");
    setFolder(id);
    setStart(0);
  };
  const open = async (document: MendeleyDocument) => {
    openController.current?.abort();
    const controller = new AbortController();
    openController.current = controller;
    setOpening(document.id);
    setOpenError("");
    try {
      await onOpen({ id: document.id, title: document.title }, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted)
        setOpenError(error instanceof Error ? error.message : "PDF를 열 수 없습니다.");
    } finally {
      if (!controller.signal.aborted) setOpening("");
    }
  };

  if (!status)
    return (
      <div className={stateClassName} role={statusError ? "alert" : "status"}>
        {statusError ? (
          <>
            <p className="m-0">{statusError}</p>
            <Button variant="outline" size="sm" onClick={() => void loadStatus()}>
              다시 확인
            </Button>
          </>
        ) : (
          <>
            <LoaderCircle size={20} className="spin animate-reader-spin" />
            Mendeley 연결 상태를 확인하는 중
          </>
        )}
      </div>
    );

  if (!status.connected) {
    const showForm = !status.managed && (!status.configured || editing);
    return (
      <div className="mendeley-setup text-[12px] leading-[1.75] text-subtle">
        <h3 className="m-0 mb-2 text-[13px] font-semibold text-foreground">
          Mendeley 서지 목록 연결
        </h3>
        <p className="m-0 mb-3">
          Mendeley는 로컬 연동을 제공하지 않아 계정에 로그인해 서지 목록을 읽어 옵니다.
          읽기 전용으로만 사용하며 Lumen의 노트와 답변은 Mendeley로 보내지 않습니다.
        </p>
        {showForm ? (
          <>
            <ol className="m-0 mb-3 pl-[18px] [&_li]:mb-1.5">
              <li>
                <a
                  className="inline-flex items-center gap-1 text-foreground underline underline-offset-[3px]"
                  href="https://dev.mendeley.com/myapps.html"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  dev.mendeley.com → My Apps <ExternalLink size={12} />
                </a>
                에서 애플리케이션을 등록합니다.
              </li>
              <li>
                Redirect URL에 아래 주소를 그대로 입력합니다.
                <code className="mendeley-redirect mt-1.5 block select-all break-all rounded-[5px] bg-accent p-2 text-[12px] text-foreground">
                  {status.redirectUri}
                </code>
              </li>
              <li>발급된 ID와 Secret을 아래에 입력합니다. 이 컴퓨터에만 저장됩니다.</li>
            </ol>
            <form
              className="flex flex-col gap-2.5"
              onSubmit={(event) => {
                event.preventDefault();
                void saveCredentials();
              }}
            >
              <input
                className={fieldClassName}
                aria-label="Mendeley 애플리케이션 ID"
                placeholder="애플리케이션 ID (숫자)"
                inputMode="numeric"
                autoComplete="off"
                maxLength={12}
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
              />
              <input
                className={fieldClassName}
                aria-label="Mendeley 애플리케이션 Secret"
                placeholder="Secret"
                type="password"
                autoComplete="off"
                maxLength={200}
                value={clientSecret}
                onChange={(event) => setClientSecret(event.target.value)}
              />
              <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={!clientId.trim() || !clientSecret.trim() || !!working}>
                  {working === "save" && <LoaderCircle size={14} className="animate-reader-spin" />}
                  저장
                </Button>
                {status.configured && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
                    취소
                  </Button>
                )}
              </div>
            </form>
          </>
        ) : (
          <>
            <p className="m-0 mb-3">
              애플리케이션이 등록되어 있습니다. 로그인 창에서 접근을 허용하면 목록이 표시됩니다.
              로그인에 실패하면 Mendeley에 등록한 Redirect URL이{" "}
              <code className="mendeley-redirect select-all break-all rounded-[4px] bg-accent px-1 py-0.5 text-foreground">
                {status.redirectUri}
              </code>
              와 같은지 확인해 주세요.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={!!working} onClick={() => void connect()}>
                {(working === "connect" || waiting) && <LoaderCircle size={14} className="animate-reader-spin" />}
                {waiting ? "로그인 완료를 기다리는 중…" : "Mendeley 로그인"}
              </Button>
              {!status.managed && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setWaiting(false);
                    setEditing(true);
                  }}
                >
                  ID·Secret 다시 입력
                </Button>
              )}
            </div>
          </>
        )}
        {setupError && (
          <p className="mt-3 mb-0 text-[#9a5a44] dark:text-[#e3b3a2]" role="alert">
            {setupError}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="mendeley-library" aria-busy={loading}>
      <div
        className={cn(
          "library-search flex gap-[9px] items-center py-[11px] px-3 text-muted-foreground border border-solid border-border rounded-[6px] mb-4.5",
          "[&_input]:flex-1 [&_input]:border-0 [&_input]:bg-transparent [&_input]:text-[12px] [&_input]:min-w-0",
        )}
      >
        <Search size={17} />
        <input
          aria-label="Mendeley 서지 검색"
          placeholder={folder ? "선택한 폴더에서 검색…" : "제목·저자·연도·학술지로 검색…"}
          maxLength={200}
          value={query}
          onChange={(event) => {
            openController.current?.abort();
            setOpening("");
            setQuery(event.target.value);
          }}
        />
      </div>
      <div className="mendeley-controls mb-2.5 flex items-center justify-between gap-3 text-[12px] text-subtle">
        <span className="min-w-0 truncate">
          {status.name ? `${status.name} · ` : ""}읽기 전용
          {result ? ` · ${result.total.toLocaleString("ko-KR")}건` : ""}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="sm" disabled={!!working} onClick={() => void disconnect()}>
            연결 해제
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Mendeley 새로고침"
            title="새로고침"
            onClick={() => {
              openController.current?.abort();
              setOpening("");
              setStart(0);
              setRefresh((value) => value + 1);
            }}
          >
            <RefreshCw size={15} />
          </Button>
        </span>
      </div>
      <div
        className={cn(
          "mendeley-browser",
          folderRows.length > 0 && "grid grid-cols-[168px_minmax(0,1fr)] gap-4 mobile:grid-cols-1",
        )}
      >
        {folderRows.length > 0 && (
          <>
            <nav aria-label="Mendeley 폴더" className="min-w-0 border-r border-border pr-3 mobile:hidden">
              <p className="mb-2 text-[11px] font-medium text-subtle">폴더</p>
              <div className="max-h-96 overflow-y-auto">
                <button
                  className={cn(
                    "flex w-full items-center gap-2 rounded-[5px] px-2 py-2 text-left text-[12px] text-foreground hover:bg-accent",
                    !folder && "bg-accent font-medium",
                  )}
                  aria-pressed={!folder}
                  onClick={() => chooseFolder("")}
                >
                  <FileText size={14} className="shrink-0 text-subtle" />
                  전체 서지
                </button>
                {folderRows.map((value) => (
                  <button
                    key={value.id}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-[5px] py-2 pr-2 text-left text-[12px] text-foreground hover:bg-accent",
                      folder === value.id && "bg-accent font-medium",
                    )}
                    style={{ paddingLeft: 8 + Math.min(value.depth, 6) * 12 }}
                    title={value.name}
                    aria-pressed={folder === value.id}
                    onClick={() => chooseFolder(value.id)}
                  >
                    <Folder size={14} className="shrink-0 text-subtle" />
                    <span className="min-w-0 truncate">{value.name}</span>
                  </button>
                ))}
              </div>
            </nav>
            <label className="hidden min-w-0 items-center gap-2 text-[12px] text-subtle mobile:flex">
              <Folder size={15} className="shrink-0" />
              <select
                className="min-w-0 flex-1 rounded-[6px] border border-border bg-background px-2.5 py-2 text-[12px] text-foreground"
                aria-label="Mendeley 폴더 선택"
                value={folder}
                onChange={(event) => chooseFolder(event.target.value)}
              >
                <option value="">전체 서지</option>
                {folderRows.map((value) => (
                  <option key={value.id} value={value.id}>
                    {`${"　".repeat(Math.min(value.depth, 6))}${value.name}`}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <div className="mendeley-results min-w-0">
          {loading ? (
            <div className={stateClassName} role="status">
              <LoaderCircle size={20} className="spin animate-reader-spin" />
              Mendeley 서지 목록을 불러오는 중
            </div>
          ) : error ? (
            <div className={cn(stateClassName, "[&_p]:m-0")} role="alert">
              <p>{error}</p>
              <Button variant="outline" size="sm" onClick={() => setRefresh((value) => value + 1)}>
                다시 시도
              </Button>
            </div>
          ) : (
            <>
              {openError && (
                <div
                  className="inline-error mb-2 rounded-[5px] border border-solid border-[#efdfd6] bg-[#fbf2ee] p-3 text-[12px] leading-[1.7] text-[#9a5a44] dark:border-[#584237] dark:bg-[#392e2b] dark:text-[#e3b3a2]"
                  role="alert"
                >
                  {openError}
                </div>
              )}
              {result?.truncated && (
                <p className="m-0 mb-2 text-[11px] text-muted-foreground">
                  최근 수정한 5,000건까지만 표시합니다.
                </p>
              )}
              {!result?.items.length && (
                <div className={stateClassName}>
                  {search ? "검색 결과가 없습니다." : folder ? "이 폴더에 서지가 없습니다." : "서지가 없습니다."}
                </div>
              )}
              {result?.items.map((document) => {
                const detail = [document.authors, document.year, document.source].filter(Boolean).join(" · ");
                return (
                  <button
                    className={cn(
                      "mendeley-paper border-0 flex w-full gap-[13px] items-center py-3 px-2.5 text-left border-b-1 border-solid border-b-border rounded-[5px]",
                      "[&:hover:not(:disabled)]:bg-accent",
                      "[&_>_svg]:ml-auto [&_>_svg]:text-muted-foreground",
                      "[&:disabled]:opacity-100 [&:disabled]:cursor-default",
                    )}
                    key={document.id}
                    title={document.hasFile ? `${document.title} · PDF 열기` : "Mendeley에 첨부된 PDF가 없습니다"}
                    disabled={!!opening || !document.hasFile}
                    onClick={() => void open(document)}
                  >
                    <span
                      className={cn(
                        "library-file-icon w-7 h-7 grid place-items-center text-muted-foreground",
                        !document.hasFile && "opacity-35",
                      )}
                    >
                      <FileText size={21} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-[12px] font-medium text-foreground">
                        {document.title}
                      </strong>
                      <span className="mt-0.5 block truncate text-[11px] text-subtle">
                        {detail || "서지 정보 없음"}
                      </span>
                    </span>
                    {!document.hasFile ? (
                      <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">PDF 없음</span>
                    ) : opening === document.id ? (
                      <LoaderCircle size={17} className="spin animate-reader-spin" />
                    ) : activeId === mendeleySourceId(document) ? (
                      <Check size={17} />
                    ) : (
                      <ArrowRight size={17} />
                    )}
                  </button>
                );
              })}
              {result && (start > 0 || result.nextStart != null) && (
                <div className="mt-4 flex items-center justify-between gap-3 text-[12px] text-subtle">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Mendeley 이전 페이지"
                    disabled={start === 0 || !!opening}
                    onClick={() => setStart(Math.max(0, start - 30))}
                  >
                    <ChevronLeft size={15} />
                    이전
                  </Button>
                  <span>
                    {start + 1}–{start + result.items.length} / {result.total.toLocaleString("ko-KR")}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Mendeley 다음 페이지"
                    disabled={result.nextStart == null || !!opening}
                    onClick={() => setStart(result.nextStart!)}
                  >
                    다음
                    <ChevronRight size={15} />
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
