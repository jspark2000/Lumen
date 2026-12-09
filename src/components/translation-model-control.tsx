"use client";
import { selectedModel } from "@/lib/agy-models";
import { cn } from "@/lib/utils";

import { useState } from "react";
import type { CodexModel } from "@/lib/types";

export default function TranslationModelControl({
  model,
  models,
  onModel,
  provider = "Codex",
}: {
  model: string;
  models: CodexModel[];
  onModel: (model: string) => void;
  provider?: string;
}) {
  const [custom, setCustom] = useState(false);
  const selected = selectedModel(models, model);
  const showCustom = custom || (!!model && !selected);
  return (
    <div
      className={cn(
        "translation-model-control grid gap-3 mt-3",
        "[&_label]:flex [&_label]:flex-col [&_label]:gap-[7px] [&_label]:min-w-0 [&_label]:text-[12px]",
        "[&_label_>_span]:text-subtle",
        "[&_select]:w-full [&_select]:min-w-0 [&_select]:border [&_select]:border-solid [&_select]:border-border [&_select]:rounded-[6px] [&_select]:p-[9px] [&_select]:bg-background [&_select]:text-foreground",
        "[&_select]:text-[12px]",
        "[&_select:focus-visible]:[outline:2px_solid_var(--purple)]",
      )}
    >
      <label>
        <span>번역 모델</span>
        <select
          aria-label={`번역 ${provider} 모델`}
          value={showCustom ? "__custom__" : selected?.id ?? model}
          onChange={(event) => {
            if (event.target.value === "__custom__") {
              setCustom(true);
              return;
            }
            setCustom(false);
            onModel(event.target.value);
          }}
        >
          <option value="">채팅·설명과 같은 모델</option>
          {models.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
          <option value="__custom__">직접 입력…</option>
        </select>
      </label>
      {showCustom && (
        <label>
          <span>번역 모델 이름 직접 입력</span>
          <input
            id="translation-model-input"
            aria-label="번역 모델 이름 직접 입력"
            className={cn(
              "settings-input border border-solid border-border bg-background p-3 rounded-[6px] w-full text-[12px]",
              "[&:focus]:border-primary",
            )}
            value={model}
            onChange={(event) => onModel(event.target.value)}
            placeholder="비워 두면 채팅·설명과 같은 모델"
            maxLength={100}
          />
        </label>
      )}
    </div>
  );
}
