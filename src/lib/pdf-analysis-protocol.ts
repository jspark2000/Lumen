import type { PageData } from "./types";
import type { PageSnapshot, PaperAnalysis } from "./pdf-analysis";

export type PdfAnalysis = {
  page: (input: PageSnapshot) => Promise<boolean>;
  visuals: (number: number, geometry: Float64Array) => Promise<void>;
  preview?: (number: number) => Promise<PageData>;
  finish: () => Promise<PaperAnalysis>;
  dispose: () => void;
};

export type AnalysisTask =
  | { type: "page"; input: PageSnapshot }
  | { type: "visuals"; number: number; geometry: Float64Array }
  | { type: "preview"; number: number }
  | { type: "finish" };
export type AnalysisRequest = AnalysisTask & { id: number };
export type AnalysisResponse =
  | { id: number; result: boolean | PaperAnalysis | PageData | undefined }
  | { id: number; error: string };
