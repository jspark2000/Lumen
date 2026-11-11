"use client";
import type { AnswerStream } from "@/lib/answer-stream";
import {
  documentLoadingClassName,
  primaryButtonClassName,
} from "./reader-styles";
import { cn } from "@/lib/utils";
import { usePdfSearch } from "./use-pdf-search";

import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import {
  Languages,
  LoaderCircle,
  Scan,
  Sparkles,
  FileWarning,
  MessageCircle,
} from "lucide-react";
import { analysisKey, readAnalysis, saveAnalysis } from "@/lib/reader-storage";
import { extractPaper } from "@/lib/pdf-data";
import { createWorkerPdfAnalysis } from "@/lib/pdf-analysis-client";
import { createNativePdfCapture } from "@/lib/native-pdf-capture";
import { TRANSLATION_POLICY_VERSION, buildTranslationPageText } from "@/lib/translation-source";
import {
  browserPerformancePolicy,
  canvasPixelRatio,
  pageAtScroll,
  PDF_PRELOAD_RADIUS,
  residentPdfPages,
} from "@/lib/performance";
import type {
  Figure,
  Equation,
  PageData,
  PaperData,
  PaperSource,
  Rect,
} from "@/lib/types";
import TranslationPage from "./translation-page";
import { PdfVisualContext } from "./translation-visual";
import { useTranslationWidth } from "./use-translation-width";
import { usePdfNavigation } from "./use-pdf-navigation";
import { Button } from "./ui/button";
import type { SelectedPassage } from "./selection-actions";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();
const PDF_OPTIONS = {
  cMapUrl: "/pdfjs/cmaps/",
  standardFontDataUrl: "/pdfjs/standard_fonts/",
  wasmUrl: "/pdfjs/wasm/",
};

export type ViewerHandle = {
  goTo: (page: number, rect?: Rect) => void;
  capture: (page: number, rect?: Rect) => Promise<string>;
};
type Props = {
  source: PaperSource;
  data: PaperData | null;
  zoom: number;
  hardwareAcceleration: boolean;
  activePage: number;
  searchQuery: string;
  regionMode: boolean;
  translatingPage?: number;
  translationOpen: boolean;
  translations: Record<number, string>;
  translationVersions: Record<number, number>;
  translationPage: number;
  translationDraft: string;
  answerStream: AnswerStream;
  translationError: string;
  aiBusy: boolean;
  onCancel: () => void;
  onCopy: (text: string) => void;
  onCloseTranslation: () => void;
  onLoad: (data: PaperData) => void;
  onPageCount: (count: number) => void;
  onPageChange: (page: number) => void;
  onZoomChange: (zoom: number) => void;
  onSelection: (selection: SelectedPassage) => void;
  onRegion: (page: number, rect: Rect) => void;
  onTranslate: (page: number, force?: boolean) => void;
  onFigure: (figure: Figure) => void;
  onFigureQuestion: (figure: Figure) => void;
  onEquation: (equation: Equation) => void;
  onError: (message: string) => void;
};

const PdfPage = memo(function PdfPage({
  number,
  width,
  data,
  regionMode,
  translating,
  visible,
  translationReady,
  pixelRatio,
  onSelection,
  onRegion,
  onTranslate,
  onFigure,
  onFigureQuestion,
  onEquation,
}: {
  number: number;
  width: number;
  data?: PageData;
  regionMode: boolean;
  translating: boolean;
  visible: boolean;
  translationReady: boolean;
  pixelRatio: number;
  onSelection: Props["onSelection"];
  onRegion: Props["onRegion"];
  onTranslate: Props["onTranslate"];
  onFigure: Props["onFigure"];
  onFigureQuestion: Props["onFigureQuestion"];
  onEquation: Props["onEquation"];
}) {
  const canvasWrap = useRef<HTMLDivElement>(null);
  const renderedCanvas = useRef<HTMLCanvasElement | null>(null);
  const rememberCanvas = useCallback((canvas: HTMLCanvasElement | null) => {
    if (canvas) renderedCanvas.current = canvas;
  }, []);
  const releaseCanvas = useCallback(() => {
    const canvas = renderedCanvas.current;
    renderedCanvas.current = null;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }, []);
  const loadedPage = useRef<PDFPageProxy | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const rectRef = useRef<Rect | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [hovered, setHovered] = useState<Figure | Equation | null>(null);
  useEffect(() => {
    if (!visible) {
      // React-PDF's ref can be detached before its passive cleanup runs.
      // Keep the last canvas so its buffer is freed explicitly on eviction.
      releaseCanvas();
      loadedPage.current?.cleanup();
      loadedPage.current = null;
      setHovered(null);
    }
  }, [visible, releaseCanvas]);
  useEffect(() => releaseCanvas, [releaseCanvas]);
  const normalized = (event: React.PointerEvent) => {
    const bounds = canvasWrap.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
      y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
    };
  };
  const pointerDown = (event: React.PointerEvent) => {
    setHovered(null);
    if (!regionMode || event.ctrlKey || event.metaKey || event.button !== 0)
      return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    start.current = normalized(event);
    canvasWrap.current?.setPointerCapture(event.pointerId);
    rectRef.current = null;
    setRect(null);
  };
  const pointerMove = (event: React.PointerEvent) => {
    if ((event.target as Element).closest("[data-visual-action]")) return;
    if (
      !start.current &&
      (regionMode ||
        event.buttons ||
        event.pointerType === "touch" ||
        (!data?.figures.length && !data?.equations?.length))
    )
      return;
    const point = normalized(event);
    if (!start.current) {
      if (regionMode || event.buttons || event.pointerType === "touch") return;
      const figure = [...(data?.figures || []), ...(data?.equations || [])].find(
        ({ rect: r }) =>
          r &&
          point.x >= r.x &&
          point.x <= r.x + r.width &&
          point.y >= r.y &&
          point.y <= r.y + r.height,
      );
      if (hovered?.id !== figure?.id) setHovered(figure || null);
      return;
    }
    const value = {
      x: Math.min(point.x, start.current.x),
      y: Math.min(point.y, start.current.y),
      width: Math.abs(point.x - start.current.x),
      height: Math.abs(point.y - start.current.y),
    };
    rectRef.current = value;
    setRect(value);
  };
  const pointerUp = (event: React.PointerEvent) => {
    if (start.current) {
      start.current = null;
      canvasWrap.current?.releasePointerCapture(event.pointerId);
      const area = rectRef.current;
      if (area && area.width > 0.025 && area.height > 0.015)
        onRegion(number, area);
      rectRef.current = null;
      setRect(null);
      return;
    }
    setTimeout(() => {
      const selection = window.getSelection();
      const text = selection?.toString().trim();
      if (
        text &&
        text.length >= 3 &&
        canvasWrap.current?.contains(selection!.anchorNode) &&
        canvasWrap.current.contains(selection!.focusNode)
      ) {
        const bounds = selection!.getRangeAt(0).getBoundingClientRect();
        onSelection({
          text: text.slice(0, 16000),
          page: number,
          bounds: {
            left: bounds.left,
            top: bounds.top,
            bottom: bounds.bottom,
            width: bounds.width,
          },
        });
      }
    }, 0);
  };
  return (
    <section
      className="pdf-card shrink-0 shadow-reader rounded-[3px] bg-white overflow-hidden scroll-mt-6 relative"
      data-page={number}
      data-resident={visible}
      style={{ width }}
    >
      <div
        className={cn(
          "page-toolbar border-0 h-10 flex justify-between items-center py-0 px-[17px] bg-white border-b-1 border-solid border-b-[#eeeeee] text-[#6b6e74] gap-2.5",
          "tablet:py-0 tablet:px-2.5",
        )}
      >
        <span
          className={cn(
            "page-label text-[10px] tracking-[1.1px] whitespace-nowrap",
            "[&_strong]:text-[#50535a] [&_strong]:ml-1 [&_strong]:font-medium",
          )}
        >
          PAGE <strong>{String(number).padStart(2, "0")}</strong>
        </span>
        <div
          className={cn(
            "page-actions flex items-center gap-2 flex-wrap justify-end",
            "tablet:gap-[3px]",
            "[&_button]:text-menu",
            "mobile:[&_button]:text-[11px]",
          )}
        >
          {data?.figures.map((figure) => (
            <button
              className={cn(
                "figure-chip flex items-center gap-1 text-[10px] text-[#50535a] bg-[#f3f3f3] py-1 px-1.5 rounded-[4px] whitespace-nowrap",
                "[&_span]:text-[10px]",
                "[&:hover]:bg-[#e3e3e3]",
                "tablet:text-[10px] tablet:p-[3px]",
                "tablet:[&_span]:hidden",
              )}
              key={figure.id}
              onClick={() => onFigure(figure)}
              title={figure.caption}
            >
              <Sparkles size={12} />
              {figure.label}
              <span>설명</span>
            </button>
          ))}
          <button
            className={cn(
              "page-translate flex items-center gap-[5px] text-[#5f6268] text-[11px] py-[5px] px-[7px] rounded-[4px] whitespace-nowrap",
              "[&:hover:not(:disabled)]:text-primary [&:hover:not(:disabled)]:bg-accent",
            )}
            onClick={() => onTranslate(number)}
            disabled={!data || !translationReady || translating}
            aria-label={`${number}페이지 번역`}
          >
            <Languages size={14} />
            {translating ? (
              <>
                <LoaderCircle size={13} className="spin animate-reader-spin" />
                번역 중
              </>
            ) : (
              "한글로 번역"
            )}
          </button>
        </div>
      </div>
      <div
        className={cn(
          "pdf-canvas-wrap relative overflow-hidden bg-white",
          regionMode
            ? cn(
                "region-mode cursor-crosshair touch-none",
                "[&_.textLayer]:pointer-events-none [&_.textLayer]:select-none",
                "[&_.annotationLayer]:pointer-events-none [&_.annotationLayer]:select-none",
              )
            : "",
        )}
        ref={canvasWrap}
        style={{ height: width * (data ? data.height / data.width : 1.294) }}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerLeave={() => setHovered(null)}
        onPointerCancel={() => {
          start.current = null;
          setRect(null);
        }}
      >
        {visible ? (
          <Page
            pageNumber={number}
            canvasRef={rememberCanvas}
            width={width}
            devicePixelRatio={pixelRatio}
            onLoadSuccess={(page) => {
              loadedPage.current = page;
            }}
            renderAnnotationLayer
            renderTextLayer
            loading={
              <div
                className="page-placeholder grid place-items-center bg-white text-[#85888e] text-[11px] tracking-[1.5px]"
                style={{
                  height: width * (data ? data.height / data.width : 1.294),
                }}
              >
                <LoaderCircle className="spin animate-reader-spin" size={24} />
              </div>
            }
            error={
              <div className="page-placeholder grid place-items-center bg-white text-[#85888e] text-[11px] tracking-[1.5px]">
                이 페이지를 표시할 수 없습니다.
              </div>
            }
          />
        ) : (
          <div
            className="page-placeholder grid place-items-center bg-white text-[#85888e] text-[11px] tracking-[1.5px]"
            style={{
              height: width * (data ? data.height / data.width : 1.294),
            }}
          >
            <span>PAGE {number}</span>
          </div>
        )}
        {rect && (
          <div
            className="area-selection absolute z-8 pointer-events-none bg-[#8a8a8a22] border-[1.5px] border-solid border-[#828282] shadow-[0_0_0_9999px_#2a2a2a20]"
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.width * 100}%`,
              height: `${rect.height * 100}%`,
            }}
          />
        )}
        {hovered?.rect && !regionMode && (
          <div
            className={cn(hovered.kind === "equation" ? "equation-hover" : "figure-hover", "absolute z-6 pointer-events-none border-[1.5px] border-solid border-[color-mix(in_srgb,_var(--purple)_55%,_transparent)] rounded-[5px] bg-[color-mix(in_srgb,_var(--purple)_3%,_transparent)]")}
            data-figure-hover={hovered.kind !== "equation" ? hovered.id : undefined}
            data-equation-hover={hovered.kind === "equation" ? hovered.id : undefined}
            style={{
              left: `${hovered.rect.x * 100}%`,
              top: `${hovered.rect.y * 100}%`,
              width: `${hovered.rect.width * 100}%`,
              height: `${hovered.rect.height * 100}%`,
            }}
          >
            <Button
              data-visual-action
              className={cn(
                "figure-ask-floating absolute top-2 right-2 pointer-events-auto flex items-center gap-1.5 bg-background text-primary border border-solid border-border shadow-[0_4px_16px_#0002] rounded-[7px]",
                "py-[9px] px-3 text-[12px] whitespace-nowrap",
                "[&:hover]:bg-accent",
              )}
              size="sm"
              variant="outline"
              aria-label={`${hovered.label} ${hovered.kind === "equation" ? "설명 보기" : "질문하기"}`}
              onPointerDown={(event) => {
                event.stopPropagation();
                window.getSelection()?.removeAllRanges();
              }}
              onPointerUp={(event) => event.stopPropagation()}
              onClick={() => {
                if (hovered.kind === "equation") onEquation(hovered);
                else onFigureQuestion(hovered);
                setHovered(null);
              }}
            >
              {hovered.kind === "equation" ? <Sparkles size={14} /> : <MessageCircle size={14} />}
              <span>{hovered.kind === "equation" ? "수식 설명" : "질문하기"}</span>
            </Button>
          </div>
        )}
      </div>
      <div
        className={cn(
          "page-footnote border-0 h-8 bg-white flex justify-between items-center py-0 px-5 border-t-1 border-solid border-t-[#f0f0f0] text-[#74777d] text-[10px]",
          "[&_>_span:first-child]:font-serif",
        )}
      >
        <span>{number}</span>
        <span>
          {data?.figures.length
            ? `${data.figures.length}개의 그림·표 인식`
            : "문장을 드래그하면 설명을 요청할 수 있어요"}
        </span>
      </div>
    </section>
  );
});

const PdfViewer = forwardRef<ViewerHandle, Props>(
  function PdfViewer(props, ref) {
    const { source, data, zoom, onLoad, onPageCount, onPageChange, onError } =
      props;
    const scrollRef = useRef<HTMLDivElement>(null);
    usePdfSearch(scrollRef, props.searchQuery);
    const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
    const documentRef = useRef<PDFDocumentProxy | null>(null);
    const generation = useRef(0);
    const analysisAbort = useRef<AbortController | null>(null);
    const nativeCapture = useRef<ReturnType<typeof createNativePdfCapture>>(null);
    const [count, setCount] = useState(0);
    const [policy] = useState(browserPerformancePolicy);
    const [nearPages, setNearPages] = useState(() => new Set<number>());
    const renderPages = useMemo(
      () => residentPdfPages(props.activePage, count, nearPages),
      [props.activePage, count, nearPages],
    );
    const residentPages = useRef(renderPages);
    const activePageRef = useRef(props.activePage);
    const options = useMemo(() => ({
      ...PDF_OPTIONS,
      enableHWA: props.hardwareAcceleration,
    }), [props.hardwareAcceleration]);
    const visualQueue = useRef<Promise<void>>(Promise.resolve());
    const visualContext = useMemo(
      () => ({
        getPage: (number: number) => {
          if (!documentRef.current)
            throw new Error("PDF가 아직 준비되지 않았습니다.");
          return documentRef.current.getPage(number);
        },
        releasePage: (page: PDFPageProxy, number: number) => {
          if (
            !residentPages.current.has(number) &&
            Math.abs(activePageRef.current - number) > PDF_PRELOAD_RADIUS
          )
            page.cleanup();
        },
        pixels: policy.lowPower ? 1_000_000 : 2_000_000,
        runRender: (task: () => Promise<void>) => {
          const next = visualQueue.current.then(task, task);
          visualQueue.current = next.catch(() => {});
          return next;
        },
      }),
      [policy.lowPower],
    );
    const translationSources = useMemo(() => data?.pages.map(buildTranslationPageText) || [], [data]);
    const pageBottoms = useRef<number[]>([]);
    useLayoutEffect(() => {
      residentPages.current = renderPages;
      activePageRef.current = props.activePage;
    }, [renderPages, props.activePage]);
    const [containerWidth, setContainerWidth] = useState(700);
    const [error, setError] = useState("");
    const [password, setPassword] = useState("");
    const [passwordPrompt, setPasswordPrompt] = useState(false);
    const passwordCallback = useRef<((value: string) => void) | null>(null);
    const callbacks = useRef({ onLoad, onPageCount, onPageChange, onError });
    useEffect(() => {
      callbacks.current = { onLoad, onPageCount, onPageChange, onError };
    }, [onLoad, onPageCount, onPageChange, onError]);
    useEffect(() => {
      const root = scrollRef.current;
      if (!root) return;
      setScrollRoot(root);
      const observer = new ResizeObserver(([entry]) =>
        setContainerWidth(entry.contentRect.width),
      );
      observer.observe(root);
      return () => observer.disconnect();
    }, []);
    useEffect(() => {
      if (!scrollRoot || !count) return;
      const observer = new IntersectionObserver(
        (entries) => {
          setNearPages((previous) => {
            const next = new Set(previous);
            for (const entry of entries) {
              const number = Number(
                (entry.target as HTMLElement).dataset.pageRow,
              );
              if (entry.isIntersecting) next.add(number);
              else next.delete(number);
            }
            return next.size === previous.size &&
              [...next].every((number) => previous.has(number))
              ? previous
              : next;
          });
        },
        { root: scrollRoot, rootMargin: `${policy.overscan}px 0px` },
      );
      scrollRoot
        .querySelectorAll("[data-page-row]")
        .forEach((row) => observer.observe(row));
      return () => observer.disconnect();
    }, [scrollRoot, count, policy.overscan]);
    useEffect(() => {
      const counter = generation;
      const pendingAnalysis = analysisAbort;
      const pendingCapture = nativeCapture;
      return () => {
        counter.current++;
        pendingAnalysis.current?.abort();
        pendingCapture.current?.dispose();
      };
    }, []);
    const onDocumentLoad = useCallback(
      async (pdf: PDFDocumentProxy) => {
        documentRef.current = pdf;
        nativeCapture.current?.dispose();
        nativeCapture.current = createNativePdfCapture(pdf);
        const current = ++generation.current;
        analysisAbort.current?.abort();
        const controller = new AbortController();
        analysisAbort.current = controller;
        setCount(pdf.numPages);
        callbacks.current.onPageCount(pdf.numPages);
        const analysisStarted = performance.now();
        try {
          let key: string | undefined;
          try {
            key = await analysisKey(await pdf.getData());
            const cached = await readAnalysis(key);
            if (generation.current !== current) return;
            if (cached && cached.pages.length === pdf.numPages) {
              callbacks.current.onLoad(cached);
              performance.measure("lumen:pdf-cache-hit", { start: analysisStarted, end: performance.now() });
              return;
            }
          } catch { /* Analysis remains available without browser storage. */ }
          if (generation.current !== current) return;
          const pages: PageData[] = Array.from({ length: pdf.numPages }, (_, i) => ({ number: i + 1, text: "", width: 612, height: 792, figures: [] }));
          let published = 0;
          const result = await extractPaper(
            pdf,
            source.name,
            () => generation.current !== current,
            pdfjs.OPS,
            {
              analysis: createWorkerPdfAnalysis(controller.signal),
              concurrency: policy.analysisConcurrency,
              priorityPage: () => activePageRef.current,
              onPage: (page) => {
                if (generation.current !== current) return;
                pages[page.number - 1] = page;
                if (page.number === activePageRef.current || performance.now() - published > 200) {
                  callbacks.current.onLoad({ title: source.name.replace(/\.pdf$/i, ""), pages: [...pages], outline: [], complete: false });
                  published = performance.now();
                }
              },
              cleanupPage: (number) =>
                !residentPages.current.has(number) &&
                Math.abs(activePageRef.current - number) > PDF_PRELOAD_RADIUS,
            },
          );
          if (result && generation.current === current) {
            callbacks.current.onLoad(result);
            performance.measure("lumen:pdf-analysis", { start: analysisStarted, end: performance.now() });
            if (key) void saveAnalysis(key, result).catch(() => {});
          }
        } catch {
          if (generation.current === current)
            callbacks.current.onError(
              "PDF 본문 분석에 실패했습니다. 다른 PDF를 열어 주세요.",
            );
        } finally {
          if (analysisAbort.current === controller) analysisAbort.current = null;
        }
      },
      [source.name, policy.analysisConcurrency],
    );
    useImperativeHandle(
      ref,
      () => ({
        goTo(page, rect) {
          const target = scrollRef.current?.querySelector<HTMLElement>(
            `[data-page="${page}"]`,
          );
          if (target && scrollRef.current)
            scrollRef.current.scrollTo({
              top: rect
                ? target.offsetTop + 40 + rect.y * (target.querySelector<HTMLElement>(".pdf-canvas-wrap")?.clientHeight || 0) - 80
                : target.offsetTop - 24,
              behavior:
                policy.lowPower ||
                Math.abs(target.offsetTop - scrollRef.current.scrollTop) >
                  scrollRef.current.clientHeight * 1.5
                  ? "instant"
                  : "smooth",
            });
        },
        async capture(number, rect) {
          if (!documentRef.current)
            throw new Error("PDF가 아직 준비되지 않았습니다.");
          const page = await documentRef.current.getPage(number);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({
            scale: Math.min(2, 1600 / base.width),
          });
          const fullWidth = Math.ceil(viewport.width);
          const fullHeight = Math.ceil(viewport.height);
          const native = nativeCapture.current;
          if (native) {
            try {
              const image = await native.capture(number, fullWidth, fullHeight, rect);
              if (image) return image;
            } finally {
              if (
                !residentPages.current.has(number) &&
                Math.abs(activePageRef.current - number) > PDF_PRELOAD_RADIUS
              ) page.cleanup();
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = rect
            ? Math.max(1, Math.round(rect.width * fullWidth))
            : fullWidth;
          canvas.height = rect
            ? Math.max(1, Math.round(rect.height * fullHeight))
            : fullHeight;
          try {
            // Translate the viewport straight into a cropped canvas, keeping
            // the AI image resolution without allocating a full-page buffer.
            await page.render({
              canvas,
              viewport,
              transform: rect
                ? [1, 0, 0, 1, -rect.x * fullWidth, -rect.y * fullHeight]
                : undefined,
            }).promise;
            return canvas.toDataURL("image/jpeg", rect ? 0.92 : 0.88);
          } finally {
            // Temporary AI captures must not hold large pixel buffers until GC.
            canvas.width = 0;
            canvas.height = 0;
            if (
              !residentPages.current.has(number) &&
              Math.abs(activePageRef.current - number) > PDF_PRELOAD_RADIUS
            )
              page.cleanup();
          }
        },
      }),
      [policy.lowPower],
    );
    const scrollTick = useRef(false);
    const onScroll = () => {
      if (scrollTick.current) return;
      scrollTick.current = true;
      requestAnimationFrame(() => {
        scrollTick.current = false;
        const root = scrollRef.current;
        if (!root) return;
        if (!pageBottoms.current.length) return;
        const number = pageAtScroll(pageBottoms.current, root.scrollTop + 120);
        if (activePageRef.current !== number) {
          activePageRef.current = number;
          callbacks.current.onPageChange(number);
        }
      });
    };
    const width =
      (props.translationOpen
        ? Math.max(
            containerWidth < 650 ? 300 : 400,
            Math.min((containerWidth - 88) / 2, 840),
          )
        : Math.max(260, Math.min(containerWidth - 64, 840))) * zoom;
    const { ratio: translationRatio, ...translationResize } =
      useTranslationWidth(scrollRef, width, props.translationOpen);
    const restoreZoomAnchor = usePdfNavigation(
      scrollRef,
      pageBottoms,
      zoom,
      props.onZoomChange,
    );
    const anchorPage = useRef(props.activePage);
    useLayoutEffect(() => {
      anchorPage.current = props.activePage;
    }, [props.activePage]);
    useLayoutEffect(() => {
      pageBottoms.current = Array.from(
        scrollRef.current?.querySelectorAll<HTMLElement>("[data-page-row]") ||
          [],
        (row) => row.offsetTop + row.offsetHeight,
      );
    }, [width, props.translationOpen, props.regionMode, data, count]);
    useLayoutEffect(() => {
      if (restoreZoomAnchor()) return;
      const root = scrollRef.current;
      const card = root?.querySelector<HTMLElement>(
        `[data-page="${anchorPage.current}"]`,
      );
      if (root && card)
        root.scrollTo({ top: card.offsetTop - 24, behavior: "instant" });
    }, [width, props.translationOpen, data, count, restoreZoomAnchor]);
    const onItemClick = useCallback(
      ({ pageNumber }: { pageNumber?: number }) => {
        if (pageNumber) {
          const target = scrollRef.current?.querySelector<HTMLElement>(
            `[data-page="${pageNumber}"]`,
          );
          if (target && scrollRef.current)
            scrollRef.current.scrollTo({
              top: target.offsetTop - 24,
              behavior: "instant",
            });
        }
      },
      [],
    );
    return (
      <div
        className={cn(
          "pdf-scroll flex-1 min-h-0 overflow-auto relative scroll-smooth bg-reader",
          "[scrollbar-gutter:stable]",
          "[&_>_[class^='react-pdf']]:min-w-full [&_>_[class^='react-pdf']]:w-max",
          "[&[data-pan-ready]_:is(.pdf-canvas-wrap,_.translation-canvas)]:cursor-grab",
          "[&[data-pan-ready]_:is(.pdf-canvas-wrap,_.translation-canvas)_:not(button,_a,_input,_[role='separator'])]:cursor-grab",
          "[&[data-panning]]:cursor-grabbing! [&[data-panning]]:select-none!",
          "[&[data-panning]_*]:cursor-grabbing! [&[data-panning]_*]:select-none!",
          "[&_[data-page-number]]:bg-white!",
          "[&_[data-page-number]_canvas]:block",
          "[&_.textLayer]:select-text",
          "[&_.textLayer_::selection]:bg-[#adadad66]",
          "[&[data-translation-resizing]_.translation-width-handle]:bg-[#62666e12] [&[data-translation-resizing]_.translation-width-handle]:text-[#62666e] [&[data-translation-resizing]_.translation-width-handle]:shadow-[inset_-2px_0_#62666e]",
          "[&[data-translation-resizing]]:cursor-col-resize! [&[data-translation-resizing]]:select-none!",
          "[&[data-translation-resizing]_*]:cursor-col-resize! [&[data-translation-resizing]_*]:select-none!",
          props.translationOpen
            ? cn("translation-comparison", "[&_.pdf-pages]:items-start")
            : "",
        )}
        ref={scrollRef}
        onScroll={onScroll}
        style={
          {
            "--translation-width": `${width * translationRatio}px`,
          } as CSSProperties
        }
      >
        {props.regionMode && (
          <div className="region-banner border-0 sticky top-0 flex justify-center items-center gap-2 text-[12px] text-primary-text p-2.5 bg-[#e7e7e7f5] border-b-1 border-solid border-b-[#d6d6d6] z-20">
            <Scan size={15} />
            설명할 그림이나 표의 영역을 드래그하세요
          </div>
        )}
        <Document
          key={source.id}
          file={source.file}
          options={options}
          suspense={false}
          onLoadSuccess={onDocumentLoad}
          onLoadError={(err) => {
            const message = /password/i.test(err.message)
              ? "PDF 비밀번호가 올바르지 않습니다."
              : "PDF를 열 수 없습니다. 올바른 PDF 파일인지 확인해 주세요.";
            setError(message);
            callbacks.current.onError(message);
          }}
          onPassword={(callback) => {
            passwordCallback.current = callback;
            setPasswordPrompt(true);
          }}
          onItemClick={onItemClick}
          loading={
            <div className={documentLoadingClassName}>
              <LoaderCircle className="spin animate-reader-spin" size={28} />
              <p>논문을 펼치고 있어요</p>
              <span>잠시만 기다려 주세요</span>
            </div>
          }
          error={
            <div className={documentLoadingClassName}>
              <FileWarning size={36} />
              <p>{error || "PDF를 불러오지 못했습니다."}</p>
              <span>왼쪽의 PDF 열기 버튼으로 다시 시도하세요.</span>
            </div>
          }
        >
          <PdfVisualContext.Provider value={visualContext}>
            <div
              className={cn(
                "pdf-pages flex flex-col items-center gap-7 pt-5.5 pr-7.5 pb-10 pl-7.5 w-max min-w-full",
                "tablet:pl-5.5 tablet:pr-5.5",
                "mobile:pt-[15px] mobile:pr-5 mobile:pb-7.5 mobile:pl-5",
              )}
            >
              {Array.from({ length: count }, (_, i) => (
                <div
                  className="pdf-page-row grid grid-flow-col auto-cols-max items-start gap-6"
                  data-page-row={i + 1}
                  key={`${source.id}-${i}`}
                >
                  <PdfPage
                    key={`${source.id}-${i}`}
                    number={i + 1}
                    width={width}
                    data={data?.pages[i]}
                    regionMode={props.regionMode}
                    translating={props.translatingPage === i + 1}
                    visible={renderPages.has(i + 1)}
                    translationReady={!!data && data.complete !== false}
                    pixelRatio={canvasPixelRatio(
                      width,
                      width *
                        (data?.pages[i]
                          ? data.pages[i].height / data.pages[i].width
                          : 1.294),
                      policy,
                    )}
                    onSelection={props.onSelection}
                    onRegion={props.onRegion}
                    onTranslate={props.onTranslate}
                    onFigure={props.onFigure}
                    onFigureQuestion={props.onFigureQuestion}
                    onEquation={props.onEquation}
                  />
                  {props.translationOpen && (
                    <TranslationPage
                      onSelection={props.onSelection}
                      sourceText={translationSources[i]}
                      answerStream={props.answerStream}
                      visible={renderPages.has(i + 1)}
                      number={i + 1}
                      width={width * translationRatio}
                      scaleWidth={width}
                      widthRatio={translationRatio}
                      figures={data?.pages[i]?.figures}
                      {...translationResize}
                      paperHeight={
                        width *
                        (data?.pages[i]
                          ? data.pages[i].height / data.pages[i].width
                          : 1.294)
                      }
                      layout={data?.pages[i]?.layout}
                      text={props.translations[i + 1]}
                      outdated={
                        !!props.translations[i + 1] &&
                        props.translationVersions[i + 1] !==
                          TRANSLATION_POLICY_VERSION
                      }
                      draft={
                        props.translationPage === i + 1
                          ? props.translationDraft
                          : undefined
                      }
                      pending={props.translatingPage === i + 1}
                      error={
                        props.translationPage === i + 1
                          ? props.translationError
                          : undefined
                      }
                      disabled={!data || data.complete === false || props.aiBusy}
                      onTranslate={props.onTranslate}
                      onCancel={props.onCancel}
                      onCopy={props.onCopy}
                      onClose={props.onCloseTranslation}
                    />
                  )}
                </div>
              ))}
            </div>
          </PdfVisualContext.Provider>
        </Document>
        {passwordPrompt && (
          <div
            className={cn(
              "password-card absolute top-17.5 left-[50%] -translate-x-1/2 p-6 border border-solid border-border bg-background z-30 rounded-[9px] w-77.5 shadow-reader",
              "[&_h3]:text-[14px] [&_h3]:mt-0 [&_h3]:mr-0 [&_h3]:mb-[17px] [&_h3]:ml-0",
              "[&_form]:flex [&_form]:gap-2",
              "[&_input]:w-37.5 [&_input]:p-[9px] [&_input]:border [&_input]:border-solid [&_input]:border-border [&_input]:rounded-[5px] [&_input]:bg-background",
            )}
          >
            <h3>비밀번호로 보호된 PDF</h3>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                passwordCallback.current?.(password);
                setPasswordPrompt(false);
                setPassword("");
              }}
            >
              <input
                aria-label="PDF 비밀번호"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoFocus
              />
              <button className={primaryButtonClassName}>PDF 열기</button>
            </form>
          </div>
        )}
      </div>
    );
  },
);

export default memo(PdfViewer);
