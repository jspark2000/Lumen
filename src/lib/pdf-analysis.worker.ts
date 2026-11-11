import { PdfAnalysisSession } from "./pdf-analysis";
import type { AnalysisRequest, AnalysisResponse } from "./pdf-analysis-protocol";

const analysis = new PdfAnalysisSession();
// Keep worker types local instead of adding conflicting DOM/WebWorker globals.
const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<AnalysisRequest>) => void;
  postMessage: (message: AnalysisResponse) => void;
};
scope.onmessage = ({ data }) => {
  try {
    const result = data.type === "page"
      ? analysis.page(data.input)
      : data.type === "visuals"
        ? analysis.visuals(data.number, data.geometry)
        : data.type === "preview" ? analysis.getPage(data.number).data : analysis.finish();
    scope.postMessage({ id: data.id, result });
  } catch (error) {
    scope.postMessage({
      id: data.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
