"use client";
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
import Modal from "./modal";
import ZoteroLibrary from "./zotero-library";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

export default function LibraryDialog({
  papers,
  activeId,
  onClose,
  onUpload,
  onDemo,
  onLocal,
  onZotero,
}: {
  papers: PaperMetadata[];
  activeId: string;
  onClose: () => void;
  onUpload: () => void;
  onDemo: () => void;
  onLocal: (paper: PaperMetadata) => void;
  onZotero: (pdf: ZoteroPdf, signal: AbortSignal) => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  return (
    <Modal
      title="라이브러리"
      onClose={onClose}
      className="library-modal"
      icon={<Library size={22} />}
    >
      <div className="library-body">
        <Tabs defaultValue="local" className="library-sources">
          <TabsList className="library-tabs" aria-label="라이브러리 출처">
            <TabsTrigger value="local">로컬</TabsTrigger>
            <TabsTrigger value="zotero">Zotero</TabsTrigger>
          </TabsList>
          <TabsContent value="local">
            <div className="library-search">
              <Search size={17} />
              <input
                aria-label="라이브러리 검색"
                placeholder="논문 제목으로 검색…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <button
              className="upload-zone"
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
                className="library-paper"
                title="Vaswani et al. · 2017 · 예제 논문"
                onClick={onDemo}
              >
                <span className="library-file-icon">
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
                  className="library-paper"
                  key={paper.id}
                  title={`${paper.name} · ${(paper.size / 1024 / 1024).toFixed(1)} MB · ${new Date(paper.updatedAt).toLocaleDateString("ko-KR")}`}
                  onClick={() => onLocal(paper)}
                >
                  <span className="library-file-icon">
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
        </Tabs>
      </div>
    </Modal>
  );
}
