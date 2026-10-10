"use client";

import dynamic from "next/dynamic";
import NextImage from "next/image";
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
import clsx from "clsx";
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
  CodexModel,
} from "@/lib/types";
import { buildContext } from "@/lib/pdf-data";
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
import LibraryDialog from "./library-dialog";
import Markdown from "./lazy-markdown";
import { useStableCallback } from "./use-stable-callback";
import Modal from "./modal";
import SelectionActions, { type SelectedPassage } from "./selection-actions";
import ModelControls from "./model-controls";
import TranslationModelControl from "./translation-model-control";
import AppearanceControls from "./appearance-controls";
import {
  DEFAULT_PREFERENCES,
  FONT_GROUPS,
  getAISettings,
  isValidModel,
  readPreferences,
  type ReaderPreferences,
} from "@/lib/preferences";

const PdfViewer = dynamic(() => import("./pdf-viewer"), {
  ssr: false,
  loading: () => (
    <div className="document-loading">
      <LoaderCircle className="spin" size={28} />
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
    <div className={clsx("brand", compact && "compact")}>
      <span className="brand-mark">
        <Moon size={23} strokeWidth={1.5} />
        <Sparkles size={10} className="brand-star" />
      </span>
      {!compact && (
        <span>
          lumen<span className="brand-dot">.</span>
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
        className="visually-hidden"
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
        <div className="toast" role="status">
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
        />
      )}
    </>
  );
}

type SelectionModal = {
  id: string;
  kind: "text" | "figure";
  title: string;
  page: number;
  selection: string;
  image?: string;
  answer: string;
  question: string;
  error?: string;
  intent: "explain" | "chat" | "translate";
  history: { role: "user" | "assistant"; text: string }[];
};
type Busy = { target: "chat" | "translation" | "modal"; page: number };
type SavedSession = {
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
  const [data, setData] = useState<PaperData | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [zoom, setZoom] = useState(1);
  const [sidebar, setSidebar] = useState(true);
  const [leftTab, setLeftTab] = useState<"outline" | "figures">("outline");
  const [tab, setTab] = useState<"chat" | "notes">("chat");
  const [rightOpen, setRightOpen] = useState(true);
  const [status, setStatus] = useState<CodexStatus | null>(null);
  const [settings, setSettings] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [model, setModel] = useState("");
  const [models, setModels] = useState<CodexModel[]>([]);
  const [preferences, setPreferences] =
    useState<ReaderPreferences>(DEFAULT_PREFERENCES);
  const [dark, setDark] = useState(false);
  const [busy, setBusy] = useState<Busy | null>(null);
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
  const refreshStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/codex/status", { cache: "no-store" });
      if (!response.ok) throw new Error();
      setStatus(await response.json());
    } catch {
      setStatus({
        installed: false,
        authenticated: false,
        message: "서버 연결을 확인해 주세요.",
      });
    }
  }, []);
  useEffect(() => {
    const operationCounter = operation;
    alive.current = true;
    if (window.matchMedia("(max-width: 760px)").matches) setRightOpen(false);
    void refreshStatus();
    setModel(localStorage.getItem("lumen-model") || "");
    try {
      setPreferences(
        readPreferences(
          JSON.parse(localStorage.getItem("lumen-preferences") || "null"),
        ),
      );
    } catch {}
    void fetch("/api/codex/models", { cache: "no-store" })
      .then((response) => response.json())
      .then((result) => {
        if (alive.current && Array.isArray(result.models))
          setModels(result.models);
      })
      .catch(() => {});
    const isDark = localStorage.getItem("lumen-theme") === "dark";
    setDark(isDark);
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    try {
      const saved = JSON.parse(
        localStorage.getItem(`lumen-session:${source.id}`) || "null",
      ) as SavedSession | null;
      if (saved) {
        setMessages(
          Array.isArray(saved.messages)
            ? saved.messages.filter((message) => message.text)
            : [],
        );
        setNotes(Array.isArray(saved.notes) ? saved.notes : []);
        setTranslations(saved.translations || {});
        setTranslationVersions(saved.translationVersions || {});
        setBookmarked(!!saved.bookmarked);
        savedPage.current = Number(saved.page) || 1;
      }
    } catch {
      /* Ignore a corrupt browser session. */
    }
    setSessionReady(true);
    return () => {
      alive.current = false;
      operationCounter.current++;
      controller.current?.abort();
    };
  }, [refreshStatus, source.id]);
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
        if (isValidModel(preferences.translationModel))
          localStorage.setItem(
            "lumen-preferences",
            JSON.stringify(preferences),
          );
        if (isValidModel(model)) localStorage.setItem("lumen-model", model);
      } catch {
        /* Reading remains available when storage is full or restricted. */
      }
    }
  }, [preferences, model, dark, sessionReady]);
  useEffect(() => {
    if (!sessionReady) return;
    const persist = () => {
      try {
        localStorage.setItem(
          `lumen-session:${source.id}`,
          JSON.stringify({
            messages: messages.filter((message) => message.text),
            notes,
            translations,
            translationVersions,
            bookmarked,
            page,
          }),
        );
      } catch {
        toast("브라우저 저장 공간이 부족하여 최근 기록을 저장하지 못했습니다.");
      }
    };
    persistSession.current = persist;
    const timer = setTimeout(persist, 500);
    return () => {
      clearTimeout(timer);
    };
  }, [
    messages,
    notes,
    translations,
    translationVersions,
    bookmarked,
    page,
    sessionReady,
    source.id,
    toast,
  ]);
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
        behavior: busy?.target === "chat" ? "auto" : "smooth",
        block: "end",
      });
  }, [messages, busy]);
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
    if (savedPage.current > 1)
      requestAnimationFrame(() =>
        viewer.current?.goTo(Math.min(savedPage.current, paper.pages.length)),
      );
  }, []);
  const goTo = (number: number) => {
    if (number >= 1 && number <= pageCount) {
      setPage(number);
      viewer.current?.goTo(number);
    }
  };
  const ensureReady = (translation = false) => {
    if (
      !isValidModel(getAISettings(model, preferences, translation).model || "")
    ) {
      toast("올바른 모델 이름을 입력해 주세요.");
      return false;
    }
    if (!data) {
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
  const payload = (
    number: number,
    overrides: Partial<AIRequest>,
    translation = overrides.mode === "translate",
  ): AIRequest => ({
    mode: "chat",
    title,
    page: number,
    pageText: data?.pages[number - 1]?.text || "",
    context: data
      ? buildContext(
          data,
          number,
          `${overrides.question || ""} ${overrides.selection || ""}`,
        )
      : "",
    ...getAISettings(model, preferences, translation),
    ...overrides,
  });
  const run = async (
    request: AIRequest,
    target: Busy["target"],
    onAnswer: (answer: string) => void,
  ) => {
    lock.current = true;
    const current = new AbortController();
    controller.current = current;
    setBusy({ target, page: request.page });
    try {
      return await askCodex(request, current.signal, (answer) => {
        if (
          alive.current &&
          controller.current === current &&
          !current.signal.aborted
        )
          onAnswer(answer);
      });
    } finally {
      if (controller.current === current) {
        controller.current = null;
        lock.current = false;
        setBusy(null);
      }
    }
  };
  const cancel = () => {
    if (busy?.target === "translation")
      setTranslationError("번역을 중단했습니다.");
    operation.current++;
    const current = controller.current;
    controller.current = null;
    current?.abort();
    lock.current = false;
    setBusy(null);
  };
  const sendChat = async (text = question) => {
    const value = text.trim();
    if (!value || !ensureReady()) return;
    const id = crypto.randomUUID();
    const history = messages
      .filter((message) => !message.error && message.text)
      .slice(-10)
      .map(({ role, text }) => ({ role, text: text.slice(0, 16000) }));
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
            message.id === id ? { ...message, text: answer } : message,
          ),
        ),
      );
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
  ) => {
    if (busy?.target === "modal") cancel();
    const value: SelectionModal = {
      id: crypto.randomUUID(),
      kind: "text",
      title: "선택한 문장",
      page: number,
      selection,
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
    if (!ensureReady(mode === "translate")) return;
    const previousAnswer = value.answer;
    const history = value.history.slice(-10);
    setModal((previous) =>
      previous?.id === value.id
        ? { ...previous, answer: "", error: "", question: "" }
        : previous,
    );
    try {
      // Selected text translation must translate just the selection, not the whole page.
      const request = payload(
        value.page,
        {
          mode: mode === "translate" ? "chat" : mode,
          selection: value.selection,
          image: value.image,
          history,
          question:
            mode === "translate"
              ? "선택한 문장만 자연스러운 학술 한국어로 번역해 줘. 번역문만 출력해 줘."
              : questionText ||
                (value.kind === "figure"
                  ? `${value.title}을 설명해 줘.`
                  : "이 문장을 쉽게 설명해 줘."),
        },
        mode === "translate",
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
                ...history,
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
  ) => {
    if (!ensureReady()) return;
    const value: SelectionModal = {
      id: crypto.randomUUID(),
      kind: "figure",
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
            .filter((item) =>
              item.text.toLowerCase().includes(search.toLowerCase()),
            )
            .map((item) => {
              const index = item.text
                .toLowerCase()
                .indexOf(search.toLowerCase());
              return {
                page: item.number,
                text: item.text.slice(
                  Math.max(0, index - 45),
                  index + search.length + 120,
                ),
              };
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
      void openVisual(figure.page, figure.label, figure.caption, figure.rect),
  );
  const viewerFigureQuestion = useStableCallback(
    (figure: Figure) =>
      void openVisual(
        figure.page,
        figure.label,
        figure.caption,
        figure.rect,
        false,
      ),
  );

  return (
    <main
      className={clsx(
        "reader-app",
        !sidebar && "sidebar-hidden",
        !rightOpen && "right-hidden",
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
      <aside className="sidebar">
        <div className="sidebar-brand-row">
          <Brand />
          <button
            className="sidebar-collapse"
            onClick={() => setSidebar(false)}
            aria-label="목차 접기"
          >
            <PanelLeftClose size={17} />
          </button>
        </div>
        <button className="back-library" onClick={onLibrary}>
          <ArrowLeft size={14} />내 라이브러리
        </button>
        <div className="sidebar-paper">
          <h1>{title}</h1>
          <p>{source.id === demo.id ? "Vaswani et al. · 2017" : source.name}</p>
          <span className="paper-page-count">{pageCount || "—"}페이지</span>
        </div>
        <div className="left-tabs">
          <button
            className={clsx(leftTab === "outline" && "active")}
            onClick={() => setLeftTab("outline")}
          >
            <List size={15} />
            목차
          </button>
          <button
            className={clsx(leftTab === "figures" && "active")}
            onClick={() => setLeftTab("figures")}
          >
            <ImageIcon size={15} />
            그림·표{figures.length > 0 && <small>{figures.length}</small>}
          </button>
        </div>
        <div className="sidebar-content">
          {leftTab === "outline" ? (
            <>
              {!data ? (
                <div className="sidebar-loading">
                  <LoaderCircle className="spin" size={15} />
                  목차를 분석하고 있어요
                </div>
              ) : data.outline.length ? (
                <nav className="outline" aria-label="논문 목차">
                  {data.outline.map((item, i) => {
                    const isActive =
                      page >= item.page &&
                      (!data.outline[i + 1] || page < data.outline[i + 1].page);
                    return (
                      <button
                        className={clsx(
                          "outline-item",
                          isActive && "active",
                          item.level > 0 && "subsection",
                        )}
                        key={`${item.title}-${i}`}
                        style={{
                          paddingLeft: 14 + Math.min(item.level, 2) * 13,
                        }}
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
                <div className="outline">
                  {data.pages.map((item) => (
                    <button
                      className={clsx(
                        "outline-item",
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
          ) : (
            <>
              {!figures.length ? (
                <div className="sidebar-empty">
                  <Scan size={23} />
                  <p>
                    {data
                      ? "인식된 캡션이 없습니다."
                      : "그림과 표를 찾고 있어요."}
                  </p>
                  <button
                    className="secondary-button"
                    onClick={() => setRegionMode(true)}
                  >
                    영역 선택
                  </button>
                </div>
              ) : (
                figures.map((figure) => (
                  <div className="figure-index-card" key={figure.id}>
                    <button
                      className="figure-index-link"
                      onClick={() => goTo(figure.page)}
                    >
                      <span className={clsx("figure-index-icon", figure.kind)}>
                        {figure.kind === "table" ? (
                          <Table2 size={20} />
                        ) : (
                          <ImageIcon size={20} />
                        )}
                      </span>
                      <strong>{figure.label}</strong>
                      <span className="figure-page">p. {figure.page}</span>
                    </button>
                    <p>
                      {figure.caption
                        .replace(/^(Figure|Fig\.?|Table)\s*\w+\s*[:.]\s*/i, "")
                        .slice(0, 160)}
                    </p>
                    <button
                      className="figure-explain"
                      onClick={() =>
                        void openVisual(
                          figure.page,
                          figure.label,
                          figure.caption,
                          figure.rect,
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
        <div className="sidebar-bottom">
          <div className="reading-progress">
            <div>
              <span>읽기 진행</span>
              <strong>
                {pageCount ? Math.round((page / pageCount) * 100) : 0}%
              </strong>
            </div>
            <div className="progress-track">
              <div
                style={{
                  width: `${pageCount ? (page / pageCount) * 100 : 0}%`,
                }}
              />
            </div>
          </div>
          <button
            className="upload-button"
            onClick={onUpload}
            disabled={uploading}
          >
            {uploading ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <Plus size={16} />
            )}
            PDF 열기<kbd>⌘ O</kbd>
          </button>
        </div>
      </aside>

      <div className="main-workspace">
        <header className="topbar">
          <div className="breadcrumb">
            {!sidebar && (
              <>
                <Brand compact />
                <button
                  className="icon-button"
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
            <span className="breadcrumb-title" title={title}>
              {title}
            </span>
          </div>
          <div className="topbar-actions">
            <button
              className={clsx(
                "codex-status",
                status?.authenticated ? "connected" : "disconnected",
              )}
              onClick={() => setSettings(true)}
            >
              <span className="status-dot" />
              {status === null
                ? "Connecting…"
                : status.authenticated
                  ? "Codex connected"
                  : "Connect Codex"}
              <ChevronDown size={12} />
            </button>
            <span className="topbar-divider" />
            <button
              className="icon-button theme-toggle"
              onClick={changeTheme}
              aria-label={dark ? "라이트 모드" : "다크 모드"}
            >
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button
              className="icon-button"
              onClick={() => setSettings(true)}
              aria-label="설정"
            >
              <Settings2 size={17} />
            </button>
          </div>
        </header>
        <div className="reader-columns">
          <section className="document-column" aria-label="PDF 리더">
            <div className="reader-toolbar">
              <div className="toolbar-left">
                <button
                  className={clsx("icon-button", searchOpen && "selected")}
                  onClick={() => setSearchOpen(!searchOpen)}
                  aria-label="논문 검색"
                >
                  <Search size={17} />
                </button>
                <span className="toolbar-separator" />
                <button
                  className="icon-button"
                  onClick={() => goTo(page - 1)}
                  disabled={page <= 1}
                  aria-label="이전 페이지"
                >
                  <ChevronLeft size={17} />
                </button>
                <form
                  className="page-control"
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
                  className="icon-button"
                  onClick={() => goTo(page + 1)}
                  disabled={page >= pageCount}
                  aria-label="다음 페이지"
                >
                  <ChevronRight size={17} />
                </button>
              </div>
              <div className="toolbar-center">
                <button
                  className="icon-button"
                  onClick={() =>
                    setZoom((value) => Math.max(MIN_PDF_ZOOM, value - 0.1))
                  }
                  disabled={zoom <= MIN_PDF_ZOOM}
                  aria-label="축소"
                >
                  <ZoomOut size={16} />
                </button>
                <button
                  className="zoom-value"
                  onClick={() => setZoom(1)}
                  title="페이지 너비에 맞춤"
                >
                  {Math.round(zoom * 100)}%<ChevronDown size={11} />
                </button>
                <button
                  className="icon-button"
                  onClick={() =>
                    setZoom((value) => Math.min(MAX_PDF_ZOOM, value + 0.1))
                  }
                  disabled={zoom >= MAX_PDF_ZOOM}
                  aria-label="확대"
                >
                  <ZoomIn size={16} />
                </button>
                <button
                  className="icon-button fit-button"
                  onClick={() => setZoom(1)}
                  aria-label="너비에 맞춤"
                >
                  <Maximize2 size={15} />
                </button>
              </div>
              <div className="toolbar-right">
                <button
                  className={clsx("icon-button", translationOpen && "selected")}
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
                  className={clsx("icon-button", regionMode && "selected")}
                  onClick={() => setRegionMode(!regionMode)}
                  aria-label="그림 영역 선택"
                  title="그림·표 영역 선택"
                >
                  <Scan size={17} />
                </button>
                <button
                  className={clsx("icon-button", bookmarked && "selected")}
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
                <span className="toolbar-separator" />
                <button
                  className={clsx("icon-button", rightOpen && "selected")}
                  onClick={() => setRightOpen(!rightOpen)}
                  aria-label="AI 패널 토글"
                >
                  <MessageCircle size={17} />
                </button>
              </div>
            </div>
            {searchOpen && (
              <div className="document-search">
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
                    className="icon-button"
                    onClick={() => setSearchOpen(false)}
                    aria-label="검색 닫기"
                  >
                    <X size={16} />
                  </button>
                </div>
                {search.trim().length > 1 && (
                  <section className="search-results">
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
                          <span>{result.text}</span>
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
              ref={viewer}
              source={source}
              data={data}
              zoom={zoom}
              onZoomChange={setZoom}
              activePage={page}
              regionMode={regionMode}
              translationOpen={translationOpen}
              translations={translations}
              translationVersions={translationVersions}
              translationPage={translationPage}
              translationDraft={translationDraft}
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
              onError={toast}
            />
            <footer className="reader-footer">
              <button onClick={() => setShortcuts(true)}>
                <Command size={12} />
                단축키
              </button>
              <span className="page-footer-number">
                {page} of {pageCount || "—"}
              </span>
            </footer>
          </section>

          {rightOpen && (
            <aside className="assistant-panel" aria-label="AI 도우미">
              <div className="right-tabs">
                <button
                  className={clsx(tab === "chat" && "active")}
                  onClick={() => setTab("chat")}
                >
                  <MessageCircle size={15} />
                  채팅
                </button>
                <button
                  className={clsx(tab === "notes" && "active")}
                  onClick={() => setTab("notes")}
                >
                  <StickyNote size={15} />
                  노트{notes.length > 0 && <span>{notes.length}</span>}
                </button>
                <button
                  className="icon-button assistant-close"
                  onClick={() => setRightOpen(false)}
                  aria-label="AI 패널 닫기"
                >
                  <X size={16} />
                </button>
              </div>
              {tab === "chat" && (
                <>
                  <div className="chat-scroll">
                    {messages.length === 0 ? (
                      <div className="chat-welcome">
                        <h2>논문에 질문하세요</h2>
                        <div className="suggestion-list">
                          <button
                            onClick={() =>
                              void sendChat(
                                "이 논문의 핵심 기여를 3가지로 요약해 줘.",
                              )
                            }
                            disabled={!data || !!busy}
                          >
                            <span className="suggestion-icon">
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
                            disabled={!data || !!busy}
                          >
                            <span className="suggestion-icon">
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
                            disabled={!data || !!busy}
                          >
                            <span className="suggestion-icon">
                              <Scan size={16} />
                            </span>
                            <strong>실험 결과와 한계</strong>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="messages">
                        {messages.map((message) => (
                          <article
                            key={message.id}
                            aria-busy={
                              busy?.target === "chat" &&
                              message.id === messages.at(-1)?.id
                            }
                            className={clsx(
                              "message",
                              message.role,
                              message.error && "error",
                            )}
                          >
                            <div className="message-meta">
                              {message.role === "assistant" ? (
                                <>
                                  <Sparkles size={14} />
                                  <strong>Lumen</strong>
                                  {busy?.target === "chat" &&
                                    message.id === messages.at(-1)?.id &&
                                    message.text && (
                                      <LoaderCircle
                                        size={12}
                                        className="spin"
                                        aria-label="답변 생성 중"
                                      />
                                    )}
                                </>
                              ) : (
                                <>
                                  <span className="user-dot">Y</span>
                                  <strong>나</strong>
                                </>
                              )}
                              <button onClick={() => goTo(message.page)}>
                                p. {message.page}
                              </button>
                            </div>
                            {message.text ? (
                              <Markdown>{message.text}</Markdown>
                            ) : (
                              <div className="thinking">
                                <span />
                                <span />
                                <span />
                                <small>논문에서 답을 찾고 있어요</small>
                              </div>
                            )}
                            {message.errorMessage && (
                              <div className="inline-error" role="alert">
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
                                <div className="message-actions">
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
                  <div className="chat-bottom">
                    <form
                      className="chat-composer"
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
                      <div className="composer-controls">
                        <ModelControls
                          compact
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
                            className="send-button stop"
                            onClick={cancel}
                            aria-label="답변 중단"
                          >
                            <Square size={13} fill="currentColor" />
                          </button>
                        ) : (
                          <button
                            className="send-button"
                            type="submit"
                            disabled={!question.trim() || !!busy || !data}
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
                  <div className="notes-toolbar">
                    <span>{notes.length}개의 읽기 노트</span>
                    <button onClick={downloadNotes} disabled={!notes.length}>
                      <ArrowDownToLine size={14} />
                      내보내기
                    </button>
                  </div>
                  <div className="notes-scroll">
                    <form
                      className="note-composer"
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
                          className="small-primary"
                          disabled={!noteDraft.trim()}
                        >
                          <Plus size={13} />
                          노트 추가
                        </button>
                      </div>
                    </form>
                    {notes.length ? (
                      notes.map((note) => (
                        <article className="note-card" key={note.id}>
                          <div className="note-meta">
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
                              className="note-delete"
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
                      <div className="notes-empty">
                        <h3>아직 노트가 없습니다</h3>
                      </div>
                    )}
                  </div>
                </>
              )}
            </aside>
          )}
        </div>
      </div>

      {selectedPassage && (
        <SelectionActions
          selection={selectedPassage}
          onDismiss={dismissSelection}
          onChoose={(intent) =>
            openSelection(selectedPassage.text, selectedPassage.page, intent)
          }
        />
      )}
      {modal && (
        <Modal
          title={modal.title}
          description={`${modal.page}페이지 · ${title}`}
          icon={
            modal.kind === "figure" ? (
              <Scan size={22} />
            ) : (
              <Sparkles size={22} />
            )
          }
          onClose={closeModal}
          className="explanation-modal"
          nonBlocking
        >
          <div className="explanation-body">
            <div className="selected-passage">
              <blockquote>{modal.selection}</blockquote>
            </div>
            {modal.image && (
              <div
                className={clsx(
                  "visual-preview",
                  modal.title === "선택한 영역" && "cropped",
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
              <div className="explanation-tabs">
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
                ).map((item) => (
                  <button
                    key={item.id}
                    className={clsx(modal.intent === item.id && "active")}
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
              <div className="modal-thinking">
                <LoaderCircle size={17} className="spin" />
                <span>
                  {modal.kind === "figure"
                    ? "그림과 본문을 함께 살펴보고 있어요"
                    : "논문의 맥락에서 읽고 있어요"}
                </span>
                <button onClick={cancel}>중단</button>
              </div>
            )}
            {modal.answer ? (
              <div className="explanation-answer">
                <Markdown>{modal.answer}</Markdown>
              </div>
            ) : (
              !busy &&
              !modal.error &&
              modal.intent !== "chat" && (
                <div className="selection-empty">
                  <button
                    className="primary-button"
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
              <div className="inline-error" role="alert">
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
          <div className="explanation-footer">
            {modal.answer && busy?.target !== "modal" && (
              <div className="explanation-tools">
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
              className="modal-composer"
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
                className="send-button"
                disabled={!modal.question.trim() || !!busy}
                aria-label="선택한 내용 질문 보내기"
              >
                <ArrowUp size={17} />
              </button>
            </form>
          </div>
        </Modal>
      )}
      {settings && (
        <Modal
          title="리더 설정"
          onClose={() => setSettings(false)}
          icon={<Terminal size={22} />}
          className="settings-modal"
        >
          <div className="settings-body">
            <div
              className={clsx(
                "connection-card",
                status?.authenticated && "connected",
              )}
              title={status?.version}
            >
              <span className="status-dot" />
              <div>
                <strong>
                  {status?.authenticated ? "Codex 연결됨" : "Codex 연결 필요"}
                </strong>
                {!status?.authenticated && (
                  <p role="status">{status?.message || "연결 상태 확인 중…"}</p>
                )}
              </div>
              <button
                onClick={() => void refreshStatus()}
                className="secondary-button"
              >
                다시 확인
              </button>
            </div>
            {!status?.authenticated && (
              <div className="setup-steps">
                <p>서버가 실행되는 컴퓨터의 터미널에서 실행하세요.</p>
                <code>npm install -g @openai/codex</code>
                <code>codex login</code>
                <span>설치 후 개발 서버를 다시 시작하면 연결됩니다.</span>
              </div>
            )}
            <section className="settings-section">
              <h3>Codex 실행 설정</h3>
              <ModelControls
                model={model}
                reasoning={preferences.reasoning}
                models={models}
                onModel={setModel}
                onReasoning={(reasoning) =>
                  setPreferences((previous) => ({ ...previous, reasoning }))
                }
              />
              <TranslationModelControl
                model={preferences.translationModel}
                models={models}
                onModel={(translationModel) =>
                  setPreferences((previous) => ({
                    ...previous,
                    translationModel,
                  }))
                }
              />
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
            <details className="settings-details">
              <summary>데이터 및 Codex 연결 안내</summary>
              <p>
                PDF와 읽기 기록은 이 브라우저에 저장됩니다. 질문할 때 논문 본문,
                대화 맥락, 필요한 페이지 이미지를 Codex에 전달합니다. Codex의 AI
                추론은 연결된 모델 제공자에서 실행됩니다.
              </p>
              <p>
                모델·reasoning 설정은 채팅창과 동기화되며 다음 요청부터
                적용됩니다. 모델 목록은 로컬 Codex 캐시 기준이며 접근 권한은
                계정에 따라 다릅니다. 병렬 에이전트를 사용하는 Ultra는 제공하지
                않습니다.
              </p>
              <p>
                번역 모델은 페이지와 선택 문장 번역에만 적용됩니다. 별도 모델을
                선택하면 로컬 Codex에 설정된 기본 reasoning을 사용합니다. 저장된
                번역은 유지되며 다시 번역할 때 새 모델이 적용됩니다.
              </p>
              <p>PDF 원문 크기는 뷰어의 확대·축소로 조절합니다.</p>
            </details>
          </div>
          <div className="settings-footer">
            <button
              className="primary-button settings-save"
              onClick={() => {
                if (!isValidModel(model)) {
                  toast("올바른 모델 이름을 입력해 주세요.");
                  return;
                }
                if (!isValidModel(preferences.translationModel)) {
                  toast("올바른 번역 모델 이름을 입력해 주세요.");
                  return;
                }
                localStorage.setItem("lumen-model", model);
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
      {shortcuts && (
        <Modal
          title="단축키"
          onClose={() => setShortcuts(false)}
          icon={<Command size={22} />}
          className="shortcuts-modal"
        >
          <div className="shortcut-list">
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
        <div className="drop-overlay">
          <div>
            <Upload size={40} strokeWidth={1.4} />
            <h2>PDF를 여기에 놓으세요</h2>
          </div>
        </div>
      )}
    </main>
  );
}
