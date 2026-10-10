"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  LoaderCircle,
  RefreshCw,
  Search,
} from "lucide-react";
import type {
  ZoteroLibraries,
  ZoteroPage,
  ZoteroPdf,
} from "@/lib/zotero-types";
import { zoteroSourceId } from "@/lib/zotero-types";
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
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [start, setStart] = useState(0);
  const [previous, setPrevious] = useState<number[]>([]);
  const [result, setResult] = useState<ZoteroPage | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState("");
  const [openError, setOpenError] = useState("");
  const openController = useRef<AbortController | null>(null);
  const bootstrap = useRef<ZoteroLibraries | null>(null);
  const appliedRefresh = useRef(-1);

  useEffect(() => {
    const nextSearch = query.trim();
    if (nextSearch === search) return;
    openController.current?.abort();
    setOpening("");
    const timer = setTimeout(() => {
      setSearch(nextSearch);
      setStart(0);
      setPrevious([]);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, search]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setOpenError("");
    setResult(null);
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
          setConnection(connected);
        }
        const currentLibrary = connected.libraries.some(
          (value) => value.id === library,
        )
          ? library
          : "user";
        if (currentLibrary !== library) {
          setLibrary(currentLibrary);
          return;
        }
        const params = new URLSearchParams({
          library: currentLibrary,
          q: search,
          start: String(start),
        });
        if (connected.serverId) params.set("serverId", connected.serverId);
        const page = await getJson<ZoteroPage>(
          `/api/zotero/items?${params}`,
          controller.signal,
        );
        controller.signal.throwIfAborted();
        setResult(page);
      } catch (error) {
        if (!controller.signal.aborted)
          setError(
            error instanceof Error
              ? error.message
              : "Zotero 연결에 실패했습니다.",
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [library, search, start, refresh]);
  useEffect(() => () => openController.current?.abort(), []);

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
      <div className="library-search">
        <Search size={17} />
        <input
          aria-label="Zotero 라이브러리 검색"
          placeholder="논문 제목으로 검색…"
          maxLength={200}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="zotero-controls">
        {connection && connection.libraries.length > 1 ? (
          <select
            aria-label="Zotero 라이브러리 선택"
            value={library}
            onChange={(event) => {
              openController.current?.abort();
              setOpening("");
              setLibrary(event.target.value);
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
      {loading ? (
        <div className="library-state" role="status">
          <LoaderCircle size={20} className="spin" />
          Zotero를 불러오는 중
        </div>
      ) : error ? (
        <div className="library-state zotero-error" role="alert">
          <p>{error}</p>
          <p>
            Zotero 설정 → 고급에서 ‘이 컴퓨터의 다른 응용 프로그램이 Zotero와
            통신하도록 허용’을 켜 주세요.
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
            <div className="inline-error" role="alert">
              {openError}
            </div>
          )}
          {!result?.items.length && (
            <div className="library-state">
              {result?.nextStart !== null && result?.nextStart !== undefined
                ? "이 페이지에 PDF가 없습니다."
                : search
                  ? "검색 결과에 PDF가 없습니다."
                  : "PDF 첨부 파일이 없습니다."}
            </div>
          )}
          {result?.items.map((pdf) => (
            <button
              className="library-paper zotero-paper"
              key={pdf.key}
              data-zotero-key={pdf.key}
              title={`${pdf.title} · ${pdf.name}`}
              disabled={!!opening}
              onClick={() => void open(pdf)}
            >
              <span className="library-file-icon">
                <FileText size={21} />
              </span>
              <span>
                <strong>{pdf.title}</strong>
              </span>
              {opening === pdf.key ? (
                <LoaderCircle size={17} className="spin" />
              ) : activeId === zoteroSourceId(pdf) ? (
                <Check size={17} />
              ) : (
                <ArrowRight size={17} />
              )}
            </button>
          ))}
          {(previous.length > 0 || result?.nextStart != null) && (
            <div className="zotero-pagination">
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
  );
}
