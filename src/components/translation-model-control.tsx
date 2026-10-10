"use client";

import { useState } from "react";
import type { CodexModel } from "@/lib/types";

export default function TranslationModelControl({
  model,
  models,
  onModel,
}: {
  model: string;
  models: CodexModel[];
  onModel: (model: string) => void;
}) {
  const [custom, setCustom] = useState(false);
  const selected = models.some((item) => item.id === model);
  const showCustom = custom || (!!model && !selected);
  return (
    <div className="translation-model-control">
      <label>
        <span>번역 모델</span>
        <select
          aria-label="번역 Codex 모델"
          value={showCustom ? "__custom__" : model}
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
            className="settings-input"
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
