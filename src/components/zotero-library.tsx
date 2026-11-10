"use client";
import { cn } from "@/lib/utils";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Folder,
  LoaderCircle,
  RefreshCw,
  Search,
} from "lucide-react";
import type {
  ZoteroLibraries,
  ZoteroCollection,
  ZoteroCollections,
  ZoteroPage,
  ZoteroPdf,
} from "@/lib/zotero-types";
import { zoteroCollectionTree, zoteroSourceId } from "@/lib/zotero-types";
import { Button } from "./ui/button";

async function getJson<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, cache: "no-store" });
  const body = await response.json();
  if (!response.ok)
    throw new Error(
      typeof body.error === "string"
        ? body.error
        : "Zotero에 연결할 수 없습니다.",
    );
  return body as T;
}

export default function ZoteroLibrary({
  activeId,
  onOpen,
}: {
  activeId: string;
  onOpen: (pdf: ZoteroPdf, signal: AbortSignal) => Promise<void>;
}) {
  const [connection, setConnection] = useState<ZoteroLibraries | null>(null);
  const [library, setLibrary] = useState("user");
  const [collection, setCollection] = useState("");
  const [collections, setCollections] = useState<ZoteroCollection[] | null>(
    null,
  );
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [start, setStart] = useState(0);
  const [previous, setPrevious] = useState<number[]>([]);
  const [response, setResponse] = useState<{
    scope: string;
    page: ZoteroPage;
  } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [failure, setFailure] = useState<{
    scope: string;
    message: string;
  } | null>(null);
  const [opening, setOpening] = useState("");
  const [openError, setOpenError] = useState("");
  const openController = useRef<AbortController | null>(null);
  const bootstrap = useRef<ZoteroLibraries | null>(null);
  const appliedRefresh = useRef(-1);
  const collectionCache = useRef(new Map<string, ZoteroCollections>());
  const collectionRows = useMemo(
    () => zoteroCollectionTree(collections || []),
    [collections],
  );
  const scope = JSON.stringify([library, collection, search, start, refresh]);
  const result = response?.scope === scope ? response.page : null;
  const error = failure?.scope === scope ? failure.message : "";
  const loading = !result && !error;

  useEffect(() => {
    const nextSearch = query.trim();
    if (nextSearch === search) return;
    const timer = setTimeout(() => {
      setSearch(nextSearch);
      setStart(0);
      setPrevious([]);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, search]);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        let connected = bootstrap.current;
        if (!connected || appliedRefresh.current !== refresh) {
          connected = await getJson<ZoteroLibraries>(
            "/api/zotero/libraries",
            controller.signal,
          );
          controller.signal.throwIfAborted();
          bootstrap.current = connected;
          appliedRefresh.current = refresh;
          collectionCache.current.clear();
          setConnection(connected);
        }
        const currentLibrary = connected.libraries.some(
          (value) => value.id === library,
        )
          ? library
          : "user";
        if (currentLibrary !== library) {
          setLibrary(currentLibrary);
          setCollection("");
          setCollections(null);
          setStart(0);
          setPrevious([]);
          return;
        }
        let available = collectionCache.current.get(currentLibrary);
        if (!available) {
          const params = new URLSearchParams({ library: currentLibrary });
          if (connected.serverId) params.set("serverId", connected.serverId);
          available = await getJson<ZoteroCollections>(
            `/api/zotero/collections?${params}`,
            controller.signal,
          );
          controller.signal.throwIfAborted();
          collectionCache.current.set(currentLibrary, available);
        }
        setCollections(available.collections);
        if (
          collection &&
          !available.collections.some((value) => value.key === collection)
        ) {
          setCollection("");
          setStart(0);
          setPrevious([]);
          return;
        }
        const params = new URLSearchParams({
          library: currentLibrary,
          q: search,
          start: String(start),
        });
        if (collection) params.set("collection", collection);
        if (connected.serverId) params.set("serverId", connected.serverId);
        const page = await getJson<ZoteroPage>(
          `/api/zotero/items?${params}`,
          controller.signal,
        );
        controller.signal.throwIfAborted();
        setResponse({ scope, page });
        setFailure(null);
        setOpenError("");
      } catch (error) {
        if (!controller.signal.aborted)
          setFailure({
            scope,
            message:
              error instanceof Error
                ? error.message
                : "Zotero 연결에 실패했습니다.",
          });
      }
    })();
    return () => controller.abort();
  }, [library, collection, search, start, refresh, scope]);
  useEffect(() => () => openController.current?.abort(), []);

  const chooseCollection = (key: string) => {
    openController.current?.abort();
    setOpening("");
    setOpenError("");
    setCollection(key);
    setStart(0);
    setPrevious([]);
  };

  const open = async (pdf: ZoteroPdf) => {
    openController.current?.abort();
    const controller = new AbortController();
    openController.current = controller;
    setOpening(pdf.key);
    setOpenError("");
    try {
      await onOpen(pdf, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted)
        setOpenError(
          error instanceof Error ? error.message : "PDF를 열 수 없습니다.",
        );
    } finally {
      if (!controller.signal.aborted) setOpening("");
    }
  };

  return (
    <div className="zotero-library" aria-busy={loading}>
      <div
        className={cn(
          "library-search flex gap-[9px] items-center py-[11px] px-3 text-muted-foreground border border-solid border-border rounded-[6px] mb-4.5",
          "[&_input]:flex-1 [&_input]:border-0 [&_input]:bg-transparent [&_input]:text-[12px] [&_input]:min-w-0",
        )}
      >
        <Search size={17} />
        <input
          aria-label="Zotero 라이브러리 검색"
          placeholder={
            collection ? "선택한 컬렉션에서 검색…" : "논문 제목으로 검색…"
          }
          maxLength={200}
          value={query}
          onChange={(event) => {
            openController.current?.abort();
            setOpening("");
            setQuery(event.target.value);
          }}
        />
      </div>
      <div
        className={cn(
          "zotero-controls flex items-center justify-between gap-3 mb-2.5 text-[12px] text-subtle",
          "[&_select]:min-w-0 [&_select]:max-w-[calc(100%_-_44px)] [&_select]:py-[7px] [&_select]:px-2.5 [&_select]:border [&_select]:border-solid [&_select]:border-border [&_select]:rounded-[6px]",
          "[&_select]:text-foreground [&_select]:bg-background [&_select]:text-[12px]",
        )}
      >
        {connection && connection.libraries.length > 1 ? (
          <select
            aria-label="Zotero 라이브러리 선택"
            value={library}
            onChange={(event) => {
              openController.current?.abort();
              setOpening("");
              setLibrary(event.target.value);
              setCollection("");
              setCollections(null);
              setStart(0);
              setPrevious([]);
            }}
          >
            {connection.libraries.map((value) => (
              <option value={value.id} key={value.id}>
                {value.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="zotero-connection">
            {!error && connection ? "연결됨 · 읽기 전용" : "읽기 전용"}
          </span>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Zotero 새로고침"
          title="새로고침"
          onClick={() => {
            openController.current?.abort();
            setOpening("");
            setStart(0);
            setPrevious([]);
            setRefresh((value) => value + 1);
          }}
        >
          <RefreshCw size={15} />
        </Button>
      </div>
      <div
        className={cn(
          "zotero-browser",
          collections !== null &&
            "grid grid-cols-[168px_minmax(0,1fr)] gap-4 mobile:grid-cols-1",
        )}
      >
        {collections !== null && (
          <>
            <nav
              aria-label="Zotero 컬렉션"
              className="zotero-collections min-w-0 border-r border-border pr-3 mobile:hidden"
            >
              <p className="mb-2 text-[11px] font-medium text-subtle">컬렉션</p>
              <div className="max-h-96 overflow-y-auto">
                <button
                  className={cn(
                    "flex w-full items-center gap-2 rounded-[5px] px-2 py-2 text-left text-[12px] text-foreground hover:bg-accent",
                    !collection && "bg-accent font-medium",
                  )}
                  aria-pressed={!collection}
                  onClick={() => chooseCollection("")}
                >
                  <FileText size={14} className="shrink-0 text-subtle" />
                  전체 논문
                </button>
                {collectionRows.map((value) => (
                  <button
                    key={value.key}
                    className={cn(
                      "zotero-collection flex w-full items-center gap-2 rounded-[5px] py-2 pr-2 text-left text-[12px] text-foreground hover:bg-accent",
                      collection === value.key && "bg-accent font-medium",
                    )}
                    style={{ paddingLeft: 8 + Math.min(value.depth, 6) * 12 }}
                    title={value.name}
                    aria-pressed={collection === value.key}
                    data-collection-key={value.key}
                    data-depth={value.depth}
                    onClick={() => chooseCollection(value.key)}
                  >
                    <Folder size={14} className="shrink-0 text-subtle" />
                    <span className="min-w-0 truncate">{value.name}</span>
                  </button>
                ))}
                {!collectionRows.length && (
                  <p className="px-2 py-3 text-[12px] text-subtle">
                    컬렉션이 없습니다.
                  </p>
                )}
              </div>
            </nav>
            <label className="hidden min-w-0 items-center gap-2 text-[12px] text-subtle mobile:flex">
              <Folder size={15} className="shrink-0" />
              <select
                className="min-w-0 flex-1 rounded-[6px] border border-border bg-background px-2.5 py-2 text-[12px] text-foreground"
                aria-label="Zotero 컬렉션 선택"
                value={collection}
                onChange={(event) => chooseCollection(event.target.value)}
              >
                <option value="">전체 논문</option>
                {collectionRows.map((value) => (
                  <option
                    key={value.key}
                    value={value.key}
                  >{`${"　".repeat(Math.min(value.depth, 6))}${value.name}`}</option>
                ))}
              </select>
            </label>
          </>
        )}
        <div className="zotero-results min-w-0">
          {loading ? (
            <div
              className="library-state flex items-center justify-center flex-col gap-3 min-h-30 py-6 px-3.5 text-center text-[12px] text-subtle leading-[1.7]"
              role="status"
            >
              <LoaderCircle size={20} className="spin animate-reader-spin" />
              Zotero를 불러오는 중
            </div>
          ) : error ? (
            <div
              className={cn(
                "library-state flex justify-center flex-col gap-3 min-h-30 py-6 px-3.5 text-center text-[12px] text-subtle leading-[1.7] zotero-error items-stretch",
                "[&_p]:m-0",
                "[&_button]:self-center",
              )}
              role="alert"
            >
              <p>{error}</p>
              <p>
                Zotero 설정 → 고급에서 ‘이 컴퓨터의 다른 응용 프로그램이
                Zotero와 통신하도록 허용’을 켜 주세요.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setRefresh((value) => value + 1)}
              >
                다시 연결
              </Button>
            </div>
          ) : (
            <>
              {openError && (
                <div
                  className={cn(
                    "inline-error flex items-center gap-3 p-3 bg-[#fbf2ee] border border-solid border-[#efdfd6] rounded-[5px] text-[#9a5a44] dark:text-[#e3b3a2] text-[12px] mt-[15px] leading-[1.7]",
                    "[&_button]:text-[#84432f] dark:[&_button]:text-[#f0c9bc] [&_button]:text-[11px] [&_button]:underline [&_button]:shrink-0",
                    "dark:bg-[#392e2b] dark:border-[#584237]",
                  )}
                  role="alert"
                >
                  {openError}
                </div>
              )}
              {!result?.items.length && (
                <div className="library-state flex items-center justify-center flex-col gap-3 min-h-30 py-6 px-3.5 text-center text-[12px] text-subtle leading-[1.7]">
                  {result?.nextStart !== null && result?.nextStart !== undefined
                    ? "이 페이지에 PDF가 없습니다."
                    : search
                      ? "검색 결과에 PDF가 없습니다."
                      : collection
                        ? "이 컬렉션에 PDF 첨부 파일이 없습니다."
                        : "PDF 첨부 파일이 없습니다."}
                </div>
              )}
              {result?.items.map((pdf) => (
                <button
                  className={cn(
                    "library-paper border-0 flex w-full gap-[13px] items-center py-3.5 px-2.5 text-left border-b-1 border-solid border-b-border rounded-[5px]",
                    "[&:hover]:bg-accent",
                    "[&_>_span:nth-child(2)]:min-w-0",
                    "[&_strong]:block [&_strong]:text-foreground [&_strong]:text-[12px] [&_strong]:font-medium [&_strong]:text-ellipsis [&_strong]:overflow-hidden [&_strong]:whitespace-nowrap [&_strong]:max-w-95",
                    "[&_>_svg]:ml-auto [&_>_svg]:text-muted-foreground",
                    "mobile:[&_strong]:max-w-[235px]",
                    "zotero-paper",
                    "[&:disabled]:opacity-65 [&:disabled]:cursor-wait",
                  )}
                  key={pdf.key}
                  data-zotero-key={pdf.key}
                  title={`${pdf.title} · ${pdf.name}`}
                  disabled={!!opening}
                  onClick={() => void open(pdf)}
                >
                  <span className="library-file-icon w-7 h-7 grid place-items-center text-muted-foreground">
                    <FileText size={21} />
                  </span>
                  <span>
                    <strong>{pdf.title}</strong>
                  </span>
                  {opening === pdf.key ? (
                    <LoaderCircle
                      size={17}
                      className="spin animate-reader-spin"
                    />
                  ) : activeId === zoteroSourceId(pdf) ? (
                    <Check size={17} />
                  ) : (
                    <ArrowRight size={17} />
                  )}
                </button>
              ))}
              {(previous.length > 0 || result?.nextStart != null) && (
                <div className="zotero-pagination flex items-center justify-between gap-3 text-[12px] text-subtle mt-4 mr-0 mb-0 ml-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Zotero 이전 페이지"
                    disabled={!previous.length || !!opening}
                    onClick={() => {
                      setStart(previous.at(-1)!);
                      setPrevious((values) => values.slice(0, -1));
                    }}
                  >
                    <ChevronLeft size={15} />
                    이전
                  </Button>
                  <span>{previous.length + 1}페이지</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Zotero 다음 페이지"
                    disabled={result?.nextStart == null || !!opening}
                    onClick={() => {
                      setPrevious((values) => [...values, start]);
                      setStart(result!.nextStart!);
                    }}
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
