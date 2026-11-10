"use client";

import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import Modal from "./modal";
import { primaryButtonClassName, secondaryButtonClassName } from "./reader-styles";
import { cn } from "@/lib/utils";
import { MAX_PROMPT_CHARS, PROMPT_KEYS, PROMPTS, type PromptKey, type PromptOverrides } from "@/lib/ai-prompts";

export default function PromptSettings({ overrides, onSave, onClose }: {
  overrides: PromptOverrides;
  onSave: (overrides: PromptOverrides) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<PromptKey>("common");
  const [draft, setDraft] = useState<PromptOverrides>({ ...overrides });
  const [error, setError] = useState("");
  const current = draft[selected] ?? PROMPTS[selected].text;
  const invalid = PROMPT_KEYS.find((key) => {
    const text = draft[key] ?? PROMPTS[key].text;
    return !text.trim() || text.length > MAX_PROMPT_CHARS;
  });
  const count = PROMPT_KEYS.filter((key) => draft[key] !== undefined && draft[key] !== PROMPTS[key].text).length;
  const update = (key: PromptKey, text: string) => {
    setError("");
    setDraft((previous) => {
      const next = { ...previous };
      if (text === PROMPTS[key].text) delete next[key];
      else next[key] = text;
      return next;
    });
  };
  return (
    <Modal title="프롬프트 설정" onClose={onClose} icon={<SlidersHorizontal size={21} />} className="w-[900px]">
      <div className="min-h-0 overflow-y-auto">
        <div className="border-b border-border px-5 py-3 text-[12px] leading-relaxed text-subtle">
          기본 지침을 원하는 설명 방식으로 수정하세요. 이 기기의 모든 논문에 적용됩니다.
          <p className="mt-1">저장 후 새 요청부터 적용됩니다. 기존 번역은 ‘다시 번역’으로 갱신하세요. 전문 사용 범위, 검색 횟수, 번역의 그림·표 보존과 세 줄 요약 형식은 유지됩니다.</p>
        </div>
        <div className="grid grid-cols-[180px_minmax(0,1fr)] mobile:grid-cols-1">
          <nav aria-label="프롬프트 종류" className="flex flex-col gap-1 border-r border-border p-3 mobile:flex-row mobile:overflow-x-auto mobile:border-r-0 mobile:border-b">
            {PROMPT_KEYS.map((key) => (
              <button key={key} aria-pressed={selected === key} onClick={() => setSelected(key)}
                className={cn("flex items-center justify-between gap-2 rounded-md px-3 py-2.5 text-left text-[12px] mobile:shrink-0", selected === key ? "bg-primary/10 font-medium text-primary" : "text-subtle hover:bg-primary/5")}>
                {PROMPTS[key].label}
                {draft[key] !== undefined && draft[key] !== PROMPTS[key].text && <span className="text-[11px]" aria-label="수정됨">수정</span>}
              </button>
            ))}
          </nav>
          <div className="min-w-0 p-5 mobile:p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <label htmlFor="prompt-editor" className="text-[14px] font-medium">{PROMPTS[selected].label} 프롬프트</label>
              <button className={cn(secondaryButtonClassName, "shrink-0")} onClick={() => update(selected, PROMPTS[selected].text)}>이 항목 기본값 복원</button>
            </div>
            <p id="prompt-description" className="mb-3 min-h-10 text-[12px] leading-relaxed text-subtle">{PROMPTS[selected].description}</p>
            <textarea id="prompt-editor" aria-describedby="prompt-description prompt-count" value={current}
              onChange={(event) => update(selected, event.target.value)} maxLength={MAX_PROMPT_CHARS} spellCheck={false}
              className="block h-[min(380px,40dvh)] min-h-40 w-full resize-y rounded-lg border border-border bg-background p-3 text-[13px] leading-7 outline-none focus:border-primary focus:ring-1 focus:ring-primary" />
            <div id="prompt-count" className="mt-2 flex justify-between gap-2 text-[12px] text-subtle">
              <span>{draft[selected] !== undefined ? "사용자 수정값" : "기본 프롬프트"}</span>
              <span>{current.length.toLocaleString()} / {MAX_PROMPT_CHARS.toLocaleString()}자</span>
            </div>
            {invalid && <p role="alert" className="mt-2 text-[12px] text-red-600">{PROMPTS[invalid].label}: 공백이 아닌 지침을 {MAX_PROMPT_CHARS.toLocaleString()}자 이내로 입력하세요.</p>}
            {error && <p role="alert" className="mt-2 text-[12px] text-red-600">{error}</p>}
          </div>
        </div>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
        <button className={secondaryButtonClassName} onClick={() => { setDraft({}); setError(""); }}>전체 기본값 복원</button>
        <div className="flex items-center gap-2">
          <span className="mr-1 text-[12px] text-subtle">{count}개 항목 수정</span>
          <button className={secondaryButtonClassName} onClick={onClose}>취소</button>
          <button className={primaryButtonClassName} disabled={!!invalid} onClick={() => {
            try { onSave(draft); }
            catch { setError("프롬프트를 저장하지 못했습니다. 저장 공간을 확인하고 다시 시도하세요."); }
          }}>프롬프트 저장</button>
        </div>
      </footer>
    </Modal>
  );
}
