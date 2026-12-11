"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Loader2,
  X,
} from "lucide-react";
import {
  ApiClientError,
  fetchDocumentDetails,
  getDocumentFileUrl,
} from "@/lib/api";
import type { DocumentDetailsResponse, MessageCitation } from "@/types";

interface DocumentPageModalProps {
  citation: MessageCitation;
  onClose: () => void;
}

export function DocumentPageModal({
  citation,
  onClose,
}: DocumentPageModalProps) {
  const [details, setDetails] = useState<DocumentDetailsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(citation.pageNumber);

  useEffect(() => {
    let cancelled = false;

    fetchDocumentDetails(citation.documentId)
      .then((data) => {
        if (!cancelled) {
          setDetails(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Unable to load cited document page."
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [citation.documentId]);

  const totalPages = details?.document.pageCount ?? citation.pageNumber;
  const pageChunks =
    details?.chunks.filter((chunk) => chunk.pageNumber === currentPage) ?? [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cited-doc-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-600 ring-1 ring-violet-200/70">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3
                id="cited-doc-modal-title"
                className="truncate text-sm font-semibold text-slate-900 sm:text-base"
              >
                {citation.documentName}
              </h3>
              <p className="text-xs text-slate-500">
                Cited Page {citation.pageNumber} · Viewing Page {currentPage} of{" "}
                {totalPages}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <a
              href={getDocumentFileUrl(citation.documentId, currentPage)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
            >
              Open PDF
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close citation viewer"
              className="rounded-xl p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="border-b border-slate-200 bg-violet-50/70 px-5 py-3.5">
          <p className="text-[11px] font-semibold tracking-wider text-violet-700 uppercase">
            Cited Excerpt (Page {citation.pageNumber})
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-700 sm:text-sm">
            {citation.excerpt}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
              Loading page content...
            </div>
          ) : error ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : pageChunks.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              No extracted text chunks available on page {currentPage}.
            </p>
          ) : (
            <div className="space-y-3">
              {pageChunks.map((chunk) => {
                const isCitedChunk =
                  currentPage === citation.pageNumber &&
                  chunk.chunkIndex === citation.chunkIndex;

                return (
                  <div
                    key={chunk.id}
                    className={`rounded-xl border p-4 text-sm leading-relaxed ${
                      isCitedChunk
                        ? "border-violet-300 bg-violet-50/50 ring-1 ring-violet-500/20"
                        : "border-slate-200 bg-slate-50/60"
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">
                        Page {chunk.pageNumber} · Chunk #{chunk.chunkIndex + 1}
                      </span>
                      {isCitedChunk ? (
                        <span className="rounded-full bg-violet-100 px-2.5 py-0.5 font-medium text-violet-700">
                          Cited Source
                        </span>
                      ) : null}
                    </div>
                    <p className="whitespace-pre-wrap text-slate-800">
                      {chunk.text}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={currentPage <= 1 || loading}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:opacity-50"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Previous Page
          </button>

          <span className="text-xs font-medium text-slate-600">
            Page {currentPage} of {totalPages}
          </span>

          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={currentPage >= totalPages || loading}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:opacity-50"
          >
            Next Page
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
