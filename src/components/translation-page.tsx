"use client";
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
import { Button } from "./ui/button";
import TranslationVisual from "./translation-visual";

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
}) {
  const format = layout || DEFAULT_PAGE_LAYOUT;
  const { content } = format;
  // Keep interrupted output visible with its error, but never save it as a
  // completed translation. A retry clears the draft before starting again.
  const body = pending || error ? draft || text : text;
  const visuals = useMemo(() => translationVisuals(figures), [figures]);
  const rendered = useMemo(
    () =>
      body ? prepareVisualMarkdown(body, visuals, !pending && !error) : "",
    [body, visuals, pending, error],
  );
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
      className="translation-page"
      data-translation-page={number}
      data-compact={width < 400 || undefined}
      aria-label={`${number}페이지 한국어 번역`}
      style={{ width: `var(--translation-width, ${width}px)` }}
    >
      <header className="page-toolbar">
        <span className="translation-page-label">
          <Languages size={14} />
          한국어 번역 <small>PAGE {String(number).padStart(2, "0")}</small>
        </span>
        <div className="translation-page-actions">
          {pending ? (
            <>
              <span className="translation-page-status" role="status">
                <LoaderCircle size={13} className="spin" />
                번역 중
              </span>
              <Button
                variant="ghost"
                className="translation-stop-button"
                onClick={onCancel}
                aria-label={`${number}페이지 번역 중단`}
              >
                중단
              </Button>
            </>
          ) : text && !error ? (
            <>
              <span
                className="translation-page-status completed"
                role="status"
                title={
                  outdated
                    ? "이전 번역입니다. 다시 번역하면 그림·표 원본을 유지합니다."
                    : "본문 중심 번역이 저장되었습니다."
                }
              >
                <Check size={13} />
                {outdated ? "이전 번역" : "번역 완료"}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="translation-tool-button"
                onClick={() => onCopy(copyTranslation(text))}
                aria-label={`${number}페이지 번역 복사`}
                title="번역 복사"
              >
                <Clipboard size={14} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="translation-tool-button"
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
            className="translation-tool-button"
            onClick={onClose}
            aria-label="번역 비교 닫기"
            title="번역 비교 닫기"
          >
            <X size={14} />
          </Button>
        </div>
      </header>
      <div className="translation-canvas" style={paperStyle}>
        <div
          className={`translation-scroll ${!body && !pending ? "translation-empty" : ""}`}
          tabIndex={0}
          aria-label={`${number}페이지 번역 본문`}
        >
          {!visible ? (
            <div aria-hidden="true" />
          ) : body ? (
            <article
              className={`translation-paper ${format.hasTitle || (!layout && number === 1) ? "has-paper-title" : ""}`}
              lang="ko"
              data-columns={format.columns}
            >
              <Markdown renderImage={renderImage}>{rendered}</Markdown>
            </article>
          ) : pending ? (
            <div
              className="translation-skeleton"
              aria-label="번역을 준비하고 있습니다"
            >
              {Array.from({ length: 15 }, (_, i) => (
                <div key={i} />
              ))}
            </div>
          ) : (
            <div className="panel-empty">
              <Button disabled={disabled} onClick={() => onTranslate(number)}>
                <Languages size={15} />
                {number}페이지 번역하기
              </Button>
            </div>
          )}
          {error && (
            <div className="inline-error" role="alert">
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
        <span className="translation-folio" aria-hidden="true">
          {number}
        </span>
      </div>
      <footer className="translation-bottom">
        <span>{number}</span>
      </footer>
      <div
        className="translation-width-handle"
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
