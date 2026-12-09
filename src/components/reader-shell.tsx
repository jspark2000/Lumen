"use client";
import {
  documentLoadingClassName,
  secondaryButtonClassName,
  iconButtonClassName,
  primaryButtonClassName,
} from "./reader-styles";

import dynamic from "next/dynamic";
import NextImage from "next/image";
import SearchHighlight from "./search-highlight";
import { textMatches } from "@/lib/text-search";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Command,
  FileText,
  Image as ImageIcon,
  Languages,
  Library,
  List,
  LoaderCircle,
  Maximize2,
  MessageCircle,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Scan,
  Sigma,
  Search,
  Settings2,
  Sparkles,
  Square,
  StickyNote,
  Sun,
  Table2,
  Terminal,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ViewerHandle } from "./pdf-viewer";
import type {
  AIRequest,
  CodexStatus,
  Message,
  Note,
  PaperData,
  PaperSource,
  Rect,
  SavedPaper,
  PaperMetadata,
  Figure,
  Equation,
  CodexModel,
} from "@/lib/types";
import { buildContext } from "@/lib/pdf-data";
import { buildFullSummaryContext } from "@/lib/full-summary";
import { buildInitialRetrievalContext, localRetrievalSource } from "@/lib/paper-retrieval";
import { boundHistory, buildLocalAIContext } from "@/lib/ai-context";
import { MAX_PDF_ZOOM, MIN_PDF_ZOOM } from "@/lib/pdf-navigation";
import {
  buildTranslationSource,
  TRANSLATION_POLICY_VERSION,
} from "@/lib/translation-source";
import { askCodex } from "@/lib/ai-client";
import { getPaper, listPapers, savePaper } from "@/lib/storage";
import { loadZoteroSource } from "@/lib/zotero-client";
import {
  readZoteroReference,
  zoteroSourceId,
  type ZoteroPdf,
} from "@/lib/zotero-types";
import { loadMendeleySource } from "@/lib/mendeley-client";
import { readMendeleyReference, mendeleySourceId, type MendeleyReference } from "@/lib/mendeley-types";
const LibraryDialog = dynamic(() => import("./library-dialog"));
import Markdown from "./lazy-markdown";
import StreamingMarkdown from "./streaming-markdown";
import { readReaderSession, writeReaderSession } from "@/lib/reader-storage";
import { createAnswerStream } from "@/lib/answer-stream";
import { createPaperContextClient } from "@/lib/paper-context-client";
import { answerMarkdownClassName } from "./markdown-styles";
import { useStableCallback } from "./use-stable-callback";
import Modal from "./modal";
import SelectionActions, { type SelectedPassage } from "./selection-actions";
import ModelControls from "./model-controls";
import TranslationModelControl from "./translation-model-control";
import AppearanceControls from "./appearance-controls";
import EquationIndex from "./equation-index";
import { useMacDesktop } from "./desktop-chrome";
const PromptSettings = dynamic(() => import("./prompt-settings"));
import { PROMPT_STORAGE_KEY, readPromptOverrides, requestPrompt, type PromptOverrides, type PromptProfile } from "@/lib/ai-prompts";
import DetachedWindow, { useDetachedWindows } from "./detached-window";
import AssistantWidthHandle from "./assistant-width-handle";
import {
  AI_PROVIDERS,
  DEFAULT_PREFERENCES,
  FONT_GROUPS,
  getAISettings,
  isValidModel,
  readPreferences,
  translationModelOf,
  type AIProvider,
  type ReaderPreferences,
} from "@/lib/preferences";

const PdfViewer = dynamic(() => import("./pdf-viewer"), {
  ssr: false,
  loading: () => (
    <div className={documentLoadingClassName}>
      <LoaderCircle className="spin animate-reader-spin" size={28} />
      <p>리더를 준비하고 있어요</p>
    </div>
  ),
});
const demo: PaperSource = {
  id: "demo-attention",
  name: "attention-is-all-you-need.pdf",
  file: "/attention-is-all-you-need.pdf",
};

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={cn(
        "brand flex gap-2 items-center text-foreground font-serif text-[30px] font-medium tracking-[-1.6px]",
        "[&.compact]:text-[0]",
        "dark:text-[#cacaca]",
        compact && "compact",
      )}
    >
      <span
        className={cn(
          "brand-mark relative inline-flex w-7 h-[29px] text-primary items-center -rotate-17",
          "[&_>_svg:first-child]:[fill:#9b9b9b]",
          "[&_>_svg:first-child]:[stroke:#9b9b9b]",
        )}
      >
        <Moon size={23} strokeWidth={1.5} />
        <Sparkles
          size={10}
          className={cn(
            "brand-star absolute top-[1px] right-[-2px] rotate-17",
            "[fill:var(--purple)]",
          )}
        />
      </span>
      {!compact && (
        <span>
          lumen<span className="brand-dot text-primary">.</span>
        </span>
      )}
    </div>
  );
}

export default function ReaderShell() {
  const [source, setSource] = useState<PaperSource>(demo);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [library, setLibrary] = useState<PaperMetadata[]>([]);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreVersion = useRef(0);
  const toast = useCallback((message: string) => setNotice(message), []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const version = restoreVersion.current;
    const id = localStorage.getItem("lumen-active-paper");
    const controller = new AbortController();
    if (id?.startsWith("zotero:")) {
      const pdf = readZoteroReference(
        localStorage.getItem("lumen-active-zotero"),
      );
      if (pdf && zoteroSourceId(pdf) === id)
        void loadZoteroSource(pdf, controller.signal)
          .then((next) => {
            if (
              !controller.signal.aborted &&
              restoreVersion.current === version
            )
              setSource(next);
          })
          .catch((error) => {
            if (
              !controller.signal.aborted &&
              restoreVersion.current === version
            )
              toast(
                error instanceof Error
                  ? error.message
                  : "Zotero PDF를 다시 열 수 없습니다.",
              );
          });
    } else if (id?.startsWith("mendeley:")) {
      const reference = readMendeleyReference(
        localStorage.getItem("lumen-active-mendeley"),
      );
      if (reference && mendeleySourceId(reference) === id)
        void loadMendeleySource(reference, controller.signal)
          .then((next) => {
            if (!controller.signal.aborted && restoreVersion.current === version)
              setSource(next);
          })
          .catch((error) => {
            if (!controller.signal.aborted && restoreVersion.current === version)
              toast(
                error instanceof Error
                  ? error.message
                  : "Mendeley PDF를 다시 열 수 없습니다.",
              );
          });
    } else if (id && id !== demo.id)
      getPaper(id)
        .then(async (paper) => {
          if (!paper) return;
          const bytes = new Uint8Array(await paper.blob.arrayBuffer());
          if (restoreVersion.current === version)
            setSource({
              id: paper.id,
              name: paper.name,
              file: { data: bytes },
              size: paper.size,
            });
        })
        .catch(() => {});
    return () => controller.abort();
  }, [toast]);
  const openZotero = async (pdf: ZoteroPdf, signal: AbortSignal) => {
    const version = ++restoreVersion.current;
    const next = await loadZoteroSource(pdf, signal);
    signal.throwIfAborted();
    if (restoreVersion.current !== version) return;
    setSource(next);
    try {
      localStorage.setItem("lumen-active-zotero", JSON.stringify(pdf));
      localStorage.setItem("lumen-active-paper", next.id);
    } catch {
      toast("브라우저에 최근 Zotero 항목을 저장하지 못했습니다.");
    }
    setLibraryOpen(false);
  };
  const openMendeley = async (reference: MendeleyReference, signal: AbortSignal) => {
    const version = ++restoreVersion.current;
    const next = await loadMendeleySource(reference, signal);
    signal.throwIfAborted();
    if (restoreVersion.current !== version) return;
    setSource(next);
    try {
      localStorage.setItem("lumen-active-mendeley", JSON.stringify(reference));
      localStorage.setItem("lumen-active-paper", next.id);
    } catch {
      toast("브라우저에 최근 Mendeley 항목을 저장하지 못했습니다.");
    }
    setLibraryOpen(false);
  };
  const openPaper = async (paper: PaperMetadata) => {
    const version = ++restoreVersion.current;
    const saved = await getPaper(paper.id);
    if (restoreVersion.current !== version) return;
    if (!saved) {
      toast("저장된 PDF를 찾을 수 없습니다.");
      return;
    }
    const bytes = new Uint8Array(await saved.blob.arrayBuffer());
    if (restoreVersion.current !== version) return;
    setSource({
      id: paper.id,
      name: paper.name,
      file: { data: bytes },
      size: paper.size,
    });
    localStorage.setItem("lumen-active-paper", paper.id);
    setLibraryOpen(false);
  };
  const upload = async (file?: File) => {
    if (!file || uploading) return;
    if (file.size > 100 * 1024 * 1024) {
      toast("100MB 이하의 PDF를 선택해 주세요.");
      return;
    }
    if (
      new TextDecoder().decode(await file.slice(0, 5).arrayBuffer()) !== "%PDF-"
    ) {
      toast("올바른 PDF 파일을 선택해 주세요.");
      return;
    }
    restoreVersion.current++;
    setUploading(true);
    try {
      const paper: SavedPaper = {
        id: crypto.randomUUID(),
        name: file.name,
        title: file.name.replace(/\.pdf$/i, ""),
        blob: file,
        updatedAt: Date.now(),
        size: file.size,
      };
      try {
        await savePaper(paper);
      } catch {
        toast(
          "브라우저에 PDF를 저장하지 못했습니다. 이번 세션에서는 읽을 수 있어요.",
        );
      }
      await openPaper(paper);
    } catch {
      toast("PDF를 읽을 수 없습니다. 다시 선택해 주세요.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };
  const showLibrary = () => {
    setLibraryOpen(true);
    listPapers()
      .then(setLibrary)
      .catch(() => toast("라이브러리를 불러올 수 없습니다."));
  };
  return (
    <>
      <input
        ref={inputRef}
        className="visually-hidden sr-only"
        aria-label="PDF 파일 선택"
        type="file"
        accept="application/pdf,.pdf"
        onChange={(event) => void upload(event.target.files?.[0])}
      />
      <Workspace
        key={source.id}
        source={source}
        uploading={uploading}
        onUpload={() => inputRef.current?.click()}
        onLibrary={showLibrary}
        onDrop={upload}
        toast={toast}
      />
      {notice && (
        <div
          className={cn(
            "toast fixed left-[50%] bottom-7.5 -translate-x-1/2 flex items-center gap-[9px] py-[13px] px-[17px] bg-[#4a4a4a] text-white z-200 rounded-[8px] shadow-[0_5px_25px_#2a2a2a30] text-[12px]",
            "max-w-[calc(100%_-_30px)] leading-[1.7]",
            "[&_>_svg]:text-[#c8c8c8]",
            "[&_button]:flex [&_button]:text-[#bbbbbb] [&_button]:ml-3",
          )}
          role="status"
        >
          <Sparkles size={16} />
          {notice}
          <button onClick={() => setNotice("")} aria-label="알림 닫기">
            <X size={15} />
          </button>
        </div>
      )}
      {libraryOpen && (
        <LibraryDialog
          papers={library}
          activeId={source.id}
          onClose={() => setLibraryOpen(false)}
          onUpload={() => inputRef.current?.click()}
          onDemo={() => {
            restoreVersion.current++;
            setSource(demo);
            localStorage.setItem("lumen-active-paper", demo.id);
            setLibraryOpen(false);
          }}
          onLocal={(paper) =>
            void openPaper(paper).catch(() => toast("이 PDF를 열 수 없습니다."))
          }
          onZotero={openZotero}
          onMendeley={openMendeley}
        />
      )}
    </>
  );
}

type SelectionModal = {
  id: string;
  kind: "text" | "figure";
  visualProfile?: "figure" | "table" | "equation" | "region";
  title: string;
  page: number;
  selection: string;
  origin?: "translation";
  sourceText?: string;
  image?: string;
  answer: string;
  question: string;
  error?: string;
  intent: "explain" | "chat" | "translate";
  history: { role: "user" | "assistant"; text: string }[];
};
type SummaryMode = "summary" | "brief-summary";
type Busy = { target: "chat" | "translation" | "modal" | SummaryMode; page: number };
type PaperSummary = { text: string; error?: string };
type SavedSession = {
  summary?: PaperSummary;
  briefSummary?: PaperSummary;
  messages: Message[];
  notes: Note[];
  translations: Record<number, string>;
  translationVersions?: Record<number, number>;
  bookmarked: boolean;
  page: number;
};

function Workspace({
  source,
  uploading,
  onUpload,
  onLibrary,
  onDrop,
  toast,
}: {
  source: PaperSource;
  uploading: boolean;
  onUpload: () => void;
  onLibrary: () => void;
  onDrop: (file?: File) => Promise<void>;
  toast: (message: string) => void;
}) {
  const [answerStream] = useState(createAnswerStream);
  const contextClient = useRef<ReturnType<typeof createPaperContextClient> | null>(null);
  const [data, setData] = useState<PaperData | null>(null);
  useEffect(() => {
    if (!data || data.complete === false) return;
    const client = createPaperContextClient(data);
    contextClient.current = client;
    return () => { client.dispose(); if (contextClient.current === client) contextClient.current = null; };
  }, [data]);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [zoom, setZoom] = useState(1);
  const [sidebar, setSidebar] = useState(true);
  const [leftTab, setLeftTab] = useState<"outline" | "figures" | "equations">("outline");
  const [tab, setTab] = useState<"chat" | "notes" | SummaryMode>("chat");
  const [summary, setSummary] = useState<PaperSummary>({ text: "" });
  const [briefSummary, setBriefSummary] = useState<PaperSummary>({ text: "" });
  const summaryMode: SummaryMode = tab === "brief-summary" ? "brief-summary" : "summary";
  const displayedSummary = summaryMode === "brief-summary" ? briefSummary : summary;
  const summaryTitle = summaryMode === "brief-summary" ? "세 줄 요약" : "논문 전체 요약";
  const [rightOpen, setRightOpen] = useState(true);
  const [status, setStatus] = useState<CodexStatus | null>(null);
  const [settings, setSettings] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [promptSettings, setPromptSettings] = useState(false);
  const [promptOverrides, setPromptOverrides] = useState<PromptOverrides>({});
  const [shortcuts, setShortcuts] = useState(false);
  const [model, setModel] = useState("");
  const [models, setModels] = useState<CodexModel[]>([]);
  const [preferences, setPreferences] =
    useState<ReaderPreferences>(DEFAULT_PREFERENCES);
  const ai = AI_PROVIDERS[preferences.aiProvider];
  const desktop = useMacDesktop();
  useEffect(() => {
    if (!desktop) return;
    return window.lumenDesktop?.onOpenSettings?.(() => {
      setPromptSettings(false);
      setShortcuts(false);
      setSettings(true);
    });
  }, [desktop]);
  const detachWindows = useDetachedWindows(desktop && preferences.detachedWindows);
  const [assistantDetached, setAssistantDetached] = useState(false);
  const [dark, setDark] = useState(false);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [aiStatus, setAIStatus] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [translations, setTranslations] = useState<Record<number, string>>({});
  const [translationVersions, setTranslationVersions] = useState<
    Record<number, number>
  >({});
  const [translationPage, setTranslationPage] = useState(1);
  const [translationDraft, setTranslationDraft] = useState("");
  const [translationError, setTranslationError] = useState("");
  const [translationOpen, setTranslationOpen] = useState(false);
  const [selectedPassage, setSelectedPassage] =
    useState<SelectedPassage | null>(null);
  const dismissSelection = useCallback(() => setSelectedPassage(null), []);
  const [notes, setNotes] = useState<Note[]>([]);
  const [noteDraft, setNoteDraft] = useState("");
  const [bookmarked, setBookmarked] = useState(false);
  const [regionMode, setRegionMode] = useState(false);
  const [modal, setModal] = useState<SelectionModal | null>(null);
  const [dragging, setDragging] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [sessionReady, setSessionReady] = useState(false);
  const viewer = useRef<ViewerHandle>(null);
  const chatInput = useRef<HTMLTextAreaElement>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const operation = useRef(0);
  const alive = useRef(true);
  const savedPage = useRef(1);
  const dragDepth = useRef(0);
  const persistSession = useRef<() => void>(() => {});
  const title =
    data?.title ||
    source.title ||
    (source.id === demo.id
      ? "Attention Is All You Need"
      : source.name.replace(/\.pdf$/i, ""));
  const figures = useMemo(
    () => data?.pages.flatMap((item) => item.figures) || [],
    [data],
  );
  const equations = useMemo(() => data?.pages.flatMap(item=>item.equations || []) || [], [data]);
  // Ignore answers for a provider the user has already switched away from.
  const providerRef = useRef<AIProvider>(preferences.aiProvider);
  const refreshStatus = useCallback(async () => {
    const provider = providerRef.current;
    let next: CodexStatus;
    try {
      const response = await fetch(`${AI_PROVIDERS[provider].api}/status`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      next = await response.json();
    } catch {
      next = {
        installed: false,
        authenticated: false,
        message: "서버 연결을 확인해 주세요.",
      };
    }
    if (providerRef.current === provider) setStatus(next);
  }, []);
  useEffect(() => {
    if (!sessionReady) return;
    const provider = preferences.aiProvider;
    providerRef.current = provider;
    void refreshStatus();
    void fetch(`${AI_PROVIDERS[provider].api}/models`, { cache: "no-store" })
      .then((response) => response.json())
      .then((result) => {
        if (alive.current && providerRef.current === provider && Array.isArray(result.models))
          setModels(result.models);
      })
      .catch(() => {});
  }, [preferences.aiProvider, refreshStatus, sessionReady]);
  const changeProvider = (provider: AIProvider) => {
    if (provider === preferences.aiProvider) return;
    providerRef.current = provider;
    setStatus(null);
    setModels([]);
    let saved = "";
    try {
      saved = localStorage.getItem(AI_PROVIDERS[provider].modelKey) || "";
    } catch {}
    setModel(saved);
    setPreferences((previous) => ({ ...previous, aiProvider: provider }));
  };
  useEffect(() => {
    const operationCounter = operation;
    alive.current = true;
    if (window.matchMedia("(max-width: 760px)").matches) setRightOpen(false);
    let restored = DEFAULT_PREFERENCES;
    try {
      restored = readPreferences(
        JSON.parse(localStorage.getItem("lumen-preferences") || "null"),
      );
    } catch {}
    setPreferences(restored);
    setModel(localStorage.getItem(AI_PROVIDERS[restored.aiProvider].modelKey) || "");
    try {
      setPromptOverrides(readPromptOverrides(JSON.parse(localStorage.getItem(PROMPT_STORAGE_KEY) || "null")));
    } catch {}
    const isDark = localStorage.getItem("lumen-theme") === "dark";
    setDark(isDark);
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    let restoring = true;
    void readReaderSession(source.id).then((value) => {
      if (!restoring) return;
      const saved = value as SavedSession | null;
      if (saved) {
        if (typeof saved.summary?.text === "string") setSummary(saved.summary);
        if (typeof saved.briefSummary?.text === "string") setBriefSummary(saved.briefSummary);
        setMessages(Array.isArray(saved.messages) ? saved.messages.filter(message => message.text).map(message => message.incomplete ? { ...message, error: true, errorMessage: "이전 답변이 완료되기 전에 닫혔습니다." } : message) : []);
        setNotes(Array.isArray(saved.notes) ? saved.notes : []);
        setTranslations(saved.translations || {});
        setTranslationVersions(saved.translationVersions || {});
        setBookmarked(!!saved.bookmarked);
        savedPage.current = Number(saved.page) || 1;
        setPage(savedPage.current);
        viewer.current?.goTo(savedPage.current);
      }
    }).catch(() => toast("저장된 기록을 읽지 못했습니다. 브라우저 저장소를 확인해 주세요.")).finally(() => { if (restoring) setSessionReady(true); });
    return () => {
      restoring = false;
      alive.current = false;
      operationCounter.current++;
      controller.current?.abort();
    };
  }, [refreshStatus, source.id, toast]);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--purple", preferences.accent);
    root.style.setProperty(
      "--purple-dark",
      `color-mix(in srgb, ${preferences.accent}, black 18%)`,
    );
    root.style.setProperty("--purple-text", preferences.accent);
    root.style.setProperty(
      "--purple-light",
      `color-mix(in srgb, ${preferences.accent} ${dark ? 22 : 10}%, ${dark ? "#242529" : "white"})`,
    );
    for (const group of FONT_GROUPS)
      root.style.setProperty(
        `--font-${group.id}`,
        `${preferences.fonts[group.id]}px`,
      );
    if (sessionReady) {
      try {
        if (isValidModel(translationModelOf(preferences)))
          localStorage.setItem(
            "lumen-preferences",
            JSON.stringify(preferences),
          );
        if (isValidModel(model))
          localStorage.setItem(AI_PROVIDERS[preferences.aiProvider].modelKey, model);
      } catch {
        /* Reading remains available when storage is full or restricted. */
      }
    }
  }, [preferences, model, dark, sessionReady]);
  const persistedFields = useRef<Record<string, unknown>>({});
  const saveQueue = useRef(Promise.resolve());
  useEffect(() => {
    if (!sessionReady) return;
    const snapshot = { messages, summary, briefSummary, notes, translations, translationVersions, bookmarked };
    const persist = () => {
      const changed = Object.fromEntries(Object.entries(snapshot).filter(([key, value]) => persistedFields.current[key] !== value));
      if (!Object.keys(changed).length) return;
      persistedFields.current = snapshot;
      saveQueue.current = saveQueue.current.then(() => writeReaderSession(source.id, changed)).catch(() => {
        persistedFields.current = {};
        toast("브라우저 저장 공간이 부족하여 최근 기록을 저장하지 못했습니다.");
      });
    };
    persistSession.current = persist;
    persist();
  }, [messages, summary, briefSummary, notes, translations, translationVersions, bookmarked, sessionReady, source.id, toast]);
  useEffect(() => {
    if (!sessionReady) return;
    try { localStorage.setItem(`lumen-page:${source.id}`, String(page)); } catch {}
  }, [page, sessionReady, source.id]);
  useEffect(() => {
    if (!sessionReady) return;
    const persist = () => persistSession.current();
    window.addEventListener("pagehide", persist);
    return () => {
      window.removeEventListener("pagehide", persist);
      persist();
    };
  }, [sessionReady, source.id]);
  useEffect(() => {
    setPageInput(String(page));
  }, [page]);
  useEffect(() => {
    if (messages.length)
      chatEnd.current?.scrollIntoView({
        behavior: "auto",
        block: "end",
      });
  }, [messages.length]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "o") {
        event.preventDefault();
        onUpload();
      }
      if ((event.ctrlKey || event.metaKey) && event.key === "k") {
        event.preventDefault();
        setRightOpen(true);
        setTab("chat");
        requestAnimationFrame(() => chatInput.current?.focus());
      }
      if ((event.ctrlKey || event.metaKey) && event.key === "f") {
        event.preventDefault();
        setSearchOpen(true);
      }
      if (event.key === "Escape") {
        setRegionMode(false);
        setSearchOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onUpload]);
  const onLoaded = useCallback((paper: PaperData) => {
    setData(paper);
    const restoredPage = savedPage.current;
    savedPage.current = 1;
    if (restoredPage > 1)
      requestAnimationFrame(() =>
        viewer.current?.goTo(Math.min(restoredPage, paper.pages.length)),
      );
  }, []);
  const goTo = (number: number) => {
    if (number >= 1 && number <= pageCount) {
      setPage(number);
      viewer.current?.goTo(number);
    }
  };
  const ensureReady = (translation = false, localPage?: number) => {
    if (
      !isValidModel(getAISettings(model, preferences, translation).model || "")
    ) {
      toast("올바른 모델 이름을 입력해 주세요.");
      return false;
    }
    if (!sessionReady || !data || (data.complete === false && (!localPage || !data.pages[localPage - 1]?.text))) {
      toast("PDF 본문을 분석하고 있습니다. 잠시만 기다려 주세요.");
      return false;
    }
    if (lock.current) {
      toast("현재 요청이 끝난 후 다시 시도해 주세요.");
      return false;
    }
    if (status && !status.authenticated) {
      setSettings(true);
      return false;
    }
    return true;
  };
  const payload = async (
    number: number,
    overrides: Partial<AIRequest>,
    translation = overrides.mode === "translate",
    profile: PromptProfile = overrides.mode || "chat",
  ): Promise<AIRequest> => {
    const history = overrides.context === undefined && overrides.history
      ? boundHistory(overrides.history, { total: 1800, message: 900 })
      : overrides.history;
    const retrievalSource = overrides.context === undefined && (!overrides.mode || overrides.mode === "chat") && data
      ? localRetrievalSource(data) : undefined;
    const contextStarted = performance.now();
    const context = overrides.context ?? (data ? (contextClient.current
      ? await contextClient.current.context(number, `${overrides.question || ""} ${overrides.selection || ""}`, history, Boolean(retrievalSource))
      : (retrievalSource ? buildInitialRetrievalContext : buildContext)(data, number, `${overrides.question || ""} ${overrides.selection || ""}`, history)) : "");
    performance.measure("lumen:context", { start: contextStarted, end: performance.now() });
    return {
      mode: "chat",
      title,
      page: number,
      // General chat already carries the page in paperContext.
      pageText: "",
      context,
      ...getAISettings(model, preferences, translation),
      ...overrides,
      prompt: requestPrompt(profile, promptOverrides),
      ...(history ? { history } : {}),
      ...(retrievalSource ? { retrievalSource } : {}),
    };
  };
  const run = async (
    pendingRequest: Promise<AIRequest> | AIRequest,
    target: Busy["target"],
    onAnswer: (answer: string) => void,
  ) => {
    lock.current = true;
    const current = new AbortController();
    controller.current = current;
    setBusy({ target, page });
    answerStream.set("");
    setAIStatus("");
    let lastAnswer = "";
    let checkpoint = performance.now();
    try {
      const request = await pendingRequest;
      current.signal.throwIfAborted();
      setBusy({ target, page: request.page });
      const result = await askCodex(request, current.signal, (answer) => {
        if (
          alive.current &&
          controller.current === current &&
          !current.signal.aborted
        ) {
          lastAnswer = answer;
          answerStream.set(answer);
          if (performance.now() - checkpoint > 5000) { onAnswer(answer); checkpoint = performance.now(); }
        }
      }, (message) => {
        if (alive.current && controller.current === current && !current.signal.aborted) setAIStatus(message);
      }, ai);
      return result;
    } finally {
      if (alive.current && lastAnswer && (!controller.current || controller.current === current)) onAnswer(lastAnswer);
      if (controller.current === current) {
        controller.current = null;
        lock.current = false;
        setBusy(null);
      }
    }
  };
  const cancel = () => {
    if (busy?.target === "summary")
      setSummary((previous) => ({ ...previous, error: "요약을 중단했습니다. 다시 요약할 수 있습니다." }));
    if (busy?.target === "brief-summary")
      setBriefSummary((previous) => ({ ...previous, error: "요약을 중단했습니다. 다시 요약할 수 있습니다." }));
    if (busy?.target === "translation")
      setTranslationError("번역을 중단했습니다.");
    operation.current++;
    const current = controller.current;
    controller.current = null;
    current?.abort();
    lock.current = false;
    setBusy(null);
  };
  const summarizePaper = async (mode: SummaryMode) => {
    if (!ensureReady() || !data) return;
    const setResult = mode === "brief-summary" ? setBriefSummary : setSummary;
    const currentOperation = ++operation.current;
    try {
      const context = buildFullSummaryContext(data);
      setResult({ text: "", error: "요약이 완료되지 않았습니다. 다시 요약해 주세요." });
      await run(payload(1, {
        mode, context, pageText: "", history: [],
        question: mode === "brief-summary"
          ? "논문 전체를 세 줄로 요약해 줘."
          : "논문 전체를 요약해 줘.",
      }), mode, (text) => setResult(previous => ({ text, error: previous.error || "요약이 완료되지 않았습니다. 다시 요약해 주세요." })));
      if (alive.current && currentOperation === operation.current)
        setResult((previous) => ({ text: previous.text }));
    } catch (error) {
      if (alive.current && currentOperation === operation.current)
        setResult((previous) => ({ ...previous, error: error instanceof Error ? error.message : "요약을 가져오지 못했습니다." }));
    }
  };
  const sendChat = async (text = question) => {
    const value = text.trim();
    if (!value || !ensureReady()) return;
    const id = crypto.randomUUID();
    const history = boundHistory(messages
      .filter((message) => !message.error && message.text)
      .map(({ role, text }) => ({ role, text })));
    setMessages((previous) => [
      ...previous,
      { id: crypto.randomUUID(), role: "user", text: value, page },
      { id, role: "assistant", text: "", page },
    ]);
    setQuestion("");
    setTab("chat");
    setRightOpen(true);
    try {
      await run(payload(page, { question: value, history }), "chat", (answer) =>
        setMessages((previous) =>
          previous.map((message) =>
            message.id === id ? { ...message, text: answer, incomplete: true } : message,
          ),
        ),
      );
      setMessages(previous => previous.map(message => message.id === id ? { ...message, incomplete: false } : message));
    } catch (error) {
      const errorMessage =
        error instanceof Error && error.name === "AbortError"
          ? "요청을 중단했습니다."
          : error instanceof Error
            ? error.message
            : "답변을 가져오지 못했습니다.";
      setMessages((previous) =>
        previous.map((message) =>
          message.id === id
            ? {
                ...message,
                text: message.text || errorMessage,
                errorMessage: message.text ? errorMessage : undefined,
                error: true,
                incomplete: false,
              }
            : message,
        ),
      );
    }
  };
  const translate = async (number: number, force = false) => {
    if (lock.current) {
      toast("현재 요청이 끝난 후 다시 시도해 주세요.");
      return;
    }
    if (!translationOpen) setRightOpen(false);
    setTranslationOpen(true);
    setPage(number);
    setTranslationPage(number);
    setTranslationError("");
    if (
      !force &&
      translations[number] &&
      translationVersions[number] === TRANSLATION_POLICY_VERSION
    )
      return;
    if (!ensureReady(true)) return;
    setTranslationDraft("");
    answerStream.set("");
    // Reserve the request while rendering the page image, too.
    const token = ++operation.current;
    lock.current = true;
    setBusy({ target: "translation", page: number });
    try {
      const image = await viewer.current!.capture(number);
      if (!alive.current || operation.current !== token) return;
      const answer = await run(
        payload(number, {
          mode: "translate",
          image,
          ...buildTranslationSource(data!, number),
        }),
        "translation",
        setTranslationDraft,
      );
      if (!alive.current || operation.current !== token) return;
      setTranslations((previous) => ({ ...previous, [number]: answer }));
      setTranslationVersions((previous) => ({
        ...previous,
        [number]: TRANSLATION_POLICY_VERSION,
      }));
    } catch (error) {
      if (!alive.current || operation.current !== token) return;
      setTranslationError(
        error instanceof Error && error.name === "AbortError"
          ? "번역을 중단했습니다."
          : error instanceof Error
            ? error.message
            : "번역에 실패했습니다.",
      );
    } finally {
      if (alive.current && operation.current === token) {
        lock.current = false;
        setBusy(null);
      }
    }
  };
  const openSelection = (
    selection: string,
    number: number,
    intent: SelectionModal["intent"] = "explain",
    passage?: SelectedPassage,
  ) => {
    if (busy?.target === "modal") cancel();
    const value: SelectionModal = {
      id: crypto.randomUUID(),
      kind: "text",
      title: "선택한 문장",
      page: number,
      selection,
      origin: passage?.origin,
      sourceText: passage?.sourceText,
      answer: "",
      question: "",
      intent,
      history: [],
    };
    setModal(value);
    setSelectedPassage(null);
    window.getSelection()?.removeAllRanges();
    if (intent !== "chat" && !lock.current) void requestModal(value);
  };
  const requestModal = async (
    value: SelectionModal,
    directQuestion?: string,
  ) => {
    const questionText = directQuestion ?? value.question;
    const mode =
      value.kind === "figure"
        ? "figure"
        : value.intent === "translate"
          ? "translate"
          : questionText.trim()
            ? "chat"
            : "explain";
    if (!ensureReady(mode === "translate", value.page)) return;
    const previousAnswer = value.answer;
    const history = boundHistory(value.history);
    setModal((previous) =>
      previous?.id === value.id
        ? { ...previous, answer: "", error: "", question: "" }
        : previous,
    );
    try {
      // Selected text translation must translate just the selection, not the whole page.
      const request = await payload(
        value.page,
        {
          mode: mode === "translate" ? "chat" : mode,
          ...buildLocalAIContext(
            data!, value.page, value.sourceText || value.selection,
            mode === "translate" ? "translate" : value.kind === "figure" && value.visualProfile !== "equation" ? "figure" : "explain",
            value.title,
          ),
          selection: value.selection,
          ...(value.origin === "translation" ? {
            pageText: value.sourceText
              ? `선택한 번역 문단에 연결된 원문:\n${value.sourceText.slice(0, 16000)}\n\n주변 원문:\n${buildLocalAIContext(data!, value.page, value.sourceText, "explain").pageText}`
              : (data!.pages.find(p => p.number === value.page)?.text || "").slice(0, 50000),
          } : {}),
          image: value.image,
          history,
          question:
            mode === "translate"
              ? "선택한 문장만 번역해 줘."
              : value.origin === "translation"
                ? `${questionText || "선택한 번역문을 쉽게 설명해 줘."}\n선택한 문장은 한국어 번역문입니다. ${
                    value.sourceText
                      ? "제공된 대응 원문은 선택한 번역 문단의 원문 줄 범위입니다. 그중 선택한 번역문에 해당하는 내용을 중심으로 설명하고, 번역과 원문의 차이가 있으면 원문을 기준으로 알려 주세요."
                      : "정확한 원문 줄 연결이 없는 번역입니다. 제공된 페이지 원문에서 근거를 확인하고, 대응 구간이 불명확하면 추측하지 마세요."
                  }`
                : questionText ||
                (value.visualProfile === "equation"
                  ? "이 수식의 기호와 각 항의 의미, 계산 순서, 논문에서의 역할을 쉽게 설명해 줘."
                  : value.kind === "figure"
                  ? `${value.title}을 설명해 줘.`
                  : "이 문장을 쉽게 설명해 줘."),
        },
        mode === "translate",
        mode === "translate" ? "selection-translate" : value.kind === "figure" ? value.visualProfile || "figure" : "explain",
      );
      const answer = await run(request, "modal", (answer) =>
        setModal((previous) =>
          previous?.id === value.id ? { ...previous, answer } : previous,
        ),
      );
      setModal((previous) =>
        previous?.id === value.id
          ? {
              ...previous,
              history: [
                ...value.history,
                { role: "user", text: request.question || "" },
                { role: "assistant", text: answer },
              ],
              error: "",
            }
          : previous,
      );
    } catch (error) {
      setModal((previous) =>
        previous?.id === value.id
          ? {
              ...previous,
              answer: previous.answer || previousAnswer,
              error:
                error instanceof Error && error.name === "AbortError"
                  ? "요청을 중단했습니다."
                  : error instanceof Error
                    ? error.message
                    : "설명에 실패했습니다.",
            }
          : previous,
      );
    }
  };
  const openVisual = async (
    number: number,
    label: string,
    caption: string,
    rect?: Rect,
    autoExplain = true,
    visualProfile: "figure" | "table" | "equation" | "region" = "region",
  ) => {
    if (!ensureReady(false, number)) return;
    const value: SelectionModal = {
      id: crypto.randomUUID(),
      kind: "figure",
      visualProfile,
      title: label,
      page: number,
      selection: caption,
      answer: "",
      question: "",
      intent: autoExplain ? "explain" : "chat",
      history: [],
    };
    const token = ++operation.current;
    setModal(value);
    setRegionMode(false);
    answerStream.set("");
    lock.current = true;
    setBusy({ target: "modal", page: number });
    try {
      const image = await viewer.current!.capture(number, rect);
      if (!alive.current || operation.current !== token) return;
      lock.current = false;
      setBusy(null);
      const prepared = { ...value, image };
      setModal((previous) =>
        previous?.id === value.id ? { ...previous, image } : previous,
      );
      if (autoExplain) await requestModal(prepared);
    } catch (error) {
      setModal((previous) =>
        previous?.id === value.id
          ? {
              ...previous,
              error:
                error instanceof Error
                  ? error.message
                  : "이미지를 읽을 수 없습니다.",
            }
          : previous,
      );
    } finally {
      if (alive.current && operation.current === token && !controller.current) {
        lock.current = false;
        setBusy(null);
      }
    }
  };
  const closeModal = () => {
    if (busy?.target === "modal") cancel();
    setModal(null);
    window.getSelection()?.removeAllRanges();
  };
  const closeTranslation = () => {
    if (busy?.target === "translation") cancel();
    setTranslationOpen(false);
  };
  const addNote = (text: string, quote?: string, number = page) => {
    if (!text.trim()) return;
    setNotes((previous) => [
      {
        id: crypto.randomUUID(),
        text: text.trim(),
        quote,
        page: number,
        createdAt: Date.now(),
      },
      ...previous,
    ]);
    setNoteDraft("");
    toast("노트에 저장했습니다.");
  };
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast("클립보드에 복사했습니다.");
    } catch {
      toast("복사 권한을 확인해 주세요.");
    }
  };
  const downloadNotes = () => {
    const text = `# ${title}\n\n${notes.map((note) => `## p. ${note.page}\n\n${note.quote ? `> ${note.quote.replace(/\n/g, "\n> ")}\n\n` : ""}${note.text}`).join("\n\n---\n\n")}`;
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/markdown;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `${title.replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 100)}-notes.md`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const changeTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    localStorage.setItem("lumen-theme", next ? "dark" : "light");
  };
  const searchResults = useMemo(
    () =>
      search.trim().length > 1
        ? data?.pages
            .flatMap((item) => {
              const match = textMatches(item.text, search)[0];
              if (!match) return [];
              return [{
                page: item.number,
                text: item.text.slice(
                  Math.max(0, match.start - 45),
                  match.end + 120,
                ),
              }];
            }) || []
        : [],
    [data, search],
  );

  const viewerCancel = useStableCallback(cancel);
  const viewerCopy = useStableCallback((text: string) => void copy(text));
  const viewerCloseTranslation = useStableCallback(closeTranslation);
  const viewerRegion = useStableCallback(
    (number: number, rect: Rect) =>
      void openVisual(
        number,
        "선택한 영역",
        "사용자가 직접 선택한 그림 또는 표 영역입니다.",
        rect,
      ),
  );
  const viewerTranslate = useStableCallback(
    (number: number, force?: boolean) => void translate(number, force),
  );
  const viewerFigure = useStableCallback(
    (figure: Figure) =>
      void openVisual(figure.page, figure.label, figure.caption, figure.rect, true, figure.kind),
  );
  const viewerFigureQuestion = useStableCallback(
    (figure: Figure) =>
      void openVisual(
        figure.page,
        figure.label,
        figure.caption,
        figure.rect,
        false,
        figure.kind,
      ),
  );
  const viewerEquation = useStableCallback((equation: Equation) =>
    void openVisual(equation.page, `${equation.label} 설명`, equation.text, equation.rect, true, "equation"));
  const goToEquation = (equation: Equation) => {
    setPage(equation.page);
    viewer.current?.goTo(equation.page, equation.rect);
  };

  return (
    <main
      className={cn(
        "reader-app h-full w-full grid grid-cols-[var(--sidebar-width)_minmax(0,_1fr)]",
        "mobile:grid-cols-[minmax(0,_1fr)]",
        !sidebar &&
          cn(
            "sidebar-hidden grid-cols-[minmax(0,_1fr)]",
            "[&_>_.sidebar]:hidden",
            "mobile:[&_.breadcrumb_>_.brand]:hidden",
          ),
        (!rightOpen || assistantDetached) &&
          cn("right-hidden", "[&_.reader-columns]:grid-cols-[minmax(0,_1fr)]"),
      )}
      onDragEnter={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          dragDepth.current++;
          setDragging(true);
        }
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepth.current--;
        if (dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragging(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        void onDrop(event.dataTransfer.files[0]);
      }}
    >
      <aside
        className={cn(
          "sidebar border-0 flex flex-col bg-secondary border-r-1 border-solid border-r-border overflow-hidden min-h-0",
          "mobile:hidden",
        )}
      >
        <div
          className={cn(
            "sidebar-brand-row h-[73px] flex items-center justify-between py-0 px-[23px]",
            "compact-screen:py-0 compact-screen:px-5",
            "short-screen:h-[65px]",
          )}
        >
          <Brand />
          <button
            className={cn(
              "sidebar-collapse text-muted-foreground w-[25px] h-[25px] grid place-items-center",
              "[&:hover]:text-primary",
            )}
            onClick={() => setSidebar(false)}
            aria-label="목차 접기"
          >
            <PanelLeftClose size={17} />
          </button>
        </div>
        <button
          className={cn(
            "back-library flex items-center gap-2 mt-[13px] mr-[23px] mb-7 ml-[23px] text-subtle text-[12px] text-left",
            "[&:hover]:text-primary",
            "tablet:ml-[17px] tablet:mr-[17px]",
            "short-screen:mt-2.5 short-screen:mb-[21px]",
          )}
          onClick={onLibrary}
        >
          <ArrowLeft size={14} />내 라이브러리
        </button>
        <div
          className={cn(
            "sidebar-paper pt-0 pr-[25px] pb-4.5 pl-[25px]",
            "[&_h1]:font-serif [&_h1]:font-medium [&_h1]:text-[23px] [&_h1]:tracking-[-0.7px] [&_h1]:mt-0 [&_h1]:mr-0 [&_h1]:mb-[9px] [&_h1]:ml-0 [&_h1]:wrap-anywhere [&_h1]:leading-[1.4]",
            "[&_p]:text-subtle [&_p]:text-[11px] [&_p]:m-0 [&_p]:overflow-hidden [&_p]:text-ellipsis [&_p]:whitespace-nowrap",
            "compact-screen:pl-[21px] compact-screen:pr-[21px]",
            "compact-screen:[&_h1]:text-[21px]",
            "tablet:[&_h1]:text-[19px]",
            "tablet:pl-[17px] tablet:pr-[17px]",
            "short-screen:pb-4.5",
          )}
        >
          <h1 className="line-clamp-5" title={title}>{title}</h1>
          <p>{source.id === demo.id ? "Vaswani et al. · 2017" : source.name}</p>
          <span className="paper-page-count block mt-2 text-[11px] text-muted-foreground">
            {pageCount || "—"}페이지
          </span>
        </div>
        <div
          className={cn(
            "left-tabs border-0 flex border-b-1 border-solid border-b-border py-0 px-4 gap-3",
            "[&_button]:flex [&_button]:items-center [&_button]:gap-1.5 [&_button]:relative [&_button]:pt-3 [&_button]:pr-0 [&_button]:pb-3.5 [&_button]:pl-0 [&_button]:text-muted-foreground [&_button]:text-[12px]",
            "[&_button:hover]:text-foreground",
            "[&_button.active]:text-foreground [&_button.active]:font-semibold",
            "[&_button.active::after]:[content:'']",
            "[&_button.active::after]:absolute [&_button.active::after]:h-0.5 [&_button.active::after]:bg-primary [&_button.active::after]:bottom-[-1px] [&_button.active::after]:left-0 [&_button.active::after]:right-0",
            "[&_small]:py-0 [&_small]:px-1 [&_small]:bg-border [&_small]:text-muted-foreground [&_small]:text-[10px] [&_small]:rounded-[3px]",
            "tablet:gap-[15px] tablet:py-0 tablet:px-[17px]",
            "tablet:[&_button]:text-[11px]",
            "tablet:[&_small]:hidden",
          )}
        >
          <button
            className={cn(leftTab === "outline" && "active")}
            onClick={() => setLeftTab("outline")}
          >
            <List size={15} />
            목차
          </button>
          <button
            className={cn(leftTab === "figures" && "active")}
            onClick={() => setLeftTab("figures")}
          >
            <ImageIcon size={15} />
            그림·표{figures.length > 0 && <small>{figures.length}</small>}
          </button>
          <button className={cn(leftTab === "equations" && "active")} onClick={()=>setLeftTab("equations")}>
            <Sigma size={15} />수식{equations.length > 0 && <small>{equations.length}</small>}
          </button>
        </div>
        <div
          className={cn(
            "sidebar-content flex-1 overflow-y-auto py-3 px-3.5 min-h-0",
            "tablet:pl-2.5 tablet:pr-2.5",
          )}
        >
          {leftTab === "outline" ? (
            <>
              {!data || data.complete === false ? (
                <div className="sidebar-loading flex gap-2 items-center p-2.5 text-[11px] text-muted-foreground">
                  <LoaderCircle
                    className="spin animate-reader-spin"
                    size={15}
                  />
                  목차를 분석하고 있어요
                </div>
              ) : data.outline.length ? (
                <nav
                  className="outline-list flex flex-col gap-[3px]"
                  aria-label="논문 목차"
                >
                  {data.outline.map((item, i) => {
                    const isActive =
                      page >= item.page &&
                      (!data.outline[i + 1] || page < data.outline[i + 1].page);
                    return (
                      <button
                        className={cn(
                          "outline-item flex items-center justify-between gap-2 py-2.5 px-3 rounded-[6px] text-left min-h-8.5 text-outline text-subtle relative leading-[1.4]",
                          "[&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap",
                          "[&_small]:text-[11px] [&_small]:text-muted-foreground",
                          "[&:hover]:bg-accent",
                          "[&.active]:text-foreground [&.active]:bg-accent [&.active]:font-semibold",
                          "[&.active::before]:[content:'']",
                          "[&.active::before]:absolute [&.active::before]:left-0 [&.active::before]:top-[11px] [&.active::before]:bottom-[11px] [&.active::before]:w-0.5 [&.active::before]:bg-primary [&.active::before]:rounded-[2px]",
                          "[&.subsection]:text-[11px] [&.subsection]:min-h-7.5 [&.subsection]:pt-[7px] [&.subsection]:pb-[7px]",
                          "dark:[&.active]:bg-accent dark:[&.active]:border-border dark:[&.active]:text-foreground",
                          "dark:[&:hover]:bg-accent dark:[&:hover]:border-border",
                          "dark:text-subtle",
                          isActive && "active",
                          item.level > 0 && "subsection",
                          item.level >= 2
                            ? "pl-10"
                            : item.level === 1
                              ? "pl-[27px]"
                              : "pl-3.5",
                        )}
                        key={`${item.title}-${i}`}
                        onClick={() => goTo(item.page)}
                      >
                        <span>
                          {item.title.replace(/^(\d+(?:\.\d+)*)\s+/, "$1  ")}
                        </span>
                        <small>{item.page}</small>
                      </button>
                    );
                  })}
                </nav>
              ) : (
                <div className="outline-list flex flex-col gap-[3px]">
                  {data.pages.map((item) => (
                    <button
                      className={cn(
                        "outline-item flex items-center justify-between gap-2 py-2.5 px-3 rounded-[6px] text-left min-h-8.5 text-outline text-subtle relative leading-[1.4]",
                        "[&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap",
                        "[&_small]:text-[11px] [&_small]:text-muted-foreground",
                        "[&:hover]:bg-accent",
                        "[&.active]:text-foreground [&.active]:bg-accent [&.active]:font-semibold",
                        "[&.active::before]:[content:'']",
                        "[&.active::before]:absolute [&.active::before]:left-0 [&.active::before]:top-[11px] [&.active::before]:bottom-[11px] [&.active::before]:w-0.5 [&.active::before]:bg-primary [&.active::before]:rounded-[2px]",
                        "[&.subsection]:text-[11px] [&.subsection]:min-h-7.5 [&.subsection]:pt-[7px] [&.subsection]:pb-[7px]",
                        "dark:[&.active]:bg-accent dark:[&.active]:border-border dark:[&.active]:text-foreground",
                        "dark:[&:hover]:bg-accent dark:[&:hover]:border-border",
                        "dark:text-subtle",
                        page === item.number && "active",
                      )}
                      key={item.number}
                      onClick={() => goTo(item.number)}
                    >
                      <span>Page {item.number}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : leftTab === "equations" ? (
            <EquationIndex equations={equations} loading={!data || data.complete === false} busy={!!busy}
              onGo={goToEquation} onExplain={viewerEquation} onRegion={()=>setRegionMode(true)} />
          ) : (
            <>
              {!figures.length ? (
                <div
                  className={cn(
                    "sidebar-empty py-4.5 px-2.5 text-center text-muted-foreground",
                    "[&_>_svg]:text-muted-foreground",
                    "[&_p]:text-[12px]",
                    "[&_button]:mt-4",
                  )}
                >
                  <Scan size={23} />
                  <p>
                    {data
                      ? "인식된 캡션이 없습니다."
                      : "그림과 표를 찾고 있어요."}
                  </p>
                  <button
                    className={secondaryButtonClassName}
                    onClick={() => setRegionMode(true)}
                  >
                    영역 선택
                  </button>
                </div>
              ) : (
                figures.map((figure) => (
                  <div
                    className={cn(
                      "figure-index-card p-[13px] mb-2.5 border border-solid border-border rounded-[8px] bg-background",
                      "[&_p]:text-outline [&_p]:text-subtle [&_p]:my-3 [&_p]:mx-0",
                      "[&_p]:[display:-webkit-box]",
                      "[&_p]:[-webkit-line-clamp:3]",
                      "[&_p]:[-webkit-box-orient:vertical]",
                      "[&_p]:overflow-hidden [&_p]:leading-[1.75]",
                      "dark:[&_p]:text-subtle",
                    )}
                    key={figure.id}
                  >
                    <button
                      className={cn(
                        "figure-index-link flex items-center text-left w-full gap-[9px]",
                        "[&_strong]:block [&_strong]:text-outline [&_strong]:font-[550]",
                      )}
                      onClick={() => goTo(figure.page)}
                    >
                      <span
                        className={cn(
                          "figure-index-icon grid place-items-center h-6.5 w-6.5 text-subtle",
                          figure.kind,
                        )}
                      >
                        {figure.kind === "table" ? (
                          <Table2 size={20} />
                        ) : (
                          <ImageIcon size={20} />
                        )}
                      </span>
                      <strong>{figure.label}</strong>
                      <span className="figure-page ml-auto text-[11px] text-muted-foreground">
                        p. {figure.page}
                      </span>
                    </button>
                    <p>
                      {figure.caption
                        .replace(/^(Figure|Fig\.?|Table)\s*\w+\s*[:.]\s*/i, "")
                        .slice(0, 160)}
                    </p>
                    <button
                      className="figure-explain border-0 w-full flex gap-1.5 items-center border-t-1 border-solid border-t-border pt-[9px] text-primary text-[11px]"
                      onClick={() =>
                        void openVisual(
                          figure.page,
                          figure.label,
                          figure.caption,
                          figure.rect,
                          true,
                          figure.kind,
                        )
                      }
                      disabled={!!busy}
                    >
                      <Sparkles size={13} />
                      설명 보기
                    </button>
                  </div>
                ))
              )}
            </>
          )}
        </div>
        <div
          className={cn(
            "sidebar-bottom border-0 pt-5 pr-5 pb-[17px] pl-5 border-t-1 border-solid border-t-border",
            "tablet:pl-[15px] tablet:pr-[15px]",
            "short-screen:pt-[15px]",
          )}
        >
          <div
            className={cn(
              "reading-progress",
              "[&_>_div:first-child]:flex [&_>_div:first-child]:justify-between [&_>_div:first-child]:items-center [&_>_div:first-child]:mb-[9px]",
              "[&_span]:text-[11px] [&_span]:text-muted-foreground",
              "[&_strong]:text-[11px] [&_strong]:font-medium [&_strong]:text-primary",
            )}
          >
            <div>
              <span>읽기 진행</span>
              <strong>
                {pageCount ? Math.round((page / pageCount) * 100) : 0}%
              </strong>
            </div>
            <div
              className={cn(
                "progress-track w-full bg-border h-[3px] rounded-[5px] overflow-hidden",
                "[&_>_div]:bg-primary [&_>_div]:h-[3px] [&_>_div]:rounded-[5px]",
                "[&_>_div]:[transition:width_0.3s]",
              )}
            >
              <div
                style={{
                  width: `${pageCount ? (page / pageCount) * 100 : 0}%`,
                }}
              />
            </div>
          </div>
          <button
            className={cn(
              "upload-button flex items-center gap-2 w-full py-[11px] px-[13px] mt-5 border border-solid border-border bg-background rounded-[7px] text-[12px] font-medium text-subtle shadow-[0_2px_4px_#1b1b1b03]",
              "[&:hover]:border-primary [&:hover]:bg-accent",
              "[&_kbd]:ml-auto [&_kbd]:text-muted-foreground [&_kbd]:text-[11px] [&_kbd]:font-sans [&_kbd]:font-normal",
            )}
            onClick={onUpload}
            disabled={uploading}
          >
            {uploading ? (
              <LoaderCircle className="spin animate-reader-spin" size={16} />
            ) : (
              <Plus size={16} />
            )}
            PDF 열기<kbd>⌘ O</kbd>
          </button>
        </div>
      </aside>

      <div className="main-workspace flex min-w-0 flex-col min-h-0">
        <header
          className={cn(
            "topbar border-0 bg-background flex justify-between items-center py-0 px-[23px] gap-4 h-15.5 border-b-1 border-solid border-b-border shrink-0",
            "dark:bg-background",
            "compact-screen:py-0 compact-screen:px-[17px]",
            "mobile:h-13 mobile:py-0 mobile:px-3 mobile:gap-[5px]",
            "mobile:[&_.breadcrumb]:gap-1.5",
          )}
        >
          <div
            className={cn(
              "breadcrumb flex items-center gap-3 min-w-0 text-muted-foreground",
              "[&_>_button]:flex [&_>_button]:items-center [&_>_button]:gap-[7px] [&_>_button]:text-muted-foreground [&_>_button]:text-[12px]",
              "[&_>_button:hover]:text-primary",
              "compact-screen:gap-[9px]",
              "mobile:[&_>_button_>_span]:hidden",
            )}
          >
            {!sidebar && (
              <>
                <Brand compact />
                <button
                  className={iconButtonClassName}
                  onClick={() => setSidebar(true)}
                  aria-label="목차 펼치기"
                >
                  <PanelLeftOpen size={18} />
                </button>
              </>
            )}
            <button
              onClick={onLibrary}
              aria-label="라이브러리 열기"
              title="라이브러리"
            >
              <Library size={15} />
              <span>Library</span>
            </button>
            <ChevronRight size={14} />
            <span
              className={cn(
                "breadcrumb-title text-menu font-medium text-foreground overflow-hidden text-ellipsis whitespace-nowrap",
                "dark:text-[#acacac]",
                "mobile:max-w-37.5",
              )}
              title={title}
            >
              {title}
            </span>
          </div>
          <div
            className={cn(
              "topbar-actions flex items-center gap-2.5 shrink-0",
              "compact-screen:gap-1",
              "tablet:[&_.theme-toggle]:hidden",
            )}
          >
            <button
              className={cn(
                "codex-status flex items-center gap-1.5 text-[11px] py-1.5 px-[9px] border border-solid border-border rounded-[5px] text-muted-foreground",
                "[&.connected]:text-[#3d7a60] dark:[&.connected]:text-[#93c4ab] [&.connected]:border-[#e1ece6] [&.connected]:bg-[#f8fbf9]",
                "[&.disconnected]:text-muted-foreground",
                "[&:hover]:bg-accent",
                "dark:[&.connected]:bg-[#29332d] dark:[&.connected]:border-[#37463c]",
                "mobile:text-[10px] mobile:py-[5px] mobile:px-[7px]",
                "mobile:[&_>_svg]:hidden",
                status?.authenticated ? "connected" : "disconnected",
              )}
              onClick={() => setSettings(true)}
            >
              <span
                className={cn(
                  "status-dot w-[5px] h-[5px] rounded-full bg-[#b09a8b] shrink-0",
                  "[.connected_&]:bg-[#7ea68e] [.connected_&]:shadow-[0_0_0_3px_#7ea68e12]",
                )}
              />
              {status === null
                ? "Connecting…"
                : status.authenticated
                  ? `${ai.name} connected`
                  : `Connect ${ai.name}`}
              <ChevronDown size={12} />
            </button>
            <span
              className={cn(
                "topbar-divider w-[1px] h-[17px] bg-border my-0 mx-[1px]",
                "tablet:hidden",
              )}
            />
            <button
              className={cn(iconButtonClassName, "theme-toggle")}
              onClick={changeTheme}
              aria-label={dark ? "라이트 모드" : "다크 모드"}
            >
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            {!desktop && <button
              className={iconButtonClassName}
              onClick={() => setSettings(true)}
              aria-label="설정"
            >
              <Settings2 size={17} />
            </button>}
          </div>
        </header>
        <div
          className={cn(
            "reader-columns grid grid-cols-[minmax(0,_1fr)_var(--panel-width)] flex-1 min-h-0",
            "[&[data-assistant-resizing]_*]:cursor-col-resize! [&[data-assistant-resizing]_*]:select-none!",
            "mobile:grid-cols-[minmax(0,_1fr)] mobile:relative",
          )}
        >
          <section
            className="document-column flex flex-col min-w-0 min-h-0 relative"
            aria-label="PDF 리더"
          >
            <div
              className={cn(
                "reader-toolbar border-0 h-[49px] bg-[#faf9f7] border-b-1 border-solid border-b-border flex items-center justify-between py-0 px-4.5 shrink-0 gap-[9px]",
                "dark:bg-[#282828] dark:border-border",
                "compact-screen:py-0 compact-screen:px-2.5 compact-screen:gap-0.5",
                "mobile:py-0 mobile:px-2.5",
                "mobile:[&_.toolbar-right]:gap-0.5",
              )}
            >
              <div
                className={cn(
                  "toolbar-left flex gap-1 items-center",
                  "compact-screen:gap-0",
                )}
              >
                <button
                  className={cn(iconButtonClassName, searchOpen && "selected")}
                  onClick={() => setSearchOpen(!searchOpen)}
                  aria-label="논문 검색"
                >
                  <Search size={17} />
                </button>
                <span
                  className={cn(
                    "toolbar-separator h-3.5 w-[1px] bg-border my-0 mx-[7px]",
                    "compact-screen:my-0 compact-screen:mx-1",
                  )}
                />
                <button
                  className={iconButtonClassName}
                  onClick={() => goTo(page - 1)}
                  disabled={page <= 1}
                  aria-label="이전 페이지"
                >
                  <ChevronLeft size={17} />
                </button>
                <form
                  className={cn(
                    "page-control flex gap-1.5 items-center text-muted-foreground text-[11px]",
                    "[&_input]:w-6.5 [&_input]:h-[23px] [&_input]:bg-white [&_input]:border [&_input]:border-solid [&_input]:border-border [&_input]:rounded-[4px] [&_input]:text-center [&_input]:text-subtle",
                    "[&_input]:text-menu [&_input]:py-0 [&_input]:px-0.5",
                    "[&_input:focus]:border-primary",
                    "dark:[&_input]:bg-[#2c2c2c] dark:[&_input]:border-[#3a3a3a]",
                  )}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const value = Number(pageInput);
                    if (
                      Number.isInteger(value) &&
                      value > 0 &&
                      value <= pageCount
                    )
                      goTo(value);
                    else setPageInput(String(page));
                  }}
                >
                  <input
                    aria-label="페이지 번호"
                    value={pageInput}
                    onChange={(event) => setPageInput(event.target.value)}
                    onBlur={() => setPageInput(String(page))}
                    inputMode="numeric"
                  />
                  <span>/ {pageCount || "—"}</span>
                </form>
                <button
                  className={iconButtonClassName}
                  onClick={() => goTo(page + 1)}
                  disabled={page >= pageCount}
                  aria-label="다음 페이지"
                >
                  <ChevronRight size={17} />
                </button>
              </div>
              <div
                className={cn(
                  "toolbar-center flex gap-1 items-center",
                  "compact-screen:gap-0",
                  "compact-screen:[&_.icon-button]:w-[23px]",
                  "tablet:[&_.icon-button]:hidden",
                  "mobile:[&_.icon-button]:flex",
                  "mobile:ml-auto mobile:mr-[7px]",
                )}
              >
                <button
                  className={iconButtonClassName}
                  onClick={() =>
                    setZoom((value) => Math.max(MIN_PDF_ZOOM, value - 0.1))
                  }
                  disabled={zoom <= MIN_PDF_ZOOM}
                  aria-label="축소"
                >
                  <ZoomOut size={16} />
                </button>
                <button
                  className="zoom-value flex items-center gap-[9px] text-menu text-muted-foreground p-[5px]"
                  onClick={() => setZoom(1)}
                  title="페이지 너비에 맞춤"
                >
                  {Math.round(zoom * 100)}%<ChevronDown size={11} />
                </button>
                <button
                  className={iconButtonClassName}
                  onClick={() =>
                    setZoom((value) => Math.min(MAX_PDF_ZOOM, value + 0.1))
                  }
                  disabled={zoom >= MAX_PDF_ZOOM}
                  aria-label="확대"
                >
                  <ZoomIn size={16} />
                </button>
                <button
                  className={cn(
                    iconButtonClassName,
                    "fit-button",
                    "compact-screen:hidden",
                  )}
                  onClick={() => setZoom(1)}
                  aria-label="너비에 맞춤"
                >
                  <Maximize2 size={15} />
                </button>
              </div>
              <div
                className={cn(
                  "toolbar-right flex gap-1 items-center",
                  "compact-screen:gap-0",
                )}
              >
                <button
                  className={cn(
                    iconButtonClassName,
                    translationOpen && "selected",
                  )}
                  aria-label="원문·번역 비교 토글"
                  title="원문 옆에 한국어 번역 표시"
                  onClick={() => {
                    if (translationOpen) closeTranslation();
                    else {
                      setTranslationOpen(true);
                      setRightOpen(false);
                    }
                  }}
                >
                  <Languages size={17} />
                </button>
                <button
                  className={cn(iconButtonClassName, regionMode && "selected")}
                  onClick={() => setRegionMode(!regionMode)}
                  aria-label="그림 영역 선택"
                  title="그림·표 영역 선택"
                >
                  <Scan size={17} />
                </button>
                <button
                  className={cn(iconButtonClassName, bookmarked && "selected")}
                  onClick={() => {
                    setBookmarked(!bookmarked);
                    toast(
                      bookmarked
                        ? "북마크를 해제했습니다."
                        : "이 논문을 북마크했습니다.",
                    );
                  }}
                  aria-label={bookmarked ? "북마크 해제" : "논문 북마크"}
                >
                  <Bookmark
                    size={17}
                    fill={bookmarked ? "currentColor" : "none"}
                  />
                </button>
                <span
                  className={cn(
                    "toolbar-separator h-3.5 w-[1px] bg-border my-0 mx-[7px]",
                    "compact-screen:my-0 compact-screen:mx-1",
                  )}
                />
                <button
                  className={cn(iconButtonClassName, rightOpen && "selected")}
                  onClick={() => setRightOpen(!rightOpen)}
                  aria-label="AI 패널 토글"
                >
                  <MessageCircle size={17} />
                </button>
              </div>
            </div>
            {searchOpen && (
              <div
                className={cn(
                  "document-search absolute z-35 top-[55px] left-4 right-4 border border-solid border-border bg-background rounded-[8px] shadow-[0_6px_30px_#2a2a2a18] overflow-hidden",
                  "[&_>_div]:flex [&_>_div]:gap-2.5 [&_>_div]:py-2.5 [&_>_div]:px-3 [&_>_div]:items-center [&_>_div]:text-muted-foreground",
                  "[&_input]:flex-1 [&_input]:border-0 [&_input]:bg-transparent [&_input]:min-w-0 [&_input]:text-[12px]",
                  "[&_>_div_>_span]:text-[11px]",
                )}
              >
                <div>
                  <Search size={16} />
                  <input
                    autoFocus
                    aria-label="논문 본문 검색"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="논문에서 단어 찾기…"
                  />
                  <span>{searchResults.length}페이지</span>
                  <button
                    className={iconButtonClassName}
                    onClick={() => setSearchOpen(false)}
                    aria-label="검색 닫기"
                  >
                    <X size={16} />
                  </button>
                </div>
                {search.trim().length > 1 && (
                  <section
                    className={cn(
                      "search-results border-0 max-h-75 overflow-auto pt-1 pr-2 pb-2 pl-2 border-t-1 border-solid border-t-border",
                      "[&_button]:w-full [&_button]:text-left [&_button]:flex [&_button]:gap-2.5 [&_button]:items-center [&_button]:py-2.5 [&_button]:px-2 [&_button]:rounded-[5px]",
                      "[&_button:hover]:bg-accent",
                      "[&_strong]:shrink-0 [&_strong]:text-primary [&_strong]:text-[11px]",
                      "[&_span]:text-subtle [&_span]:text-[12px] [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap",
                      "[&_svg]:ml-auto [&_svg]:text-muted-foreground",
                      "[&_p]:text-center [&_p]:text-muted-foreground [&_p]:text-[12px]",
                    )}
                  >
                    {searchResults.length ? (
                      searchResults.map((result) => (
                        <button
                          key={result.page}
                          onClick={() => {
                            goTo(result.page);
                            setSearchOpen(false);
                          }}
                        >
                          <strong>p. {result.page}</strong>
                          <span><SearchHighlight text={result.text} query={search} /></span>
                          <ChevronRight size={14} />
                        </button>
                      ))
                    ) : (
                      <p>일치하는 본문이 없습니다.</p>
                    )}
                  </section>
                )}
              </div>
            )}
            <PdfViewer
              key={`${source.id}-${desktop && preferences.pdfHardwareAcceleration}`}
              ref={viewer}
              source={source}
              data={data}
              zoom={zoom}
              hardwareAcceleration={desktop && preferences.pdfHardwareAcceleration}
              onZoomChange={setZoom}
              activePage={page}
              searchQuery={search.trim()}
              regionMode={regionMode}
              translationOpen={translationOpen}
              translations={translations}
              translationVersions={translationVersions}
              translationPage={translationPage}
              translationDraft={translationDraft}
              answerStream={answerStream}
              translationError={translationError}
              aiBusy={!!busy}
              onCancel={viewerCancel}
              onCopy={viewerCopy}
              onCloseTranslation={viewerCloseTranslation}
              translatingPage={
                busy?.target === "translation" ? busy.page : undefined
              }
              onLoad={onLoaded}
              onPageCount={setPageCount}
              onPageChange={setPage}
              onSelection={setSelectedPassage}
              onRegion={viewerRegion}
              onTranslate={viewerTranslate}
              onFigure={viewerFigure}
              onFigureQuestion={viewerFigureQuestion}
              onEquation={viewerEquation}
              onError={toast}
            />
            <footer
              className={cn(
                "reader-footer border-0 flex items-center gap-4 h-[29px] shrink-0 bg-[#f9f8f6] border-t-1 border-solid border-t-border py-0 px-[21px] text-menu text-muted-foreground",
                "[&_>_span:first-child]:flex [&_>_span:first-child]:gap-[5px] [&_>_span:first-child]:items-center",
                "[&_>_button]:flex [&_>_button]:gap-[5px] [&_>_button]:items-center [&_>_button]:text-muted-foreground",
                "[&_>_button:hover]:text-primary",
                "dark:bg-[#282828] dark:border-border",
                "tablet:[&_>_span:first-child]:text-[10px]",
                "tablet:py-0 tablet:px-[11px] tablet:gap-[7px]",
                "mobile:py-0 mobile:px-[13px]",
              )}
            >
              <button onClick={() => setShortcuts(true)}>
                <Command size={12} />
                단축키
              </button>
              <span className="page-footer-number ml-auto text-[10px]">
                {page} of {pageCount || "—"}
              </span>
            </footer>
          </section>

          {rightOpen && (
            <DetachedWindow enabled={detachWindows} kind="assistant" title={`Lumen · AI 도우미 · ${title}`}
              onClose={() => setRightOpen(false)} onDetached={setAssistantDetached}
              onFailure={() => toast("별도 창을 열지 못해 읽기 화면에 표시합니다.")}>
            <aside
              className={cn(
                "assistant-panel relative border-0 flex flex-col min-w-0 min-h-0 bg-background border-l-1 border-solid border-l-border overflow-hidden",
                "dark:bg-background",
                "mobile:absolute mobile:right-0 mobile:top-0 mobile:bottom-0 mobile:w-[min(360px,_92vw)] mobile:z-40 mobile:shadow-[-10px_0_40px_#26262615]",
              )}
              aria-label="AI 도우미"
              id="assistant-panel"
            >
              <AssistantWidthHandle />
              <div
                className={cn(
                  "right-tabs border-0 flex py-0 px-4 h-13 gap-3 border-b-1 border-solid border-b-border shrink-0 overflow-x-auto [&_button]:shrink-0",
                  "[&_button]:flex [&_button]:gap-1.5 [&_button]:items-center [&_button]:text-muted-foreground [&_button]:relative [&_button]:text-menu [&_button]:pb-0.5 [&_button]:whitespace-nowrap",
                  "[&_button:hover]:text-foreground",
                  "[&_button.active]:text-foreground [&_button.active]:font-semibold",
                  "[&_button.active::after]:[content:'']",
                  "[&_button.active::after]:absolute [&_button.active::after]:bottom-[-1px] [&_button.active::after]:h-0.5 [&_button.active::after]:bg-primary [&_button.active::after]:left-0 [&_button.active::after]:right-0",
                  "[&_button_>_span]:text-[10px] [&_button_>_span]:py-[1px] [&_button_>_span]:px-1 [&_button_>_span]:rounded-[3px] [&_button_>_span]:bg-accent",
                  "[&_.assistant-close]:ml-auto [&_.assistant-close]:self-center [&_.assistant-close]:justify-center [&_.assistant-close]:p-0 [&_.assistant-close]:text-subtle",
                  "compact-screen:gap-3 compact-screen:py-0 compact-screen:px-3",
                  "dark:[&_button]:text-subtle",
                  "dark:[&_button.active]:text-foreground",
                )}
              >
                <button
                  className={cn(tab === "chat" && "active")}
                  onClick={() => setTab("chat")}
                >
                  <MessageCircle size={15} />
                  채팅
                </button>
                <button
                  className={cn(tab === "notes" && "active")}
                  onClick={() => setTab("notes")}
                >
                  <StickyNote size={15} />
                  노트{notes.length > 0 && <span>{notes.length}</span>}
                </button>
                <button
                  className={cn(tab === "summary" && "active")}
                  onClick={() => setTab("summary")}
                >
                  <FileText size={15} />
                  전체 요약
                </button>
                <button
                  className={cn(tab === "brief-summary" && "active")}
                  onClick={() => setTab("brief-summary")}
                >
                  <Sparkles size={15} />
                  세 줄 요약
                </button>
                <button
                  className={cn(iconButtonClassName, "assistant-close")}
                  onClick={() => setRightOpen(false)}
                  aria-label="AI 패널 닫기"
                >
                  <X size={16} />
                </button>
              </div>
              {(tab === "summary" || tab === "brief-summary") && (
                <section aria-label={summaryTitle} className="summary-panel flex flex-1 flex-col min-h-0">
                  <div className="p-5 border-b border-border shrink-0">
                    <h2 className="text-sm font-medium mb-2">{summaryTitle}</h2>
                    <p className="text-menu text-muted-foreground leading-relaxed mb-3">
                      {summaryMode === "brief-summary"
                        ? "논문 전문을 읽고 핵심 기여, 방법론, 주요 결과를 세 문장으로 요약합니다."
                        : "논문에서 추출한 전문을 사용해 연구 문제부터 결과와 한계까지 요약합니다."}
                    </p>
                    {busy?.target === summaryMode ? (
                      <button className="text-menu border border-border rounded-md px-3 py-2" onClick={cancel}>
                        요약 중단
                      </button>
                    ) : (
                      <button className="text-menu bg-primary text-primary-foreground rounded-md px-3 py-2 disabled:opacity-50"
                        disabled={!data || data.complete === false || !!busy} onClick={() => void summarizePaper(summaryMode)}>
                        {displayedSummary.text ? "다시 요약하기" : "요약하기"}
                      </button>
                    )}
                  </div>
                  <div className={cn("flex-1 min-h-0 overflow-auto p-5 [&_.markdown]:text-chat", answerMarkdownClassName)} aria-busy={busy?.target === summaryMode}>
                    {busy?.target === summaryMode && (
                      <p role="status" className="flex items-center gap-2 text-menu text-muted-foreground mb-3">
                        <LoaderCircle size={14} className="animate-reader-spin" />{summaryTitle}을 작성하고 있습니다…
                      </p>
                    )}
                    {displayedSummary.error && busy?.target !== summaryMode && <p role="alert" className="text-menu text-destructive mb-3">{displayedSummary.error}</p>}
                    {(displayedSummary.text || busy?.target === summaryMode) && <StreamingMarkdown stream={answerStream} active={busy?.target === summaryMode}>{displayedSummary.text}</StreamingMarkdown>}
                    {!displayedSummary.text && !displayedSummary.error && busy?.target !== summaryMode &&
                      <p className="text-menu text-muted-foreground">요약하기를 누르면 이곳에 요약이 표시됩니다.</p>}
                    {displayedSummary.text && busy?.target !== summaryMode && (
                      <div className="flex gap-3 mt-4 text-menu text-muted-foreground">
                        <button onClick={() => void copy(displayedSummary.text)}>요약 복사</button>
                        <button onClick={() => addNote(displayedSummary.text, undefined, 1)}>요약 노트로 저장</button>
                      </div>
                    )}
                  </div>
                </section>
              )}
              {tab === "chat" && (
                <>
                  <div
                    className={cn(
                      "chat-scroll flex-1 min-h-0 overflow-auto",
                      "[&_.markdown]:text-chat",
                    )}
                  >
                    {messages.length === 0 ? (
                      <div
                        className={cn(
                          "chat-welcome p-6 text-left",
                          "[&_h2]:text-[calc(var(--font-chat)_+_2px)] [&_h2]:font-medium [&_h2]:mt-0 [&_h2]:mr-0 [&_h2]:mb-4 [&_h2]:ml-0 [&_h2]:text-foreground",
                          "compact-screen:p-5",
                          "short-screen:pt-[15px]",
                        )}
                      >
                        <h2>논문에 질문하세요</h2>
                        <div
                          className={cn(
                            "suggestion-list flex flex-col gap-1.5",
                            "[&_>_button]:flex [&_>_button]:gap-2.5 [&_>_button]:items-center [&_>_button]:p-3 [&_>_button]:border [&_>_button]:border-solid [&_>_button]:border-border [&_>_button]:rounded-[7px]",
                            "[&_>_button]:text-left [&_>_button]:bg-background",
                            "[&_>_button:hover]:bg-accent",
                            "[&_strong]:block [&_strong]:text-chat [&_strong]:font-medium [&_strong]:text-foreground",
                            "dark:[&_>_button]:bg-[#2c2c2c] dark:[&_>_button]:border-[#3a3a3a]",
                            "compact-screen:[&_>_button]:py-[11px] compact-screen:[&_>_button]:px-[9px] compact-screen:[&_>_button]:gap-[7px]",
                            "short-screen:gap-[7px]",
                            "short-screen:[&_>_button]:pt-[9px] short-screen:[&_>_button]:pb-[9px]",
                          )}
                        >
                          <button
                            onClick={() =>
                              void sendChat(
                                "이 논문의 핵심 기여를 3가지로 요약해 줘.",
                              )
                            }
                            disabled={!data || data.complete === false || !!busy}
                          >
                            <span className="suggestion-icon grid place-items-center text-subtle">
                              <Sparkles size={16} />
                            </span>
                            <strong>핵심 요약</strong>
                          </button>
                          <button
                            onClick={() =>
                              void sendChat(
                                "이 논문의 주요 방법론을 직관적인 예시로 쉽게 설명해 줘.",
                              )
                            }
                            disabled={!data || data.complete === false || !!busy}
                          >
                            <span className="suggestion-icon grid place-items-center text-subtle">
                              <BookOpen size={16} />
                            </span>
                            <strong>방법론 설명</strong>
                          </button>
                          <button
                            onClick={() =>
                              void sendChat(
                                "이 논문의 실험 결과와 한계점을 근거 페이지 번호와 함께 설명해 줘.",
                              )
                            }
                            disabled={!data || data.complete === false || !!busy}
                          >
                            <span className="suggestion-icon grid place-items-center text-subtle">
                              <Scan size={16} />
                            </span>
                            <strong>실험 결과와 한계</strong>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="messages flex flex-col gap-[21px] py-6 px-[23px]">
                        {messages.map((message) => (
                          <article
                            key={message.id}
                            aria-busy={
                              busy?.target === "chat" &&
                              message.id === messages.at(-1)?.id
                            }
                            className={cn(
                              "message animate-reader-fade",
                              "[&.user]:bg-[#f4f4f4] [&.user]:border [&.user]:border-solid [&.user]:border-border [&.user]:rounded-[9px] [&.user]:p-[13px]",
                              "[&.user_.message-meta]:text-muted-foreground [&.user_.message-meta]:mb-2",
                              "[&.user_.markdown]:text-[12px] [&.user_.markdown]:text-subtle",
                              "[&.error]:border [&.error]:border-solid [&.error]:border-[#efddd8] [&.error]:bg-[#fff9f6] [&.error]:p-3 [&.error]:rounded-[7px]",
                              "[&.error_.markdown]:text-[#9a5a44] dark:[&.error_.markdown]:text-[#e3b3a2]",
                              "dark:[&.user]:bg-[#2c2c2c] dark:[&.user]:border-[#3a3a3a]",
                              "dark:[&.error]:bg-[#392e2b] dark:[&.error]:border-[#584237]",
                              message.role,
                              message.error && "error",
                              message.role === "assistant" && !message.error && answerMarkdownClassName,
                            )}
                          >
                            <div
                              className={cn(
                                "message-meta flex items-center gap-1.5 text-primary mb-2.5 text-[11px]",
                                "[&_strong]:font-[550]",
                                "[&_>_button]:ml-auto [&_>_button]:text-muted-foreground [&_>_button]:text-[10px] [&_>_button]:border [&_>_button]:border-solid [&_>_button]:border-border [&_>_button]:py-0.5 [&_>_button]:px-[5px]",
                                "[&_>_button]:rounded-[4px]",
                              )}
                            >
                              {message.role === "assistant" ? (
                                <>
                                  <Sparkles size={14} />
                                  <strong>Lumen</strong>
                                  {busy?.target === "chat" &&
                                    message.id === messages.at(-1)?.id &&
                                    message.text && (
                                      <LoaderCircle
                                        size={12}
                                        className="spin animate-reader-spin"
                                        aria-label="답변 생성 중"
                                      />
                                    )}
                                </>
                              ) : (
                                <>
                                  <span className="user-dot w-[17px] h-[17px] rounded-full bg-border grid place-items-center text-[10px] text-muted-foreground">
                                    Y
                                  </span>
                                  <strong>나</strong>
                                </>
                              )}
                              <button onClick={() => goTo(message.page)}>
                                p. {message.page}
                              </button>
                            </div>
                            {message.text || (busy?.target === "chat" && message.id === messages.at(-1)?.id) ? (
                              <StreamingMarkdown stream={answerStream} active={busy?.target === "chat" && message.id === messages.at(-1)?.id} autoScroll={message.id === messages.at(-1)?.id} status={aiStatus || undefined}>{message.text}</StreamingMarkdown>
                            ) : (
                              <div
                                className={cn(
                                  "thinking flex items-center gap-[3px] py-[9px] px-0 text-primary",
                                  "[&_>_span]:w-1 [&_>_span]:h-1 [&_>_span]:rounded-full [&_>_span]:bg-muted-foreground [&_>_span]:animate-reader-pulse",
                                  "[&_>_span:nth-child(2)]:[animation-delay:0.15s]",
                                  "[&_>_span:nth-child(3)]:[animation-delay:0.3s]",
                                  "[&_small]:ml-[7px] [&_small]:text-muted-foreground [&_small]:text-[11px]",
                                )}
                              >
                                <span />
                                <span />
                                <span />
                                <small>{aiStatus || "논문에서 답을 찾고 있어요"}</small>
                              </div>
                            )}
                            {message.errorMessage && (
                              <div
                                className={cn(
                                  "inline-error flex items-center gap-3 p-3 bg-[#fbf2ee] border border-solid border-[#efdfd6] rounded-[5px] text-[#9a5a44] dark:text-[#e3b3a2] text-[12px] mt-[15px] leading-[1.7]",
                                  "[&_button]:text-[#84432f] dark:[&_button]:text-[#f0c9bc] [&_button]:text-[11px] [&_button]:underline [&_button]:shrink-0",
                                  "dark:bg-[#392e2b] dark:border-[#584237]",
                                )}
                                role="alert"
                              >
                                {message.errorMessage}
                              </div>
                            )}
                            {message.role === "assistant" &&
                              message.text &&
                              !message.error &&
                              !(
                                busy?.target === "chat" &&
                                message.id === messages.at(-1)?.id
                              ) && (
                                <div
                                  className={cn(
                                    "message-actions flex gap-2.5 pt-[5px] text-muted-foreground",
                                    "[&_button:hover]:text-primary",
                                  )}
                                >
                                  <button
                                    onClick={() => void copy(message.text)}
                                    aria-label="답변 복사"
                                  >
                                    <Clipboard size={13} />
                                  </button>
                                  <button
                                    onClick={() =>
                                      addNote(
                                        message.text,
                                        undefined,
                                        message.page,
                                      )
                                    }
                                    aria-label="답변 노트로 저장"
                                  >
                                    <StickyNote size={13} />
                                  </button>
                                </div>
                              )}
                          </article>
                        ))}
                      </div>
                    )}
                    <div ref={chatEnd} />
                  </div>
                  <div
                    className={cn(
                      "chat-bottom border-0 pt-[17px] pr-[21px] pb-3 pl-[21px] shrink-0 border-t-1 border-solid border-t-border bg-background",
                      "dark:bg-background",
                    )}
                  >
                    <form
                      className={cn(
                        "chat-composer bg-[#fbfbfb] border border-solid border-border rounded-[9px] pt-[13px] pr-3 pb-2.5 pl-3 shadow-[0_2px_3px_#20202003]",
                        "[&:focus-within]:border-primary [&:focus-within]:shadow-[0_0_0_2px_#bbbbbb1a]",
                        "[&_textarea]:w-full [&_textarea]:bg-transparent [&_textarea]:resize-none [&_textarea]:min-h-8.5 [&_textarea]:max-h-25 [&_textarea]:border-0 [&_textarea]:text-chat [&_textarea]:p-0 [&_textarea]:leading-[1.7]",
                        "dark:bg-[#2c2c2c] dark:border-[#3a3a3a]",
                      )}
                      onSubmit={(event) => {
                        event.preventDefault();
                        void sendChat();
                      }}
                    >
                      <textarea
                        ref={chatInput}
                        aria-label="논문에 질문"
                        placeholder="논문에 질문…"
                        value={question}
                        maxLength={8000}
                        onChange={(event) => setQuestion(event.target.value)}
                        onKeyDown={(event) => {
                          if (
                            event.key === "Enter" &&
                            !event.shiftKey &&
                            !event.nativeEvent.isComposing
                          ) {
                            event.preventDefault();
                            void sendChat();
                          }
                        }}
                        rows={2}
                      />
                      <div
                        className={cn(
                          "composer-controls flex justify-between items-end mt-[9px] gap-2.5",
                          "[&_>_span]:flex [&_>_span]:items-center [&_>_span]:gap-[5px] [&_>_span]:text-[10px] [&_>_span]:text-muted-foreground [&_>_span]:max-w-62.5 [&_>_span]:overflow-hidden",
                        )}
                      >
                        <ModelControls
                          compact
                          provider={ai.label}
                          model={model}
                          reasoning={preferences.reasoning}
                          models={models}
                          onModel={setModel}
                          onReasoning={(reasoning) =>
                            setPreferences((previous) => ({
                              ...previous,
                              reasoning,
                            }))
                          }
                        />
                        {busy?.target === "chat" ? (
                          <button
                            type="button"
                            className={cn(
                              "send-button h-[27px] w-[27px] bg-primary text-white inline-flex items-center justify-center rounded-[6px] shrink-0",
                              "[&:hover:not(:disabled)]:bg-primary",
                              "[&:disabled]:opacity-55.00000000000001 [&:disabled]:bg-primary",
                              "[&.stop]:bg-primary",
                              "stop",
                            )}
                            onClick={cancel}
                            aria-label="답변 중단"
                          >
                            <Square size={13} fill="currentColor" />
                          </button>
                        ) : (
                          <button
                            className={cn(
                              "send-button h-[27px] w-[27px] bg-primary text-white inline-flex items-center justify-center rounded-[6px] shrink-0",
                              "[&:hover:not(:disabled)]:bg-primary",
                              "[&:disabled]:opacity-55.00000000000001 [&:disabled]:bg-primary",
                              "[&.stop]:bg-primary",
                            )}
                            type="submit"
                            disabled={!question.trim() || !!busy || !data || data.complete === false}
                            aria-label="질문 보내기"
                          >
                            <ArrowUp size={18} />
                          </button>
                        )}
                      </div>
                    </form>
                  </div>
                </>
              )}
              {tab === "notes" && (
                <>
                  <div
                    className={cn(
                      "notes-toolbar border-0 flex justify-between items-center py-[17px] px-[23px] text-[11px] text-muted-foreground border-b-1 border-solid border-b-border",
                      "[&_>_button]:flex [&_>_button]:gap-[5px] [&_>_button]:items-center [&_>_button]:text-primary [&_>_button]:text-[11px]",
                    )}
                  >
                    <span>{notes.length}개의 읽기 노트</span>
                    <button onClick={downloadNotes} disabled={!notes.length}>
                      <ArrowDownToLine size={14} />
                      내보내기
                    </button>
                  </div>
                  <div
                    className={cn(
                      "notes-scroll flex-1 min-h-0 overflow-auto py-5 px-[23px]",
                      "[&_.markdown]:text-notes",
                    )}
                  >
                    <form
                      className={cn(
                        "note-composer border border-solid border-border rounded-[7px] p-3 bg-[#fbfbfb] mb-[19px]",
                        "[&:focus-within]:border-primary",
                        "[&_textarea]:bg-transparent [&_textarea]:resize-y [&_textarea]:border-0 [&_textarea]:p-0 [&_textarea]:w-full [&_textarea]:text-notes [&_textarea]:min-h-15 [&_textarea]:leading-[1.8]",
                        "[&_>_div]:flex [&_>_div]:justify-between [&_>_div]:items-center [&_>_div]:mt-[9px]",
                        "[&_>_div_>_span]:text-[10px] [&_>_div_>_span]:text-muted-foreground",
                        "dark:bg-[#2c2c2c] dark:border-[#3a3a3a]",
                      )}
                      onSubmit={(event) => {
                        event.preventDefault();
                        addNote(noteDraft);
                      }}
                    >
                      <textarea
                        aria-label="새 노트"
                        value={noteDraft}
                        onChange={(event) => setNoteDraft(event.target.value)}
                        placeholder="노트 작성…"
                        maxLength={20000}
                        rows={3}
                      />
                      <div>
                        <span>p. {page}에 기록</span>
                        <button
                          className="small-primary flex items-center gap-1 py-1.5 px-2 text-white bg-primary rounded-[4px] text-[11px]"
                          disabled={!noteDraft.trim()}
                        >
                          <Plus size={13} />
                          노트 추가
                        </button>
                      </div>
                    </form>
                    {notes.length ? (
                      notes.map((note) => (
                        <article
                          className={cn(
                            "note-card p-[13px] rounded-[7px] border border-solid border-border bg-[#fefcfa] mb-3",
                            "[&_blockquote]:border-0 [&_blockquote]:mt-0 [&_blockquote]:mr-0 [&_blockquote]:mb-3 [&_blockquote]:ml-0 [&_blockquote]:pl-[9px] [&_blockquote]:border-l-[2px] [&_blockquote]:border-solid",
                            "[&_blockquote]:border-l-[#cacaca] [&_blockquote]:text-[11px] [&_blockquote]:text-muted-foreground [&_blockquote]:max-h-25 [&_blockquote]:overflow-auto [&_blockquote]:leading-[1.8]",
                            "[&_.markdown]:text-[12px]",
                            "dark:bg-[#2c2c2c] dark:border-[#3a3a3a]",
                          )}
                          key={note.id}
                        >
                          <div
                            className={cn(
                              "note-meta flex items-center text-[10px] text-muted-foreground mb-[11px] gap-[7px]",
                              "[&_>_button:first-child]:flex [&_>_button:first-child]:items-center [&_>_button:first-child]:gap-[3px] [&_>_button:first-child]:text-muted-foreground",
                              "[&_time]:ml-auto [&_time]:text-[10px]",
                            )}
                          >
                            <button onClick={() => goTo(note.page)}>
                              <StickyNote size={12} />
                              p. {note.page}
                            </button>
                            <time>
                              {new Date(note.createdAt).toLocaleDateString(
                                "ko-KR",
                                { month: "short", day: "numeric" },
                              )}
                            </time>
                            <button
                              className={cn(
                                "note-delete",
                                "[&:hover]:text-[#b77878]",
                              )}
                              onClick={() =>
                                setNotes((previous) =>
                                  previous.filter(
                                    (item) => item.id !== note.id,
                                  ),
                                )
                              }
                              aria-label="노트 삭제"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                          {note.quote && <blockquote>{note.quote}</blockquote>}
                          <Markdown>{note.text}</Markdown>
                        </article>
                      ))
                    ) : (
                      <div
                        className={cn(
                          "notes-empty text-center py-[55px] px-0 text-muted-foreground",
                          "[&_h3]:text-[14px] [&_h3]:font-normal [&_h3]:text-muted-foreground [&_h3]:mt-4 [&_h3]:mr-0 [&_h3]:mb-3 [&_h3]:ml-0",
                        )}
                      >
                        <h3>아직 노트가 없습니다</h3>
                      </div>
                    )}
                  </div>
                </>
              )}
            </aside>
            </DetachedWindow>
          )}
        </div>
      </div>

      {selectedPassage && (
        <SelectionActions
          selection={selectedPassage}
          onDismiss={dismissSelection}
          onChoose={(intent) =>
            openSelection(selectedPassage.text, selectedPassage.page, intent, selectedPassage)
          }
        />
      )}
      {modal && (
        <DetachedWindow enabled={detachWindows} kind="explanation" title={`Lumen · ${modal.title} · ${title}`}
          onClose={closeModal} onFailure={() => toast("별도 창을 열지 못해 읽기 화면에 표시합니다.")}>
        <Modal
          title={modal.title}
          description={`${modal.page}페이지 · ${title}`}
          icon={
            modal.visualProfile === "equation" ? <Sigma size={22} /> : modal.kind === "figure" ? (
              <Scan size={22} />
            ) : (
              <Sparkles size={22} />
            )
          }
          onClose={closeModal}
          className="explanation-modal"
          nonBlocking
        >
          <div
            className={cn(
              "explanation-body py-[23px] px-[25px] overflow-auto min-h-0 flex-1",
              "mobile:p-[17px]",
              "[&_.markdown]:text-explanation",
            )}
          >
            <div
              className={cn(
                "selected-passage border border-solid border-border bg-[#f8f8f8] p-4 rounded-[8px]",
                "[&_blockquote]:font-serif [&_blockquote]:text-explanation [&_blockquote]:text-subtle [&_blockquote]:m-0 [&_blockquote]:max-h-35 [&_blockquote]:overflow-auto [&_blockquote]:leading-[1.85]",
                "dark:bg-[#2c2c2c] dark:border-[#3a3a3a]",
              )}
            >
              <blockquote>{modal.selection}</blockquote>
              {modal.origin === "translation" && (modal.sourceText ? (
                <details className="mt-3 text-xs text-muted-foreground">
                  <summary className="cursor-pointer">대응 원문 보기</summary>
                  <p className="mt-2 whitespace-pre-wrap">{modal.sourceText}</p>
                </details>
              ) : (
                <p className="mt-3 text-xs text-muted-foreground">원문 줄 연결이 없는 번역입니다. 다시 번역하면 원문과 연결됩니다.</p>
              ))}
            </div>
            {modal.image && (
              <div
                className={cn(
                  "visual-preview mt-4 mr-0 mb-0 ml-0 border border-solid border-border bg-[#f4f4f4] rounded-[6px] max-h-42.5 overflow-auto text-center",
                  "[&_img]:block [&_img]:w-auto [&_img]:h-40 [&_img]:my-0 [&_img]:mx-auto [&_img]:object-contain",
                  "[&.cropped_img]:w-full [&.cropped_img]:h-auto [&.cropped_img]:max-h-62.5 [&.cropped_img]:object-contain",
                  "dark:bg-[#272727] dark:border-border",
                  (modal.title === "선택한 영역" || modal.visualProfile === "equation") && "cropped",
                )}
              >
                <NextImage
                  src={modal.image}
                  alt={`${modal.title} 분석에 사용되는 PDF 이미지`}
                  width={1600}
                  height={2200}
                  unoptimized
                />
              </div>
            )}
            {modal.kind === "text" && (
              <div
                className={cn(
                  "explanation-tabs border-0 flex gap-5 mt-[17px] mr-0 mb-5 ml-0 border-b-1 border-solid border-b-border",
                  "[&_button]:flex [&_button]:gap-[5px] [&_button]:items-center [&_button]:text-[12px] [&_button]:py-[11px] [&_button]:px-0 [&_button]:text-muted-foreground [&_button]:relative",
                  "[&_button:hover]:text-foreground",
                  "[&_button.active]:text-foreground [&_button.active]:font-semibold",
                  "[&_button.active::after]:[content:'']",
                  "[&_button.active::after]:absolute [&_button.active::after]:bottom-[-1px] [&_button.active::after]:left-0 [&_button.active::after]:right-0 [&_button.active::after]:h-0.5 [&_button.active::after]:bg-primary",
                )}
              >
                {(
                  [
                    {
                      id: "explain",
                      label: "쉬운 설명",
                      icon: <Sparkles size={14} />,
                    },
                    {
                      id: "chat",
                      label: "질문하기",
                      icon: <MessageCircle size={14} />,
                    },
                    {
                      id: "translate",
                      label: "번역",
                      icon: <Languages size={14} />,
                    },
                  ] as const
                ).filter(item => modal.origin !== "translation" || item.id !== "translate").map((item) => (
                  <button
                    key={item.id}
                    className={cn(modal.intent === item.id && "active")}
                    onClick={() => {
                      if (busy?.target === "modal") cancel();
                      setModal({
                        ...modal,
                        id: crypto.randomUUID(),
                        intent: item.id,
                        answer: "",
                        error: "",
                      });
                    }}
                  >
                    {item.icon}
                    {item.label}
                  </button>
                ))}
              </div>
            )}
            {busy?.target === "modal" && (
              <div
                className={cn(
                  "modal-thinking flex items-center gap-2 pt-6 pr-0 pb-3 pl-0 text-[12px] text-muted-foreground",
                  "[&_>_button]:ml-auto [&_>_button]:py-1 [&_>_button]:px-[9px] [&_>_button]:border [&_>_button]:border-solid [&_>_button]:border-border [&_>_button]:rounded-[4px] [&_>_button]:text-[11px]",
                )}
              >
                <LoaderCircle size={17} className="spin animate-reader-spin" />
                <span>
                  {modal.visualProfile === "equation" ? "수식과 주변 본문을 함께 살펴보고 있어요" : modal.kind === "figure"
                    ? "그림과 본문을 함께 살펴보고 있어요"
                    : "논문의 맥락에서 읽고 있어요"}
                </span>
                <button onClick={cancel}>중단</button>
              </div>
            )}
            {modal.answer || busy?.target === "modal" ? (
              <div
                className={cn(
                  "pt-2",
                  answerMarkdownClassName,
                  "[&_.markdown]:text-[13px] [&_.markdown]:leading-[2]",
                )}
              >
                <StreamingMarkdown className="explanation-answer" stream={answerStream} active={busy?.target === "modal"}>{modal.answer}</StreamingMarkdown>
              </div>
            ) : (
              !busy &&
              !modal.error &&
              modal.intent !== "chat" && (
                <div
                  className={cn(
                    "selection-empty text-center py-[27px] px-2.5 text-muted-foreground",
                    "[&_.primary-button]:text-[12px]",
                  )}
                >
                  <button
                    className={primaryButtonClassName}
                    onClick={() => void requestModal(modal)}
                    disabled={!!busy}
                  >
                    <Sparkles size={14} />
                    {modal.intent === "translate"
                      ? "선택한 문장 번역"
                      : "설명 요청"}
                  </button>
                </div>
              )
            )}
            {modal.error && (
              <div
                className={cn(
                  "inline-error flex items-center gap-3 p-3 bg-[#fbf2ee] border border-solid border-[#efdfd6] rounded-[5px] text-[#9a5a44] dark:text-[#e3b3a2] text-[12px] mt-[15px] leading-[1.7]",
                  "[&_button]:text-[#84432f] dark:[&_button]:text-[#f0c9bc] [&_button]:text-[11px] [&_button]:underline [&_button]:shrink-0",
                  "dark:bg-[#392e2b] dark:border-[#584237]",
                )}
                role="alert"
              >
                {modal.error}
                <button
                  disabled={!!busy}
                  onClick={() => void requestModal(modal)}
                >
                  다시 시도
                </button>
              </div>
            )}
          </div>
          <div
            className={cn(
              "explanation-footer border-0 border-t-1 border-solid border-t-border pt-4 pr-[25px] pb-5 pl-[25px] shrink-0 bg-background",
              "dark:bg-background",
              "mobile:py-[13px] mobile:px-[17px]",
            )}
          >
            {modal.answer && busy?.target !== "modal" && (
              <div
                className={cn(
                  "explanation-tools flex gap-[17px] items-center mb-4",
                  "[&_button]:flex [&_button]:gap-[5px] [&_button]:items-center [&_button]:text-muted-foreground [&_button]:text-[11px]",
                  "[&_button:last-child]:ml-auto [&_button:last-child]:text-primary",
                  "[&_button:hover]:text-primary",
                  "mobile:gap-3",
                  "mobile:[&_button]:text-[10px]",
                )}
              >
                <button
                  onClick={() =>
                    addNote(modal.answer, modal.selection, modal.page)
                  }
                >
                  <StickyNote size={14} />
                  노트로 저장
                </button>
                <button onClick={() => void copy(modal.answer)}>
                  <Clipboard size={14} />
                  복사
                </button>
                <button
                  onClick={() => {
                    setMessages((previous) => [
                      ...previous,
                      {
                        id: crypto.randomUUID(),
                        role: "user",
                        text: `다음 ${modal.kind === "figure" ? "그림·표" : "문장"}에 대한 설명: ${modal.selection}`,
                        page: modal.page,
                      },
                      {
                        id: crypto.randomUUID(),
                        role: "assistant",
                        text: modal.answer,
                        page: modal.page,
                      },
                    ]);
                    setTab("chat");
                    setRightOpen(true);
                    closeModal();
                  }}
                >
                  채팅으로 이어가기
                  <ArrowRight size={13} />
                </button>
              </div>
            )}
            <form
              className={cn(
                "modal-composer flex gap-[9px] items-center pt-2 pr-2.5 pb-2 pl-3.5 border border-solid border-border bg-[#fbfbfb] rounded-[7px]",
                "[&:focus-within]:border-primary",
                "[&_input]:w-full [&_input]:min-w-0 [&_input]:border-0 [&_input]:bg-transparent [&_input]:text-explanation [&_input]:py-1 [&_input]:px-0",
                "dark:bg-[#2c2c2c] dark:border-[#3a3a3a]",
              )}
              onSubmit={(event) => {
                event.preventDefault();
                if (modal.question.trim()) void requestModal(modal);
              }}
            >
              <input
                aria-label="선택한 내용에 질문"
                placeholder={
                  modal.answer ? "이어서 질문…" : "선택한 내용에 질문…"
                }
                maxLength={8000}
                value={modal.question}
                onChange={(event) =>
                  setModal({ ...modal, question: event.target.value })
                }
              />
              <button
                className={cn(
                  "send-button h-[27px] w-[27px] bg-primary text-white inline-flex items-center justify-center rounded-[6px] shrink-0",
                  "[&:hover:not(:disabled)]:bg-primary",
                  "[&:disabled]:opacity-55.00000000000001 [&:disabled]:bg-primary",
                  "[&.stop]:bg-primary",
                )}
                disabled={!modal.question.trim() || !!busy}
                aria-label="선택한 내용 질문 보내기"
              >
                <ArrowUp size={17} />
              </button>
            </form>
          </div>
        </Modal>
        </DetachedWindow>
      )}
      {settings && (
        <Modal
          title="리더 설정"
          onClose={() => setSettings(false)}
          icon={<Terminal size={22} />}
          className="settings-modal w-125"
        >
          <div className="settings-body p-5 overflow-auto min-h-0">
            <div
              className={cn(
                "connection-card flex items-start gap-[11px] bg-[#fbf8f5] p-3 border border-solid border-[#eee3d9] rounded-[8px] mb-4",
                "[&.connected]:bg-[#f6faf7] [&.connected]:border-[#dfeae2]",
                "[&_>_div]:flex-1",
                "[&_strong]:text-[12px] [&_strong]:font-medium",
                "[&_p]:text-[11px] [&_p]:text-subtle [&_p]:mt-2 [&_p]:mr-0 [&_p]:mb-1 [&_p]:ml-0 [&_p]:leading-[1.7]",
                "[&_>_button]:text-[11px] [&_>_button]:py-[7px] [&_>_button]:px-[9px] [&_>_button]:shrink-0",
                "dark:[&.connected]:bg-[#29332d] dark:[&.connected]:border-[#37463c]",
                status?.authenticated && "connected",
              )}
              title={status?.version}
            >
              <span
                className={cn(
                  "status-dot w-[5px] h-[5px] rounded-full bg-[#b09a8b] shrink-0",
                  "[.connected_&]:bg-[#7ea68e] [.connected_&]:shadow-[0_0_0_3px_#7ea68e12]",
                )}
              />
              <div>
                <strong>
                  {status?.authenticated ? `${ai.name} 연결됨` : `${ai.name} 연결 필요`}
                </strong>
                {!status?.authenticated && (
                  <p role="status">{status?.message || "연결 상태 확인 중…"}</p>
                )}
              </div>
              <button
                onClick={() => void refreshStatus()}
                className={secondaryButtonClassName}
              >
                다시 확인
              </button>
            </div>
            {!status?.authenticated && (
              <div
                className={cn(
                  "setup-steps rounded-[7px] p-4 border border-solid border-border mb-[25px]",
                  "[&_p]:mt-0 [&_p]:mr-0 [&_p]:mb-[13px] [&_p]:ml-0 [&_p]:text-[12px] [&_p]:text-subtle",
                  "[&_code]:block [&_code]:p-[9px] [&_code]:my-[7px] [&_code]:mx-0 [&_code]:text-primary [&_code]:bg-accent [&_code]:text-[12px] [&_code]:rounded-[5px]",
                  "[&_>_span]:block [&_>_span]:text-[11px] [&_>_span]:text-muted-foreground [&_>_span]:mt-3",
                )}
              >
                <p>서버가 실행되는 컴퓨터의 터미널에서 실행하세요.</p>
                <code>{ai.install}</code>
                <code>{ai.login}</code>
                <span>설치 후 개발 서버를 다시 시작하면 연결됩니다.</span>
              </div>
            )}
            {desktop && (
              <section className="my-4 border-t border-border pt-4">
                <h3 className="mb-3 text-[13px] font-medium">창 분리</h3>
                <div className="flex items-center justify-between gap-4">
                  <label htmlFor="detached-windows" className="text-[12px] font-medium">사이드바·설명 창 분리</label>
                  <button id="detached-windows" type="button" role="switch"
                    aria-checked={preferences.detachedWindows} aria-describedby="detached-windows-description"
                    className={cn(secondaryButtonClassName, "min-w-16 shrink-0", preferences.detachedWindows && "border-primary text-primary")}
                    onClick={() => setPreferences(previous => ({ ...previous, detachedWindows: !previous.detachedWindows }))}>
                    {preferences.detachedWindows ? "ON" : "OFF"}
                  </button>
                </div>
                <p id="detached-windows-description" className="mt-2 text-[12px] leading-relaxed text-subtle">
                  AI 도우미와 문장·수식·그림 설명을 별도 macOS 창으로 열어 다른 모니터로 옮길 수 있습니다. 끄면 대화와 입력 내용을 유지한 채 읽기 화면으로 돌아옵니다. 창 위치와 크기는 자동으로 기억합니다.
                </p>
              </section>
            )}
            {desktop && (
              <section className="my-4 border-t border-border pt-4">
                <h3 className="mb-3 text-[13px] font-medium">PDF 렌더링</h3>
                <div className="flex items-center justify-between gap-4">
                  <label htmlFor="pdf-hardware-acceleration" className="text-[12px] font-medium">
                    PDF 하드웨어 가속
                  </label>
                  <button
                    id="pdf-hardware-acceleration"
                    type="button"
                    role="switch"
                    aria-checked={preferences.pdfHardwareAcceleration}
                    aria-describedby="pdf-hardware-acceleration-description"
                    className={cn(secondaryButtonClassName, "min-w-16 shrink-0", preferences.pdfHardwareAcceleration && "border-primary text-primary")}
                    onClick={() => setPreferences((previous) => ({
                      ...previous,
                      pdfHardwareAcceleration: !previous.pdfHardwareAcceleration,
                    }))}
                  >
                    {preferences.pdfHardwareAcceleration ? "ON" : "OFF"}
                  </button>
                </div>
                <p id="pdf-hardware-acceleration-description" className="mt-2 text-[12px] leading-relaxed text-subtle">
                  기본값은 OFF입니다. 문서에 따라 성능이 달라질 수 있으며, 변경하면 현재 논문을 다시 불러와 적용합니다.
                </p>
              </section>
            )}
            <section
              className={cn(
                "settings-section border-0 my-4 mx-0 pt-4 border-t-1 border-solid border-t-border",
                "[&_h3]:mt-0 [&_h3]:mr-0 [&_h3]:mb-[15px] [&_h3]:ml-0 [&_h3]:text-[13px] [&_h3]:font-[550]",
              )}
            >
              <h3>AI 실행 설정</h3>
              <label className="ai-provider-control flex flex-col gap-[7px] mb-3 text-[12px] [&_>_span]:text-subtle">
                <span>AI 제공자</span>
                <select
                  aria-label="AI 제공자"
                  className="w-full border border-solid border-border rounded-[6px] p-[9px] bg-background text-foreground text-[12px] focus-visible:[outline:2px_solid_var(--purple)]"
                  value={preferences.aiProvider}
                  onChange={(event) => changeProvider(event.target.value as AIProvider)}
                >
                  {(Object.keys(AI_PROVIDERS) as AIProvider[]).map((id) => (
                    <option key={id} value={id}>
                      {AI_PROVIDERS[id].name} · 로컬 CLI
                    </option>
                  ))}
                </select>
              </label>
              <ModelControls
                provider={ai.label}
                model={model}
                reasoning={preferences.reasoning}
                models={models}
                onModel={setModel}
                onReasoning={(reasoning) =>
                  setPreferences((previous) => ({ ...previous, reasoning }))
                }
              />
              {preferences.aiProvider === "codex" && (
                <label className="my-3 flex items-center gap-2 text-[12px]">
                  <input type="checkbox" checked={preferences.codexFastMode}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setPreferences(previous => ({ ...previous, codexFastMode: checked }));
                    }} />
                  Fast mode 사용
                </label>
              )}
              <TranslationModelControl
                provider={ai.label}
                model={translationModelOf(preferences)}
                models={models}
                onModel={(translationModel) =>
                  setPreferences((previous) => ({
                    ...previous,
                    [previous.aiProvider === "agy" ? "agyTranslationModel" : previous.aiProvider === "claude"
                      ? "claudeTranslationModel"
                      : "translationModel"]: translationModel,
                  }))
                }
              />
            </section>
            <section className="my-4 border-t border-border pt-4">
              <h3 className="mb-2 text-[13px] font-medium">답변 프롬프트</h3>
              <p className="mb-3 text-[12px] leading-relaxed text-subtle">공통 지침과 기능별 기본 프롬프트를 직접 수정할 수 있습니다.</p>
              <button className={secondaryButtonClassName} onClick={() => { setSettings(false); setPromptSettings(true); }}>
                프롬프트 설정
              </button>
            </section>
            <AppearanceControls
              preferences={preferences}
              onChange={setPreferences}
              dark={dark}
              onTheme={(value) => {
                setDark(value);
                document.documentElement.dataset.theme = value
                  ? "dark"
                  : "light";
                localStorage.setItem("lumen-theme", value ? "dark" : "light");
              }}
            />
            <details
              className={cn(
                "settings-details border-0 pt-4 border-t-1 border-solid border-t-border text-subtle text-[12px]",
                "[&_summary]:cursor-pointer [&_summary]:w-[fit-content]",
                "[&_summary:focus-visible]:[outline:2px_solid_var(--purple)]",
                "[&_summary:focus-visible]:outline-offset-[4px] [&_summary:focus-visible]:rounded-[3px]",
                "[&_p]:mt-3 [&_p]:mr-0 [&_p]:mb-0 [&_p]:ml-0 [&_p]:leading-[1.8]",
              )}
            >
              <summary>데이터 및 {ai.name} 연결 안내</summary>
              <p>
                PDF와 읽기 기록은 이 브라우저에 저장됩니다. 질문할 때 논문 본문,
                대화 맥락, 필요한 페이지 이미지를 {ai.name}에 전달합니다. {ai.name}의 AI
                추론은 연결된 모델 제공자에서 실행됩니다.
              </p>
              <p>
                모델·reasoning 설정은 채팅창과 동기화되며 다음 요청부터
                적용됩니다. 모델 목록은 로컬 {ai.name} 기준이며 접근 권한은
                계정에 따라 다릅니다. 병렬 에이전트를 사용하는 Ultra는 제공하지
                않습니다.
              </p>
              <p>
                번역 모델은 페이지와 선택 문장 번역에만 적용됩니다. 별도 모델을
                선택하면 로컬 {ai.name}에 설정된 기본 reasoning을 사용합니다. 저장된
                번역은 유지되며 다시 번역할 때 새 모델이 적용됩니다.
              </p>
              <p>PDF 원문 크기는 뷰어의 확대·축소로 조절합니다.</p>
            </details>
          </div>
          <div className="settings-footer border-0 py-3 px-5 border-t-1 border-solid border-t-border shrink-0">
            {settingsError && <p role="status" className="text-menu text-destructive mb-2">{settingsError}</p>}
            <button
              className={cn(
                "primary-button gap-2 items-center justify-center py-[11px] px-[17px] rounded-[7px] bg-primary text-white text-[12px] font-[550]",
                "[&:hover:not(:disabled)]:bg-primary-hover",
                "settings-save flex w-full",
              )}
              onClick={() => {
                if (!isValidModel(model)) {
                  toast("올바른 모델 이름을 입력해 주세요.");
                  return;
                }
                if (!isValidModel(translationModelOf(preferences))) {
                  setSettingsError("올바른 번역 모델 이름을 입력해 주세요.");
                  toast("올바른 번역 모델 이름을 입력해 주세요.");
                  return;
                }
                setSettingsError("");
                localStorage.setItem(ai.modelKey, model);
                setSettings(false);
                toast("설정을 저장했습니다.");
              }}
            >
              <Check size={15} />
              설정 저장
            </button>
          </div>
        </Modal>
      )}
      {promptSettings && (
        <PromptSettings
          overrides={promptOverrides}
          onClose={() => setPromptSettings(false)}
          onSave={(next) => {
            localStorage.setItem(PROMPT_STORAGE_KEY, JSON.stringify({ version: 1, overrides: next }));
            setPromptOverrides(next);
            setPromptSettings(false);
            toast("프롬프트를 저장했습니다. 다음 요청부터 적용됩니다.");
          }}
        />
      )}
      {shortcuts && (
        <Modal
          title="단축키"
          onClose={() => setShortcuts(false)}
          icon={<Command size={22} />}
          className="shortcuts-modal w-112.5"
        >
          <div
            className={cn(
              "shortcut-list pt-3 pr-[25px] pb-[25px] pl-[25px]",
              "[&_>_div]:border-0 [&_>_div]:flex [&_>_div]:justify-between [&_>_div]:items-center [&_>_div]:border-b-1 [&_>_div]:border-solid [&_>_div]:border-b-border [&_>_div]:py-3.5 [&_>_div]:px-0",
              "[&_>_div]:text-[12px] [&_>_div]:text-subtle",
              "[&_>_div:last-child]:border-b-0",
              "[&_kbd]:text-[11px] [&_kbd]:bg-accent [&_kbd]:text-muted-foreground [&_kbd]:py-1 [&_kbd]:px-[7px] [&_kbd]:rounded-[4px] [&_kbd]:font-sans",
            )}
          >
            <div>
              <span>PDF 열기</span>
              <kbd>Ctrl / ⌘ + O</kbd>
            </div>
            <div>
              <span>논문에 질문하기</span>
              <kbd>Ctrl / ⌘ + K</kbd>
            </div>
            <div>
              <span>본문 검색</span>
              <kbd>Ctrl / ⌘ + F</kbd>
            </div>
            <div>
              <span>PDF 화면 이동</span>
              <kbd>Ctrl / ⌘ + 드래그</kbd>
            </div>
            <div>
              <span>PDF 확대·축소</span>
              <kbd>Ctrl / ⌘ + 스크롤</kbd>
            </div>
            <div>
              <span>질문 보내기</span>
              <kbd>Enter</kbd>
            </div>
            <div>
              <span>질문 입력 줄 바꿈</span>
              <kbd>Shift + Enter</kbd>
            </div>
            <div>
              <span>모달·영역 선택 닫기</span>
              <kbd>Esc</kbd>
            </div>
          </div>
        </Modal>
      )}
      {dragging && (
        <div
          className={cn(
            "drop-overlay fixed inset-0 z-150 grid place-items-center bg-[#f8f8f8ef] backdrop-blur-[6px] border-[4px] border-dashed border-[#b9b9b9] text-muted-foreground pointer-events-none",
            "[&_>_div]:text-center",
            "[&_h2]:font-medium [&_h2]:text-[24px] [&_h2]:mt-4 [&_h2]:mr-0 [&_h2]:mb-0 [&_h2]:ml-0",
          )}
        >
          <div>
            <Upload size={40} strokeWidth={1.4} />
            <h2>PDF를 여기에 놓으세요</h2>
          </div>
        </div>
      )}
    </main>
  );
}
