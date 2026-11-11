"use client";
import { cn } from "@/lib/utils";
import { useState } from "react";
import {
  ArrowRight,
  Check,
  FileText,
  Library,
  Search,
  Upload,
} from "lucide-react";
import type { PaperMetadata } from "@/lib/types";
import type { ZoteroPdf } from "@/lib/zotero-types";
import type { MendeleyReference } from "@/lib/mendeley-types";
import Modal from "./modal";
import dynamic from "next/dynamic";
const ZoteroLibrary = dynamic(() => import("./zotero-library"));
const MendeleyLibrary = dynamic(() => import("./mendeley-library"));
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

export default function LibraryDialog({
  papers,
  activeId,
  onClose,
  onUpload,
  onDemo,
  onLocal,
  onZotero,
  onMendeley,
}: {
  papers: PaperMetadata[];
  activeId: string;
  onClose: () => void;
  onUpload: () => void;
  onDemo: () => void;
  onLocal: (paper: PaperMetadata) => void;
  onZotero: (pdf: ZoteroPdf, signal: AbortSignal) => Promise<void>;
  onMendeley: (document: MendeleyReference, signal: AbortSignal) => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("local");
  return (
    <Modal
      title="라이브러리"
      onClose={onClose}
      className={cn("library-modal", source === "local" ? "w-142.5" : "w-180")}
      icon={<Library size={22} />}
    >
      <div className="library-body p-[23px] overflow-auto">
        <Tabs
          value={source}
          onValueChange={setSource}
          className="library-sources gap-4"
        >
          <TabsList
            className={cn(
              "library-tabs w-full bg-reader",
              "[&_[data-slot='tabs-trigger']]:text-[12px] [&_[data-slot='tabs-trigger']]:text-subtle",
              "[&_[data-state='active']]:bg-background [&_[data-state='active']]:text-foreground",
            )}
            aria-label="라이브러리 출처"
          >
            <TabsTrigger value="local">로컬</TabsTrigger>
            <TabsTrigger value="zotero">Zotero</TabsTrigger>
            <TabsTrigger value="mendeley">Mendeley</TabsTrigger>
          </TabsList>
          <TabsContent value="local">
            <div
              className={cn(
                "library-search flex gap-[9px] items-center py-[11px] px-3 text-muted-foreground border border-solid border-border rounded-[6px] mb-4.5",
                "[&_input]:flex-1 [&_input]:border-0 [&_input]:bg-transparent [&_input]:text-[12px] [&_input]:min-w-0",
              )}
            >
              <Search size={17} />
              <input
                aria-label="라이브러리 검색"
                placeholder="논문 제목으로 검색…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <button
              className={cn(
                "upload-zone flex items-center justify-center p-3 w-full border border-solid border-border rounded-[7px] bg-background text-subtle gap-2 mb-4",
                "[&:hover]:bg-accent",
                "[&_strong]:text-[12px] [&_strong]:font-medium [&_strong]:text-muted-foreground",
                "dark:bg-[#2c2c2c] dark:border-[#3a3a3a]",
              )}
              title="PDF 파일 선택 · 최대 100MB"
              onClick={onUpload}
            >
              <Upload size={18} />
              <strong>PDF 추가</strong>
            </button>
            {(!search ||
              "Attention Is All You Need"
                .toLowerCase()
                .includes(search.toLowerCase())) && (
              <button
                className={cn(
                  "library-paper border-0 flex w-full gap-[13px] items-center py-3.5 px-2.5 text-left border-b-1 border-solid border-b-border rounded-[5px]",
                  "[&:hover]:bg-accent",
                  "[&_>_span:nth-child(2)]:min-w-0",
                  "[&_strong]:block [&_strong]:text-foreground [&_strong]:text-[12px] [&_strong]:font-medium [&_strong]:text-ellipsis [&_strong]:overflow-hidden [&_strong]:whitespace-nowrap [&_strong]:max-w-95",
                  "[&_>_svg]:ml-auto [&_>_svg]:text-muted-foreground",
                  "mobile:[&_strong]:max-w-[235px]",
                )}
                title="Vaswani et al. · 2017 · 예제 논문"
                onClick={onDemo}
              >
                <span className="library-file-icon w-7 h-7 grid place-items-center text-muted-foreground">
                  <FileText size={21} />
                </span>
                <span>
                  <strong>Attention Is All You Need</strong>
                </span>
                {activeId === "demo-attention" ? (
                  <Check size={17} />
                ) : (
                  <ArrowRight size={17} />
                )}
              </button>
            )}
            {papers
              .filter((paper) =>
                `${paper.title} ${paper.name}`
                  .toLowerCase()
                  .includes(search.toLowerCase()),
              )
              .map((paper) => (
                <button
                  className={cn(
                    "library-paper border-0 flex w-full gap-[13px] items-center py-3.5 px-2.5 text-left border-b-1 border-solid border-b-border rounded-[5px]",
                    "[&:hover]:bg-accent",
                    "[&_>_span:nth-child(2)]:min-w-0",
                    "[&_strong]:block [&_strong]:text-foreground [&_strong]:text-[12px] [&_strong]:font-medium [&_strong]:text-ellipsis [&_strong]:overflow-hidden [&_strong]:whitespace-nowrap [&_strong]:max-w-95",
                    "[&_>_svg]:ml-auto [&_>_svg]:text-muted-foreground",
                    "mobile:[&_strong]:max-w-[235px]",
                  )}
                  key={paper.id}
                  title={`${paper.name} · ${(paper.size / 1024 / 1024).toFixed(1)} MB · ${new Date(paper.updatedAt).toLocaleDateString("ko-KR")}`}
                  onClick={() => onLocal(paper)}
                >
                  <span className="library-file-icon w-7 h-7 grid place-items-center text-muted-foreground">
                    <FileText size={21} />
                  </span>
                  <span>
                    <strong>{paper.title}</strong>
                  </span>
                  {activeId === paper.id ? (
                    <Check size={17} />
                  ) : (
                    <ArrowRight size={17} />
                  )}
                </button>
              ))}
          </TabsContent>
          <TabsContent value="zotero">
            <ZoteroLibrary activeId={activeId} onOpen={onZotero} />
          </TabsContent>
          <TabsContent value="mendeley">
            <MendeleyLibrary activeId={activeId} onOpen={onMendeley} />
          </TabsContent>
        </Tabs>
      </div>
    </Modal>
  );
}
