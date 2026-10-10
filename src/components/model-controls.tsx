"use client";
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
}: {
  model: string;
  reasoning: ReasoningEffort | "";
  models: CodexModel[];
  onModel: (model: string) => void;
  onReasoning: (effort: ReasoningEffort | "") => void;
  compact?: boolean;
}) {
  const [custom, setCustom] = useState(false);
  const selected = models.find((item) => item.id === model);
  const efforts = selected?.efforts.length
    ? selected.efforts
    : REASONING_EFFORTS;
  const prefix = compact ? "채팅" : "설정";
  return (
    <div className={`model-controls ${compact ? "compact" : ""}`}>
      <label>
        {!compact && <span>Codex 모델</span>}
        <select
          aria-label={`${prefix} Codex 모델`}
          value={custom || (model && !selected) ? "__custom__" : model}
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
          <option value="">Codex 기본 모델</option>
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
          value={reasoning}
          onChange={(event) =>
            onReasoning(event.target.value as ReasoningEffort | "")
          }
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
            className="settings-input"
            value={model}
            onChange={(event) => {
              onModel(event.target.value);
              if (reasoning && !REASONING_EFFORTS.includes(reasoning))
                onReasoning("");
            }}
            placeholder="비워 두면 Codex 기본 모델"
            maxLength={100}
          />
        </label>
      )}
    </div>
  );
}
