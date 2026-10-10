import type { PageSnapshot, PaperAnalysis } from "./pdf-analysis";

export type PdfAnalysis = {
  page: (input: PageSnapshot) => Promise<boolean>;
  visuals: (number: number, geometry: Float64Array) => Promise<void>;
  finish: () => Promise<PaperAnalysis>;
  dispose: () => void;
};

export type AnalysisTask =
  | { type: "page"; input: PageSnapshot }
  | { type: "visuals"; number: number; geometry: Float64Array }
  | { type: "finish" };
export type AnalysisRequest = AnalysisTask & { id: number };
export type AnalysisResponse =
  | { id: number; result: boolean | PaperAnalysis | undefined }
  | { id: number; error: string };
