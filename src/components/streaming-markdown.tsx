"use client";
import { memo, useEffect, useRef, useSyncExternalStore } from "react";
import type { AnswerStream } from "@/lib/answer-stream";
import Markdown from "./lazy-markdown";

const idleSubscribe = () => () => {};
export function useAnswerText(stream: AnswerStream | undefined, active: boolean, fallback = "") {
  return useSyncExternalStore(active && stream ? stream.subscribe : idleSubscribe,
    active && stream ? stream.getSnapshot : () => fallback, () => fallback);
}

function StreamingMarkdown({ stream, active, children = "", autoScroll = false, status = "논문에서 답을 찾고 있어요…", className }: {
  stream: AnswerStream; active: boolean; children?: string; autoScroll?: boolean; status?: string; className?: string;
}) {
  const text = useAnswerText(stream, active, children);
  const root = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useEffect(() => {
    if (!autoScroll) return;
    const scroll = root.current?.closest<HTMLElement>(".chat-scroll");
    if (!scroll) return;
    const track = () => { following.current = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100; };
    scroll.addEventListener("scroll", track, { passive: true });
    return () => scroll.removeEventListener("scroll", track);
  }, [autoScroll]);
  useEffect(() => {
    if (!autoScroll || !following.current) return;
    const frame = requestAnimationFrame(() => {
      const scroll = root.current?.closest<HTMLElement>(".chat-scroll");
      if (scroll) scroll.scrollTop = scroll.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [text, autoScroll]);
  return <div ref={root} className={text ? className : undefined}>{text ? <Markdown>{text}</Markdown> : <p className="thinking text-menu text-muted-foreground" role="status">{status}</p>}</div>;
}
export default memo(StreamingMarkdown);
