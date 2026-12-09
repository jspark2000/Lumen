"use client";
import { selectedModel } from "@/lib/agy-models";
import { cn } from "@/lib/utils";
import { useState } from "react";
import type { CodexModel, ReasoningEffort } from "@/lib/types";
import { EFFORT_LABELS, REASONING_EFFORTS } from "@/lib/preferences";
export default function ModelControls({
  model,
  reasoning,
  models,
  onModel,
  onReasoning,
  compact = false,
  provider = "Codex",
}: {
  model: string;
  reasoning: ReasoningEffort | "";
  models: CodexModel[];
  onModel: (model: string) => void;
  onReasoning: (effort: ReasoningEffort | "") => void;
  compact?: boolean;
  provider?: string;
}) {
  const [custom, setCustom] = useState(false);
  const selected = selectedModel(models, model);
  const efforts = selected?.efforts.length
    ? selected.efforts
    : REASONING_EFFORTS;
  const savedEffort = selected?.efforts.find(e => selected.variants?.[e] === model);
  const prefix = compact ? "채팅" : "설정";
  return (
    <div
      className={cn(
        "model-controls grid grid-cols-[1fr_1fr] gap-3",
        "[&_label]:flex [&_label]:flex-col [&_label]:gap-[7px] [&_label]:min-w-0 [&_label]:text-[12px]",
        "[&_label_>_span]:text-subtle",
        "[&_select]:w-full [&_select]:min-w-0 [&_select]:border [&_select]:border-solid [&_select]:border-border [&_select]:rounded-[6px] [&_select]:p-[9px] [&_select]:bg-background [&_select]:text-foreground",
        "[&_select]:text-[12px]",
        "[&_select:focus-visible]:[outline:2px_solid_var(--purple)]",
        "[&_.custom-model-input]:col-span-full",
        "[&.compact]:flex-1 [&.compact]:gap-1.5 [&.compact]:grid-cols-[minmax(0,_1.2fr)_minmax(0,_1fr)]",
        "[&.compact_label_>_span]:text-[10px]",
        "[&.compact_label]:gap-1",
        "[&.compact_select]:py-1 [&.compact_select]:px-[5px] [&.compact_select]:h-[27px] [&.compact_select]:text-[11px]",
        "[&.compact_.settings-input]:py-1.5 [&.compact_.settings-input]:px-2",
        compact ? "compact" : "",
      )}
    >
      <label>
        {!compact && <span>{provider} 모델</span>}
        <select
          aria-label={`${prefix} ${provider} 모델`}
          value={custom || (model && !selected) ? "__custom__" : selected?.id ?? model}
          onChange={(event) => {
            if (event.target.value === "__custom__") {
              setCustom(true);
              return;
            }
            setCustom(false);
            onModel(event.target.value);
            const next = models.find((item) => item.id === event.target.value);
            if (reasoning && next && !next.efforts.includes(reasoning))
              onReasoning("");
          }}
        >
          <option value="">{provider} 기본 모델</option>
          {models.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
          <option value="__custom__">직접 입력…</option>
        </select>
      </label>
      <label>
        {!compact && <span>Reasoning 강도</span>}
        <select
          aria-label={`${prefix} reasoning 강도`}
          value={reasoning || savedEffort || ""}
          onChange={(event) => {
            if (savedEffort && selected) onModel(selected.id);
            onReasoning(event.target.value as ReasoningEffort | "");
          }}
        >
          <option value="">모델 기본값</option>
          {efforts.map((e) => (
            <option key={e} value={e}>
              {EFFORT_LABELS[e]}
            </option>
          ))}
        </select>
      </label>
      {(custom || (model && !selected)) && (
        <label className="custom-model-input">
          <span>모델 이름 직접 입력</span>
          <input
            id={compact ? "chat-model-input" : "model-input"}
            aria-label={`${prefix} 모델 이름 직접 입력`}
            className={cn(
              "settings-input border border-solid border-border bg-background p-3 rounded-[6px] w-full text-[12px]",
              "[&:focus]:border-primary",
            )}
            value={model}
            onChange={(event) => {
              onModel(event.target.value);
              if (reasoning && !REASONING_EFFORTS.includes(reasoning))
                onReasoning("");
            }}
            placeholder={`비워 두면 ${provider} 기본 모델`}
            maxLength={100}
          />
        </label>
      )}
    </div>
  );
}
