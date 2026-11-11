"use client";
import { cn } from "@/lib/utils";
import {
  memo,
  useCallback,
  useMemo,
  type CSSProperties,
  type PointerEventHandler,
  type KeyboardEventHandler,
} from "react";
import {
  Check,
  Clipboard,
  Languages,
  LoaderCircle,
  RotateCcw,
  X,
  GripVertical,
} from "lucide-react";
import type { Figure, PageLayout } from "@/lib/types";
import {
  copyTranslation,
  prepareVisualMarkdown,
  translationVisuals,
  VISUAL_URL_PREFIX,
} from "@/lib/translation-visuals";
import { DEFAULT_PAGE_LAYOUT } from "@/lib/page-layout";
import Markdown from "./lazy-markdown";
import { useAnswerText } from "./streaming-markdown";
import type { AnswerStream } from "@/lib/answer-stream";
import { Button } from "./ui/button";
import TranslationVisual from "./translation-visual";
import type { SelectedPassage } from "./selection-actions";
import { alignedSourceText } from "@/lib/translation-alignment";

const NO_FIGURES: Figure[] = [];

function TranslationPage({
  number,
  width,
  scaleWidth,
  widthRatio,
  paperHeight,
  layout,
  text,
  outdated,
  draft,
  answerStream,
  pending,
  error,
  disabled,
  onTranslate,
  onCancel,
  onCopy,
  onClose,
  visible = true,
  figures = NO_FIGURES,
  onResizeStart,
  onResizeMove,
  onResizeEnd,
  onResizeCancel,
  onResizeKey,
  onResetWidth,
  sourceText = "",
  onSelection,
}: {
  number: number;
  width: number;
  scaleWidth: number;
  widthRatio: number;
  paperHeight: number;
  layout?: PageLayout;
  text?: string;
  outdated: boolean;
  draft?: string;
  answerStream?: AnswerStream;
  pending: boolean;
  error?: string;
  disabled: boolean;
  onTranslate: (page: number, force?: boolean) => void;
  onCancel: () => void;
  onCopy: (text: string) => void;
  onClose: () => void;
  visible?: boolean;
  figures?: Figure[];
  onResizeStart: PointerEventHandler<HTMLDivElement>;
  onResizeMove: PointerEventHandler<HTMLDivElement>;
  onResizeEnd: PointerEventHandler<HTMLDivElement>;
  onResizeCancel: PointerEventHandler<HTMLDivElement>;
  onResizeKey: KeyboardEventHandler<HTMLDivElement>;
  onResetWidth: () => void;
  sourceText?: string;
  onSelection: (selection: SelectedPassage) => void;
}) {
  const format = layout || DEFAULT_PAGE_LAYOUT;
  const { content } = format;
  // Keep interrupted output visible with its error, but never save it as a
  // completed translation. A retry clears the draft before starting again.
  const live = useAnswerText(answerStream, pending, draft);
  const body = pending || error ? live || text : text;
  const visuals = useMemo(() => translationVisuals(figures), [figures]);
  const rendered = useMemo(
    () =>
      body ? prepareVisualMarkdown(body, visuals, !pending && !error) : "",
    [body, visuals, pending, error],
  );
  const selectPassage = (article: HTMLElement) => {
    // Selection is finalized after pointerup (and Shift+Arrow keyup).
    setTimeout(() => {
      if (!article.isConnected || pending) return;
      const selection = window.getSelection();
      const text = selection?.toString().trim();
      if (!text || text.length < 3 || !selection?.rangeCount ||
        !article.contains(selection.anchorNode) || !article.contains(selection.focusNode)) return;
      const range = selection.getRangeAt(0);
      const blocks = [...article.querySelectorAll<HTMLElement>(".markdown > *")]
        .filter(block => range.intersectsNode(block) && block.textContent?.trim());
      // If any selected block is unmapped, don't present a partial match as the
      // source for the whole selection. Older translations use page context.
      const ranges = blocks.map(block => ({
        start: Number(block.dataset.sourceStart), end: Number(block.dataset.sourceEnd),
      }));
      const bounds = range.getBoundingClientRect();
      onSelection({
        text: text.slice(0, 16000), page: number, origin: "translation",
        sourceText: alignedSourceText(sourceText, ranges),
        bounds: { left: bounds.left, top: bounds.top, bottom: bounds.bottom, width: bounds.width },
      });
    }, 0);
  };
  const renderImage = useCallback(
    (src?: string) => {
      const figure = src?.startsWith(VISUAL_URL_PREFIX)
        ? figures.find(
            (item) =>
              item.id === src.slice(VISUAL_URL_PREFIX.length) && item.rect,
          )
        : undefined;
      const wide =
        !!figure?.rect &&
        format.columns === 2 &&
        figure.rect.width > content.width * 0.6;
      const relativeWidth = figure?.rect
        ? Math.min(
            1,
            (figure.rect.width / content.width) * (wide ? 1 : format.columns),
          )
        : 1;
      return figure ? (
        <TranslationVisual
          figure={figure}
          relativeWidth={relativeWidth}
          wide={wide}
        />
      ) : null;
    },
    [figures, format.columns, content.width],
  );
  const paperStyle = {
    height: paperHeight,
    "--paper-scale": scaleWidth / 840,
    "--paper-top": `${content.y * paperHeight}px`,
    "--paper-right": `${(1 - content.x - content.width) * 100}%`,
    "--paper-bottom": `${(1 - content.y - content.height) * paperHeight}px`,
    "--paper-left": `${content.x * 100}%`,
    "--paper-columns": format.columns,
  } as CSSProperties;

  return (
    <section
      className={cn(
        "translation-page relative shrink-0 flex flex-col bg-white rounded-[3px] shadow-reader overflow-hidden",
        "[&_.page-toolbar]:shrink-0 [&_.page-toolbar]:bg-white [&_.page-toolbar]:border-[#eeeeee]",
        "[&[data-compact]_.translation-page-label_small]:hidden",
        "[&_.translation-scroll]:h-full [&_.translation-scroll]:pt-[var(--paper-top)] [&_.translation-scroll]:pr-[var(--paper-right)] [&_.translation-scroll]:pb-[var(--paper-bottom)] [&_.translation-scroll]:pl-[var(--paper-left)]",
        "[&_.translation-scroll]:overscroll-auto",
        "[&_.translation-scroll]:[scrollbar-gutter:stable]",
        "[&_.translation-scroll.translation-empty]:flex [&_.translation-scroll.translation-empty]:flex-col [&_.translation-scroll.translation-empty]:items-center [&_.translation-scroll.translation-empty]:justify-center",
        "[&_.translation-scroll.translation-empty]:p-6",
        "[&_.translation-skeleton_div]:h-[calc(10px_*_var(--paper-scale))] [&_.translation-skeleton_div]:mb-[calc(12px_*_var(--paper-scale))]",
        "[&_.translation-bottom]:h-8 [&_.translation-bottom]:py-0 [&_.translation-bottom]:px-5 [&_.translation-bottom]:shrink-0 [&_.translation-bottom]:border-[#f0f0f0]",
      )}
      data-translation-page={number}
      data-compact={width < 400 || undefined}
      aria-label={`${number}페이지 한국어 번역`}
      style={{ width: `var(--translation-width, ${width}px)` }}
    >
      <header
        className={cn(
          "page-toolbar border-0 h-10 flex justify-between items-center py-0 px-[17px] bg-white border-b-1 border-solid border-b-[#eeeeee] text-[#6b6e74] gap-2.5",
          "tablet:py-0 tablet:px-2.5",
        )}
      >
        <span
          className={cn(
            "translation-page-label flex items-center gap-[7px] text-[#50535a] text-[11px]",
            "[&_small]:ml-[7px] [&_small]:text-[10px] [&_small]:text-[#6b6e74]",
          )}
        >
          <Languages size={14} />
          한국어 번역 <small>PAGE {String(number).padStart(2, "0")}</small>
        </span>
        <div className="translation-page-actions flex items-center gap-[3px]">
          {pending ? (
            <>
              <span
                className={cn(
                  "translation-page-status flex items-center gap-1 whitespace-nowrap text-[#50535a] text-[11px] mr-1",
                  "[&.completed]:text-[#648b78]",
                )}
                role="status"
              >
                <LoaderCircle size={13} className="spin animate-reader-spin" />
                번역 중
              </span>
              <Button
                variant="ghost"
                className="translation-stop-button h-6 py-0 px-1.5 text-[11px] text-[#50535a]"
                onClick={onCancel}
                aria-label={`${number}페이지 번역 중단`}
              >
                중단
              </Button>
            </>
          ) : text && !error ? (
            <>
              <span
                className={cn(
                  "translation-page-status flex items-center gap-1 whitespace-nowrap text-[#50535a] text-[11px] mr-1",
                  "[&.completed]:text-[#648b78]",
                  "completed",
                )}
                role="status"
                title={
                  outdated
                    ? "이전 번역입니다. 다시 번역하면 원문 줄 연결을 사용할 수 있습니다."
                    : "본문 중심 번역이 저장되었습니다."
                }
              >
                <Check size={13} />
                {outdated ? "이전 번역" : "번역 완료"}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "translation-tool-button h-6 w-6 rounded-[4px] text-[#50535a]",
                  "[&:hover]:bg-[#f0f1f2] [&:hover]:text-[#303030]",
                )}
                onClick={() => onCopy(copyTranslation(text))}
                aria-label={`${number}페이지 번역 복사`}
                title="번역 복사"
              >
                <Clipboard size={14} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "translation-tool-button h-6 w-6 rounded-[4px] text-[#50535a]",
                  "[&:hover]:bg-[#f0f1f2] [&:hover]:text-[#303030]",
                )}
                onClick={() => onTranslate(number, true)}
                disabled={disabled}
                aria-label={`${number}페이지 다시 번역하기`}
                title="다시 번역하기"
              >
                <RotateCcw size={14} />
              </Button>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              "translation-tool-button h-6 w-6 rounded-[4px] text-[#50535a]",
              "[&:hover]:bg-[#f0f1f2] [&:hover]:text-[#303030]",
            )}
            onClick={onClose}
            aria-label="번역 비교 닫기"
            title="번역 비교 닫기"
          >
            <X size={14} />
          </Button>
        </div>
      </header>
      <div
        className="translation-canvas relative shrink-0 bg-white"
        style={paperStyle}
      >
        <div
          className={cn(
            "translation-scroll flex-1 min-h-0 overflow-auto p-[23px]",
            !body && !pending
              ? cn(
                  "translation-empty",
                  "[&_.panel-empty]:p-0",
                  "[&_.inline-error]:shrink-0 [&_.inline-error]:mt-5",
                )
              : "",
          )}
          tabIndex={0}
          aria-label={`${number}페이지 번역 본문`}
        >
          {!visible ? (
            <div aria-hidden="true" />
          ) : body ? (
            <article
              onPointerUp={event => selectPassage(event.currentTarget)}
              onKeyUp={event => {
                if (event.key.startsWith("Arrow") && event.shiftKey) selectPassage(event.currentTarget);
              }}
              className={cn(
                "translation-paper",
                "[&_.markdown_>_p:has(.translation-visual[data-wide])]:[column-span:all]",
                "[&_.markdown]:font-serif [&_.markdown]:text-[calc(var(--font-translation)_*_var(--paper-scale))] [&_.markdown]:text-[#252525] [&_.markdown]:text-justify [&_.markdown]:break-normal [&_.markdown]:columns-[var(--paper-columns)]",
                "[&_.markdown]:gap-x-[1.8em]",
                "[&_.markdown]:[orphans:3]",
                "[&_.markdown]:[widows:3]",
                "[&_.markdown]:leading-[1.55]",
                "[&.translation-paper_.markdown_p]:mt-0 [&.translation-paper_.markdown_p]:mr-0 [&.translation-paper_.markdown_p]:mb-[0.8em] [&.translation-paper_.markdown_p]:ml-0",
                "[&_.markdown_:is(h1,_h2,_h3,_h4)]:text-[#252525] [&_.markdown_:is(h1,_h2,_h3,_h4)]:text-[1.14em] [&_.markdown_:is(h1,_h2,_h3,_h4)]:font-bold [&_.markdown_:is(h1,_h2,_h3,_h4)]:mt-[1.4em]",
                "[&_.markdown_:is(h1,_h2,_h3,_h4)]:mr-0 [&_.markdown_:is(h1,_h2,_h3,_h4)]:mb-[0.55em] [&_.markdown_:is(h1,_h2,_h3,_h4)]:ml-0 [&_.markdown_:is(h1,_h2,_h3,_h4)]:break-after-avoid [&_.markdown_:is(h1,_h2,_h3,_h4)]:leading-[1.5]",
                "[&_.markdown_:is(h1,_h2,_h3,_h4):first-child]:mt-0",
                "[&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:border-0 [&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:text-[1.7em] [&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:text-center",
                "[&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:border-t-[2px] [&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:border-t-[#252525] [&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:border-b-1",
                "[&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:border-solid [&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:border-b-[#252525] [&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:py-[0.7em]",
                "[&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:px-0 [&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:mb-[2.4em]",
                "[&.has-paper-title_.markdown_>_:is(h1,_h2):first-child]:[column-span:all]",
                "[&_.markdown_strong]:text-[#252525]",
                "[&_.markdown_table]:border-0 [&_.markdown_table]:my-[1em] [&_.markdown_table]:mx-0 [&_.markdown_table]:border-t-1 [&_.markdown_table]:border-t-[#252525] [&_.markdown_table]:border-b-1",
                "[&_.markdown_table]:border-solid [&_.markdown_table]:border-b-[#252525] [&_.markdown_table]:break-inside-avoid",
                "[&_.markdown_:is(th,_td)]:py-[0.4em] [&_.markdown_:is(th,_td)]:px-[0.6em] [&_.markdown_:is(th,_td)]:text-[#252525] [&_.markdown_:is(th,_td)]:bg-transparent [&_.markdown_:is(th,_td)]:border-0",
                "[&_.markdown_:is(th,_td)]:border-b-1 [&_.markdown_:is(th,_td)]:border-solid [&_.markdown_:is(th,_td)]:border-b-[#e5e5e5]",
                "[&_.markdown_.katex-display]:my-[0.9em]! [&_.markdown_.katex-display]:mx-0! [&_.markdown_.katex-display]:py-[0.25em]! [&_.markdown_.katex-display]:px-0! [&_.markdown_.katex-display]:break-inside-avoid!",
                format.hasTitle || (!layout && number === 1)
                  ? "has-paper-title"
                  : "",
              )}
              lang="ko"
              data-columns={format.columns}
            >
              <Markdown renderImage={renderImage} sourceLineCount={sourceText ? sourceText.split("\n").length : 0}>{rendered}</Markdown>
            </article>
          ) : pending ? (
            <div
              className={cn(
                "translation-skeleton",
                "[&_div]:bg-[#f0f0f0] [&_div]:h-[11px] [&_div]:rounded-[3px] [&_div]:mb-3 [&_div]:animate-[reader-pulse_1.5s_infinite]",
                "[&_div:nth-child(3n)]:w-[75%] [&_div:nth-child(3n)]:mb-[27px]",
              )}
              aria-label="번역을 준비하고 있습니다"
            >
              {Array.from({ length: 15 }, (_, i) => (
                <div key={i} />
              ))}
            </div>
          ) : (
            <div
              className={cn(
                "panel-empty text-center pt-[75px] pr-0 pb-7.5 pl-0 text-[#6b6e74]",
                "[&_h3]:text-[#50535a] [&_h3]:text-[18px] [&_h3]:font-normal [&_h3]:mt-0 [&_h3]:mr-0 [&_h3]:mb-[15px] [&_h3]:ml-0 [&_h3]:tracking-[-0.4px] [&_h3]:leading-[1.65]",
                "[&_p]:text-[#6b6e74] [&_p]:text-[11px] [&_p]:mt-0 [&_p]:mr-0 [&_p]:mb-[25px] [&_p]:ml-0 [&_p]:leading-[1.9]",
                "[&_.primary-button]:text-[11px]",
                "[&_.primary-button_>_span]:text-[10px] [&_.primary-button_>_span]:opacity-60 [&_.primary-button_>_span]:ml-1",
                "mobile:pt-12.5",
              )}
            >
              <Button disabled={disabled} onClick={() => onTranslate(number)}>
                <Languages size={15} />
                {number}페이지 번역하기
              </Button>
            </div>
          )}
          {error && (
            <div
              className={cn(
                "inline-error flex items-center gap-3 p-3 bg-[#fbf2ee] border border-solid border-[#efdfd6] rounded-[5px] text-[#9a5a44] dark:text-[#e3b3a2] text-[12px] mt-[15px] leading-[1.7]",
                "[&_button]:text-[#84432f] dark:[&_button]:text-[#f0c9bc] [&_button]:text-[11px] [&_button]:underline [&_button]:shrink-0",
                "dark:bg-[#392e2b] dark:border-[#584237]",
              )}
              role="alert"
            >
              {error}
              <button
                disabled={disabled}
                onClick={() => onTranslate(number, true)}
              >
                다시 시도
              </button>
            </div>
          )}
        </div>
        <span
          className="translation-folio absolute bottom-[2.5%] left-[50%] -translate-x-1/2 font-serif text-[calc(12px_*_var(--paper-scale))] text-[#50535a] pointer-events-none"
          aria-hidden="true"
        >
          {number}
        </span>
      </div>
      <footer
        className={cn(
          "translation-bottom border-0 border-t-1 border-solid border-t-border text-[10px] text-[#6b6e74] py-[15px] px-4.5 flex gap-[5px] items-center justify-between",
          "[&_span]:flex [&_span]:items-center [&_span]:gap-1",
          "[&_button]:flex [&_button]:items-center [&_button]:gap-1",
        )}
      >
        <span>{number}</span>
      </footer>
      <div
        className={cn(
          "translation-width-handle absolute right-0 top-0 bottom-0 w-2.5 grid place-items-center text-[#85888e] cursor-col-resize touch-none select-none z-3 outline-none",
          "[&:hover]:bg-[#62666e12] [&:hover]:text-[#62666e] [&:hover]:shadow-[inset_-2px_0_#62666e]",
          "[&:focus-visible]:bg-[#62666e12] [&:focus-visible]:text-[#62666e] [&:focus-visible]:shadow-[inset_-2px_0_#62666e]",
        )}
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={`${number}페이지 번역 너비 조절`}
        aria-valuemin={65}
        aria-valuemax={250}
        aria-valuenow={Math.round(widthRatio * 100)}
        title="드래그로 너비 조절 · 더블 클릭으로 초기화"
        onPointerDown={onResizeStart}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeEnd}
        onPointerCancel={onResizeCancel}
        onLostPointerCapture={onResizeEnd}
        onKeyDown={onResizeKey}
        onDoubleClick={onResetWidth}
      >
        <GripVertical size={13} />
      </div>
    </section>
  );
}

export default memo(TranslationPage);
