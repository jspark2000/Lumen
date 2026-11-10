"use client";
import { Sigma, Sparkles } from "lucide-react";
import type { Equation } from "@/lib/types";
import { secondaryButtonClassName } from "./reader-styles";

export default function EquationIndex({ equations, loading, busy, onGo, onExplain, onRegion }: {
  equations: Equation[];
  loading: boolean;
  busy: boolean;
  onGo: (equation: Equation) => void;
  onExplain: (equation: Equation) => void;
  onRegion: () => void;
}) {
  if (!equations.length) return (
    <div className="sidebar-empty py-4.5 px-2.5 text-center text-muted-foreground">
      <Sigma size={23} className="mx-auto mb-3" />
      <p className="text-[12px]">{loading ? "수식을 찾고 있어요." : "인식된 독립 수식이 없습니다."}</p>
      {!loading && <button className={`${secondaryButtonClassName} mt-4`} onClick={onRegion}>영역 선택</button>}
    </div>
  );
  return <nav aria-label="논문 수식">
    {equations.map(equation => (
      <div key={equation.id} data-equation={equation.id} className="equation-index-card p-[13px] mb-2.5 border border-border rounded-[8px] bg-background">
        <button onClick={()=>onGo(equation)} className="flex items-center gap-2 text-left w-full text-outline">
          <Sigma size={18} className="shrink-0 text-subtle" />
          <strong className="font-medium">{equation.label}</strong>
          <span className="ml-auto text-[11px] text-muted-foreground">p. {equation.page}</span>
        </button>
        <p className="my-3 text-outline font-serif text-subtle leading-relaxed line-clamp-3">{equation.text.replaceAll("\n", " ")}</p>
        <button onClick={()=>onExplain(equation)} disabled={busy} aria-label={`${equation.label} 설명 보기`} className="flex w-full items-center gap-1.5 border-t border-border pt-[9px] text-primary text-[11px] disabled:opacity-50">
          <Sparkles size={13} />수식 설명
        </button>
      </div>
    ))}
  </nav>;
}
