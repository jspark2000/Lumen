import type { RequestPrompt } from "./ai-prompts";
export type Rect = { x: number; y: number; width: number; height: number };
export type Figure = {
  id: string;
  kind: "figure" | "table";
  label: string;
  caption: string;
  page: number;
  y: number;
  rect?: Rect;
  captionRect?: Rect;
};
export type Equation = {
  id: string;
  kind: "equation";
  label: string;
  number?: string;
  text: string;
  page: number;
  rect: Rect;
};
export type OutlineItem = { title: string; page: number; level: number };
export type PageLayout = {
  content: Rect;
  columns: 1 | 2;
  hasTitle: boolean;
};
export type PageData = {
  number: number;
  text: string;
  translationText?: string;
  width: number;
  height: number;
  figures: Figure[];
  equations?: Equation[];
  layout?: PageLayout;
};
export type PaperData = {
  title: string;
  complete?: boolean;
  pages: PageData[];
  outline: OutlineItem[];
};
export type PaperSource = {
  id: string;
  name: string;
  title?: string;
  file: string | { data: Uint8Array };
  size?: number;
};
export type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  page: number;
  error?: boolean;
  errorMessage?: string;
  incomplete?: boolean;
};
export type Note = {
  id: string;
  text: string;
  quote?: string;
  page: number;
  createdAt: number;
};
export type RequestMode = "chat" | "explain" | "translate" | "figure" | "summary" | "brief-summary";
export type TranslationBoundaryContext = {
  previousPage?: { page: number; text: string };
  nextPage?: { page: number; text: string };
};
export type TranslationVisual = Pick<Figure, "id" | "label" | "caption"> & {
  captionPosition?: "before" | "after";
};
export type AIRequest = {
  prompt?: RequestPrompt;
  mode: RequestMode;
  title: string;
  page: number;
  pageText: string;
  context: string;
  // Passed only to the localhost server; never embedded in the model prompt.
  retrievalDocumentId?: string;
  retrievalSource?: { pages: { number: number; text: string }[]; outline: OutlineItem[] };
  translationContext?: TranslationBoundaryContext;
  translationVisuals?: TranslationVisual[];
  selection?: string;
  question?: string;
  image?: string;
  history?: { role: "user" | "assistant"; text: string }[];
  model?: string;
  reasoning?: ReasoningEffort;
  fastMode?: boolean;
};
export type ReasoningEffort = "low" | "medium" | "high" | "xhigh" | "max";
export type CodexModel = {
  id: string;
  name: string;
  efforts: ReasoningEffort[];
  variants?: Partial<Record<ReasoningEffort, string>>;
};
export type CodexStatus = {
  installed: boolean;
  authenticated: boolean;
  version?: string;
  model?: string;
  message: string;
};
export type SavedPaper = {
  id: string;
  name: string;
  title: string;
  blob: Blob;
  updatedAt: number;
  size: number;
};
export type PaperMetadata = Omit<SavedPaper, "blob">;
