import type { AIRequest, PaperData } from "./types";
import { estimateTextTokens } from "./ai-context";

export const CHAT_CONTEXT_LIMITS = { tokens: 5000, chars: 20000, inputTokens: 8000 };
type Chunk = {
  id: number;
  page: number;
  section: number;
  text: string;
  terms: Map<string, number>;
  length: number;
};
type Section = { title: string; level: number; chunks: number[] };
type Index = {
  chunks: Chunk[];
  sections: Section[];
  postings: Map<string, number[]>;
  averageLength: number;
  abbreviations: Map<string, string[]>;
};
const indexes = new WeakMap<PaperData, Index>();
const stopWords = new Set((
  "a an and are as at be been but by can could do does for from had has have how i in is it its may of on or our paper please show that the their these they this those to using was we were what when where which who why will with would you your about explain tell more detail detailed use used help helpful useful " +
  "이 그 저 것 뭐 뭐야 무엇 어떻게 왜 대해 대한 알려줘 설명 설명해 설명해줘 해줘 해주세요 논문 여기 그러면 그럼 그리고"
).split(" "));

// These expand common paper-reader vocabulary, not arbitrary Korean translation.
const aliases: [RegExp, string][] = [
  [/학습\s*률|learning\s*rate|\blr\b/iu, "learning rate warmup schedule optimizer"],
  [/학습(?!\s*률)|훈련|train/iu, "training train"],
  [/최적화|옵티마이저|optim/iu, "optimizer optimization adam"],
  [/배치|batch/iu, "batch batching"],
  [/데이터\s*셋|데이터|dataset/iu, "data dataset corpus"],
  [/어텐션|어텐셜|주의\s*집중|attention/iu, "attention"],
  [/셀프|자기\s*(?:주의|어텐션)|self.attention/iu, "self attention"],
  [/멀티\s*헤드|다중\s*헤드|multi.head/iu, "multi head attention"],
  [/인코더|encoder/iu, "encoder encoding"],
  [/디코더|decoder/iu, "decoder decoding"],
  [/임베딩|embedding/iu, "embedding embeddings"],
  [/위치|포지셔널|positional/iu, "positional position encoding"],
  [/정규화|regulari[sz]|normali[sz]/iu, "normalization regularization"],
  [/드롭\s*아웃|dropout/iu, "dropout regularization"],
  [/잔차|residual/iu, "residual connection"],
  [/피드\s*포워드|feed.forward/iu, "feed forward network"],
  [/손실|loss/iu, "loss objective"],
  [/파라미터|매개\s*변수|parameter/iu, "parameter hyperparameter weight"],
  [/가중치|weight/iu, "weight"],
  [/층|레이어|layer/iu, "layer stack"],
  [/수식|공식|equation|formula/iu, "equation formula"],
  [/복잡도|complexity/iu, "complexity computational"],
  [/메모리|memory/iu, "memory"],
  [/병렬|parallel/iu, "parallel parallelization"],
  [/속도|효율|비용|speed|efficien|cost/iu, "speed efficiency computation cost"],
  [/성능|정확도|performance|accuracy/iu, "performance accuracy bleu score"],
  [/실험|experiment/iu, "experiment evaluation"],
  [/결과|result/iu, "result evaluation"],
  [/한계|제약|limitation/iu, "limitation discussion future"],
  [/기여|핵심|contribution/iu, "contribution propose novel"],
  [/방법|구조|아키텍처|method|architecture/iu, "method approach architecture"],
  [/비교|차이|compare|comparison|differ/iu, "comparison compare baseline recurrent convolution"],
  [/번역|translation/iu, "translation"],
  [/순환|\brnn\b|recurrent/iu, "recurrent rnn recurrence"],
  [/합성곱|\bcnn\b|convolution/iu, "convolution cnn"],
  [/참고\s*문헌|인용|references?|bibliograph|citation/iu, "reference bibliography cited"],
  [/저자|authors?/iu, "author authors"],
];

function normalize(text: string): string {
  return text.replace(/-\s*\n\s*/gu, "").toLowerCase().replace(/\s+/gu, " ").trim();
}

function terms(text: string): Map<string, number> {
  const result = new Map<string, number>();
  // Split English terms from attached Korean particles (e.g. RFC의, encoding은).
  for (let word of normalize(text).match(/[a-z\d]+|[가-힣]+|[\p{L}\p{N}]+/gu) || []) {
    if (/^[가-힣]+$/u.test(word)) {
      const stem = word.replace(/(?:으로부터|에서는|에서도|에서|으로|와의|과의|에게|에는|보다|처럼|까지|부터|은|는|이|가|을|를|의|와|과|도)$/u, "");
      if (stem.length >= 2) word = stem;
    }
    if (word.length < 2 || stopWords.has(word)) continue;
    if (/^[a-z]+$/u.test(word)) {
      if (word.length > 5 && word.endsWith("ing")) word = word.slice(0, -3);
      else if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) word = word.slice(0, -1);
    }
    result.set(word, (result.get(word) || 0) + 1);
  }
  return result;
}

function getIndex(data: PaperData): Index {
  const cached = indexes.get(data);
  if (cached) return cached;
  const chunks: Chunk[] = [];
  const sections: Section[] = [{ title: "", level: 0, chunks: [] }];
  const postings = new Map<string, number[]>();
  const abbreviations = new Map<string, string[]>();
  const headingsByPage = new Map<number, Map<string, PaperData["outline"][number]>>();
  for (const heading of data.outline) {
    const headings = headingsByPage.get(heading.page) || new Map();
    headings.set(normalize(heading.title), heading);
    headingsByPage.set(heading.page, headings);
  }
  let section = 0;
  let pending = "";
  let page = 1;
  const add = () => {
    const text = pending.trim();
    pending = "";
    if (!text) return;
    const counts = terms(text);
    const chunk = {
      id: chunks.length, page, section, text, terms: counts,
      length: [...counts.values()].reduce((sum, count) => sum + count, 0),
    };
    sections[section].chunks.push(chunk.id);
    chunks.push(chunk);
    for (const word of counts.keys()) {
      const ids = postings.get(word) || [];
      ids.push(chunk.id);
      postings.set(word, ids);
    }
  };
  for (const source of data.pages) {
    // Learn only abbreviations whose initials agree with a nearby definition.
    // Keep multiple definitions: the same acronym can be ambiguous within a paper.
    for (const match of source.text.matchAll(/((?:[A-Za-z][A-Za-z-]*[ \t\n]+){2,10})\(([A-Z][A-Z\d]{1,9})\)/gu)) {
      const words = match[1].trim().split(/\s+/u);
      const acronym = match[2].toLowerCase();
      for (let start = words.length - 2; start >= 0; start--) {
        const expansion = words.slice(start);
        if (expansion.map((word) => word[0]).join("").toLowerCase() !== acronym) continue;
        const key = [...terms(acronym).keys()][0];
        abbreviations.set(key, [...new Set([...(abbreviations.get(key) || []), ...terms(expansion.join(" ")).keys()])]);
        break;
      }
    }
    page = source.number;
    const headings = headingsByPage.get(page);
    const pageStart = chunks.length;
    let sawHeading = false;
    for (const line of source.text.split("\n")) {
      const value = normalize(line);
      const outline = headings?.get(value);
      const inferred = /^(?:abstract|초록|references|bibliography|참고\s*문헌|conclusion|conclusions|결론|appendix|appendices|supplementary\s+(?:material|results)|attention\s+visualizations?)$/iu.test(value) ||
        /^\d+(?:\.\d+)*[.)]?\s+[A-Z][^.!?]{2,100}$/u.test(line.trim());
      if (outline || inferred) {
        add();
        sections.push({
          title: line.trim(),
          level: outline?.level ?? ((/^\d+(?:\.\d+)*/u.exec(value)?.[0].match(/\./gu) || []).length),
          chunks: [],
        });
        section = sections.length - 1;
        sawHeading = true;
      }
      if (!value && pending.length >= 200) add();
      let remainder = line;
      while (pending.length + remainder.length + 1 > 1400) {
        const available = 1400 - pending.length - 1;
        if (available < 200) { add(); continue; }
        let end = remainder.lastIndexOf(" ", available);
        if (end < available / 2) end = available;
        pending += (pending ? "\n" : "") + remainder.slice(0, end);
        add();
        remainder = remainder.slice(end);
      }
      pending += (pending ? "\n" : "") + remainder;
      if (pending.length >= 800 && /[.!?。]\s*$/u.test(line)) add();
    }
    add();
    // Use bookmarks as a fallback only after looking for visible headings.
    const fallback = headings?.values().next().value;
    if (!sawHeading && fallback) {
      sections[section].chunks = sections[section].chunks.filter((id) => id < pageStart);
      sections.push({ title: fallback.title, level: fallback.level, chunks: [] });
      section = sections.length - 1;
      for (const chunk of chunks.slice(pageStart)) {
        chunk.section = section;
        sections[section].chunks.push(chunk.id);
      }
    }
  }
  const index = {
    chunks, sections, postings, abbreviations,
    averageLength: Math.max(1, chunks.reduce((sum, chunk) => sum + chunk.length, 0) / Math.max(chunks.length, 1)),
  };
  indexes.set(data, index);
  return index;
}

function queryTerms(text: string, index: Index): Map<string, number> {
  const expanded = new Map([...terms(text).keys()].map((word) => [word, 2]));
  for (const word of [...expanded.keys()]) {
    for (const definition of index.abbreviations.get(word) || [])
      expanded.set(definition, Math.max(expanded.get(definition) || 0, 1.2));
  }
  for (const [pattern, words] of aliases) {
    if (!pattern.test(text)) continue;
    for (const word of terms(words).keys()) expanded.set(word, Math.max(expanded.get(word) || 0, 0.8));
  }
  return expanded;
}

function scores(index: Index, query: Map<string, number>): Map<number, number> {
  const result = new Map<number, number>();
  for (const [word, weight] of query) {
    const matches = index.postings.get(word);
    if (!matches) continue;
    const idf = Math.log(1 + (index.chunks.length - matches.length + 0.5) / (matches.length + 0.5));
    for (const id of matches) {
      const chunk = index.chunks[id];
      const frequency = chunk.terms.get(word)!;
      const score = weight * idf * frequency * 2.2 / (frequency + 1.2 * (0.25 + 0.75 * chunk.length / index.averageLength));
      result.set(id, (result.get(id) || 0) + score);
    }
  }
  return result;
}

function spread(ids: number[], count: number): number[] {
  if (ids.length <= count) return ids;
  return Array.from({ length: count }, (_, i) => ids[Math.round(i * (ids.length - 1) / (count - 1))]);
}

function overviewQuestion(question: string): boolean {
  if (/전체|전반|overview|\b(?:whole|entire)\b|실험\s*결과.*한계/iu.test(question)) return true;
  // "Summarize the paper's learning rate" is still a focused topic question.
  if (aliases.slice(0, 28).some(([pattern]) => pattern.test(question))) return false;
  return /논문.*(?:요약|핵심|개요|다루)|^(?:이\s*)?논문(?:을|은|에\s*대해)?\s*(?:쉽게\s*)?설명|핵심\s*(?:요약|기여|아이디어)|주요\s*방법론|summari[sz]e\s+(?:(?:this|the)\s+)?(?:paper|article)|summary.*(?:paper|article)|main\s+contributions?|what.*(?:paper|article)\s+about/iu.test(question) ||
    /^(?:요약(?:해\s*줘|해\s*주세요)?|summary|summari[sz]e(?:\s+it)?)[.!?]?$/iu.test(question.trim());
}

function clipped(text: string, tokens: number, chars: number, query: Map<string, number>): string {
  const marker = "\n[excerpt truncated]";
  if (text.length <= chars && estimateTextTokens(text) <= tokens) return text;
  // Center a shortened excerpt on its strongest query match instead of losing
  // answers near the end of a dense Korean paragraph. Reserve both cut markers.
  let focus = 0;
  let strongest = 0;
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const weight = [...terms(match[0]).keys()].reduce((sum, word) => sum + (query.get(word) || 0), 0);
    if (weight > strongest) { strongest = weight; focus = match.index; }
  }
  let start = focus;
  let before = 0;
  while (start > 0 && before < (tokens - 2 * estimateTextTokens(marker)) / 3 && focus - start < chars / 3) {
    start--;
    before += text.charCodeAt(start) <= 0xff ? 0.25 : 1;
  }
  // Avoid splitting words or surrogate pairs at the leading boundary.
  if (start > 0) {
    const boundary = text.indexOf(" ", start);
    if (boundary >= 0 && boundary < focus) start = boundary + 1;
    if (/[\uDC00-\uDFFF]/u.test(text[start])) start++;
  }
  const leading = start > 0 ? "[excerpt truncated]\n" : "";
  let used = estimateTextTokens(marker);
  used += estimateTextTokens(leading);
  let end = 0;
  for (const char of text.slice(start)) {
    used += char.codePointAt(0)! <= 0xff ? 0.25 : 1;
    if (Math.ceil(used) > tokens || leading.length + end + char.length + marker.length > chars) break;
    end += char.length;
  }
  return end ? leading + text.slice(start, start + end).trimEnd() + (start + end < text.length ? marker : "") : "";
}

const referenceTitle = /^(?:\d+(?:\.\d+)*[.)]?\s+)?(?:references|bibliography|참고\s*문헌)\s*$/iu;

function diverseAnchors(index: Index, ranked: number[], query: Map<string, number>): number[] {
  const selected: number[] = [];
  const remaining = new Set(ranked);
  const covered = new Map<string, number>();
  const perPage = new Map<number, number>();
  const seen = new Set<string>();
  const fingerprints = new Map(ranked.map((id) => [id, normalize(index.chunks[id].text)]));
  while (selected.length < 8 && remaining.size) {
    // Re-score after each choice so an already covered topic cannot consume all
    // slots in a comparison. BM25 still rewards rare, discriminative matches.
    const weights = new Map([...query].map(([word, weight]) => [word, weight / (1 + 3 * (covered.get(word) || 0))]));
    const rescored = scores(index, weights);
    for (const id of remaining) {
      if ((perPage.get(index.chunks[id].page) || 0) >= 3 || seen.has(fingerprints.get(id)!)) remaining.delete(id);
    }
    if (!remaining.size) break;
    const next = [...remaining].sort((a, b) => (rescored.get(b) || 0) - (rescored.get(a) || 0) || a - b)[0];
    remaining.delete(next);
    const chunk = index.chunks[next];
    selected.push(next);
    seen.add(fingerprints.get(next)!);
    perPage.set(chunk.page, (perPage.get(chunk.page) || 0) + 1);
    for (const word of chunk.terms.keys()) if (query.has(word)) covered.set(word, (covered.get(word) || 0) + 1);
  }
  return selected;
}

export function buildContext(
  data: PaperData,
  currentPage: number,
  question = "",
  history: NonNullable<AIRequest["history"]> = [],
  options: { tokens?: number; chunkIds?: boolean } = {},
): string {
  const index = getIndex(data);
  if (!index.chunks.length) return "";
  const isReference = (chunk: Chunk) => referenceTitle.test(index.sections[chunk.section].title);
  const includeReferences = /참고\s*문헌|인용|저자|references?|bibliograph|cit(?:e|ation)|authors?/iu.test(question);
  const primary = queryTerms(question, index);
  const query = new Map(primary);
  // Only dependent follow-ups inherit a topic. A fresh named question should
  // not keep retrieving the previous topic just because history is available.
  const previousUser = history.findLast((message) => message.role === "user");
  const previousAnswer = history.findLast((message) => message.role === "assistant");
  const namedTerms = [...terms(question).keys()].filter((word) => index.postings.has(word));
  const previousTerms = queryTerms(previousUser?.text || "", index);
  const sharedTerms = namedTerms.filter((word) => previousTerms.has(word));
  const followup = /그럼|그러면|그렇|그렇게|그것|이것|거기|앞서|방금|더\s*(?:자세|설명)|\b(?:it|that|those|they|elaborate|why so)\b/iu.test(question) &&
    (!namedTerms.length || sharedTerms.length / namedTerms.length >= 0.5);
  for (const [text, weight] of [[previousUser?.text || "", 0.35], [previousAnswer?.text.slice(0, 600) || "", 0.1]] as const) {
    if (followup) for (const [word, value] of queryTerms(text, index)) query.set(word, (query.get(word) || 0) + value * weight);
  }
  const rankedScores = scores(index, query);
  const ranked = [...rankedScores.keys()].filter((id) => includeReferences || !isReference(index.chunks[id]))
    .sort((a, b) => rankedScores.get(b)! - rankedScores.get(a)! || a - b);
  const matchedWeight = [...primary].reduce((sum, [word, weight]) => sum + (index.postings.has(word) ? weight : 0), 0);
  const totalWeight = [...primary.values()].reduce((sum, weight) => sum + weight, 0);
  const weak = !ranked.length || (totalWeight > 0 && matchedWeight / totalWeight < 0.25);
  const currentPageQuestion = /이\s*페이지|현재\s*페이지|지금\s*(?:페이지|쪽)|\b(?:this|current)\s+page\b/iu.test(question);
  const overview = !currentPageQuestion && overviewQuestion(question);
  const coverage = index.sections.flatMap((section) => section.level === 0 && section.chunks.length &&
    section.title && !referenceTitle.test(section.title) ? [section.chunks[0]] : []);
  const mainChunks = index.chunks.filter((chunk) => !isReference(chunk));
  const fallback = spread(mainChunks.map((chunk) => chunk.id), 8);
  const selected = new Map<number, string>();
  let tokens = Math.max(512, Math.min(options.tokens ?? CHAT_CONTEXT_LIMITS.tokens,
    CHAT_CONTEXT_LIMITS.inputTokens - 1000 - estimateTextTokens(question) - estimateTextTokens(JSON.stringify(history))));
  let chars = CHAT_CONTEXT_LIMITS.chars;
  const header = overview ? "Paper excerpts sampled across sections (partial source)." :
    weak ? "Paper excerpts with limited keyword matches (partial source)." :
      "Relevant paper excerpts (partial source).";
  tokens -= estimateTextTokens(header + "\n\n");
  chars -= header.length + 2;
  const add = (id: number, tokenCap = 600) => {
    if (selected.has(id) || tokens < 40 || chars < 80) return;
    const chunk = index.chunks[id];
    const section = index.sections[chunk.section].title;
    const prefix = `${options.chunkIds ? `[chunk ${id}] ` : ""}[p. ${chunk.page}]${section ? ` ${section.slice(0, 100)}` : ""}\n`;
    const text = clipped(chunk.text, Math.min(tokenCap, tokens) - estimateTextTokens(prefix) - 1, chars - prefix.length - 2, query);
    if (!text) return;
    selected.set(id, prefix + text);
    tokens -= estimateTextTokens(prefix + text + "\n\n");
    chars -= prefix.length + text.length + 2;
  };
  const explicitPages = new Set<number>();
  if (currentPageQuestion) explicitPages.add(currentPage);
  for (const match of question.matchAll(/(?:\b(?:page|p\.?)\s*(\d+)|(\d+)\s*페이지)/giu))
    explicitPages.add(Number(match[1] || match[2]));
  for (const page of explicitPages) {
    const pageChunks = index.chunks.filter((item) => item.page === page);
    for (const id of ranked.filter((id) => index.chunks[id].page === page).slice(0, 4)) add(id);
    const representatives = spread(pageChunks.map((chunk) => chunk.id), 10);
    const allowance = Math.max(80, Math.min(600, Math.floor(tokens / Math.max(1, representatives.length * explicitPages.size))));
    for (const id of representatives) add(id, allowance);
  }
  if (/저자|authors?/iu.test(question)) {
    for (const chunk of index.chunks.filter((item) => item.page === data.pages[0]?.number).slice(0, 2))
      add(chunk.id, 400);
  }
  if (overview) {
    const representatives = spread(coverage.length ? coverage : fallback, 10);
    const allowance = Math.max(80, Math.min(600, Math.floor(tokens / Math.max(1, representatives.length))));
    for (const id of representatives) add(id, allowance);
  } else {
    // Retrieve anchors first so their neighbors cannot crowd out other evidence.
    const anchors = diverseAnchors(index, ranked, query);
    for (const id of anchors) add(id);
    const abstract = index.sections.find((section) => /^(?:abstract|초록)$/iu.test(section.title));
    if (abstract?.chunks.length) add(abstract.chunks[0], 350);
    if (weak && !explicitPages.size) {
      for (const id of spread(coverage.length ? coverage : fallback, 8)) add(id, 300);
    }
    const current = index.chunks.find((chunk) => chunk.page === currentPage && !isReference(chunk) && index.sections[chunk.section].title) ||
      index.chunks.find((chunk) => chunk.page === currentPage && !isReference(chunk));
    if (current) add(current.id, 350);
    for (const id of anchors) {
      for (const neighbor of [id - 1, id + 1]) {
        const chunk = index.chunks[neighbor];
        if (chunk && chunk.section === index.chunks[id].section && Math.abs(chunk.page - index.chunks[id].page) <= 1)
          add(neighbor, 400);
      }
    }
  }
  if (overview) {
    for (const id of ranked.filter((id) => !isReference(index.chunks[id])).slice(0, 12)) add(id);
  }
  if (!selected.size) add(index.chunks[0].id);
  return header + "\n\n" + [...selected].sort(([a], [b]) => a - b).map(([, text]) => text).join("\n\n");
}

/** Stable within this document snapshot; source text stays in the local process. */
export function paperChunks(data: PaperData) {
  const index = getIndex(data);
  return index.chunks.map((chunk) => ({
    id: chunk.id, page: chunk.page, section: index.sections[chunk.section].title,
    text: chunk.text,
    neighbors: [chunk.id - 1, chunk.id + 1].filter((id) => index.chunks[id]?.section === chunk.section),
  }));
}

export function searchPaperChunks(data: PaperData, question: string): number[] {
  const index = getIndex(data);
  const ranked = scores(index, queryTerms(question, index));
  const references = /참고\s*문헌|인용|references?|bibliograph|cit(?:e|ation)/iu.test(question);
  return [...ranked.keys()]
    .filter((id) => references || !referenceTitle.test(index.sections[index.chunks[id].section].title))
    .sort((a, b) => ranked.get(b)! - ranked.get(a)! || a - b);
}
