"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  FileText,
  FileUp,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  ApiClientError,
  deleteDocument,
  fetchDocumentDetails,
  fetchDocuments,
  getDocumentFileUrl,
  syncDocumentEmbeddings,
  uploadDocument,
} from "@/lib/api";
import type { DocumentDetailsResponse, DocumentItem } from "@/types";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getStatusVariant(
  status: DocumentItem["status"]
): "success" | "warning" | "error" {
  switch (status) {
    case "ready":
      return "success";
    case "processing":
    case "deleting":
      return "warning";
    case "failed":
      return "error";
  }
}

interface DocumentWorkspaceProps {
  onDocumentsChange?: (documents: DocumentItem[]) => void;
  onStartChat?: () => void;
}

export function DocumentWorkspace({
  onDocumentsChange,
  onStartChat,
}: DocumentWorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<DocumentItem | null>(null);

  const [docPendingDelete, setDocPendingDelete] = useState<DocumentItem | null>(
    null
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const [selectedDetails, setSelectedDetails] =
    useState<DocumentDetailsResponse | null>(null);
  const [detailsLoadingId, setDetailsLoadingId] = useState<string | null>(null);

  useEffect(() => {
    if (!listLoading) {
      onDocumentsChange?.(documents);
    }
  }, [documents, listLoading, onDocumentsChange]);

  const loadDocuments = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const docs = await fetchDocuments();
      setDocuments(docs);
    } catch (err) {
      setListError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to load your documents."
      );
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    fetchDocuments()
      .then((docs) => {
        if (!cancelled) {
          setDocuments(docs);
          setListError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setListError(
            err instanceof ApiClientError
              ? err.message
              : "Unable to load your documents."
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setListLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleFileUpload = async (file: File) => {
    setUploadError(null);
    setUploadSuccess(null);

    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setUploadError("Only PDF files (.pdf) are supported.");
      return;
    }

    if (file.type && file.type !== "application/pdf") {
      setUploadError("Invalid file MIME type. Please upload a valid PDF.");
      return;
    }

    if (file.size === 0) {
      setUploadError("Cannot upload an empty PDF file.");
      return;
    }

    setUploading(true);
    try {
      const result = await uploadDocument(file, replaceTarget?.id);
      const { document, replaced } = result;

      setDocuments((prev) => {
        const filtered = prev.filter((item) => item.id !== document.id);
        return [document, ...filtered];
      });

      if (selectedDetails?.document.id === document.id) {
        setSelectedDetails(null);
      }

      const embedNote =
        document.embeddingStatus === "ready"
          ? "Ready for AI chat."
          : "Embeddings pending (configure GEMINI_API_KEY to index).";

      setUploadSuccess(
        replaced
          ? `Replaced "${document.originalFilename}" (v${document.version}) — ${document.pageCount} page(s), ${document.chunkCount} chunks. ${embedNote}`
          : `Uploaded "${document.originalFilename}" — ${document.pageCount} page(s), ${document.chunkCount} chunks. ${embedNote}`
      );
      setReplaceTarget(null);
    } catch (err) {
      setUploadError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to upload and process PDF."
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFileUpload(file);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (uploading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFileUpload(file);
    }
  };

  const handleViewDetails = async (docId: string) => {
    if (selectedDetails?.document.id === docId) {
      setSelectedDetails(null);
      return;
    }

    setDetailsLoadingId(docId);
    setListError(null);
    try {
      const details = await fetchDocumentDetails(docId);
      setSelectedDetails(details);
    } catch (err) {
      setListError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to load document details."
      );
    } finally {
      setDetailsLoadingId(null);
    }
  };

  const handleSyncEmbeddings = async (docId: string) => {
    setSyncingId(docId);
    setListError(null);
    try {
      const res = await syncDocumentEmbeddings(docId);
      setDocuments((prev) =>
        prev.map((d) => (d.id === res.document.id ? res.document : d))
      );
    } catch (err) {
      setListError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to generate embeddings for this document."
      );
    } finally {
      setSyncingId(null);
    }
  };

  const handleConfirmDelete = async (docId: string) => {
    setDeletingId(docId);
    setListError(null);
    try {
      await deleteDocument(docId);
      setDocuments((prev) => prev.filter((doc) => doc.id !== docId));
      if (selectedDetails?.document.id === docId) {
        setSelectedDetails(null);
      }
      if (replaceTarget?.id === docId) {
        setReplaceTarget(null);
      }
      setDocPendingDelete(null);
    } catch (err) {
      setListError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to delete document."
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="mt-6 space-y-6">
      <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs sm:p-8">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Upload PDF Document
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              PDFs are validated, extracted page by page, chunked, and indexed
              privately. Uploading an existing filename safely replaces the old
              version.
            </p>
          </div>
          {onStartChat && documents.some((d) => d.status === "ready") ? (
            <button
              type="button"
              onClick={onStartChat}
              className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-700 transition hover:bg-violet-100 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none sm:self-auto"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Chat with Documents
            </button>
          ) : null}
        </div>

        {replaceTarget ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2.5 text-sm text-violet-900">
            <span>
              Replacing{" "}
              <strong className="font-semibold">
                {replaceTarget.originalFilename}
              </strong>{" "}
              (v{replaceTarget.version}). The previous version stays intact if
              upload fails.
            </span>
            <button
              type="button"
              onClick={() => setReplaceTarget(null)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-violet-700 transition hover:bg-violet-100 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
            >
              <X className="h-3.5 w-3.5" />
              Cancel
            </button>
          </div>
        ) : null}

        {uploadError ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{uploadError}</span>
          </div>
        ) : null}

        {uploadSuccess ? (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800"
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>{uploadSuccess}</span>
            </div>
            {onStartChat ? (
              <button
                type="button"
                onClick={onStartChat}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 focus-visible:ring-2 focus-visible:ring-emerald-500/40 focus-visible:outline-none"
              >
                Ask Questions
              </button>
            ) : null}
          </div>
        ) : null}

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!uploading) setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`mt-5 rounded-2xl border-2 border-dashed p-8 text-center transition ${
            dragActive
              ? "border-violet-500 bg-violet-50/70"
              : "border-slate-300/90 bg-slate-50/50 hover:border-violet-300 hover:bg-slate-50"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            onChange={handleFileChange}
            disabled={uploading}
            className="hidden"
            id="pdf-upload-input"
          />

          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-100 text-violet-600">
            {uploading ? (
              <Loader2 className="h-6 w-6 animate-spin" />
            ) : (
              <FileUp className="h-6 w-6" />
            )}
          </div>

          <p className="mt-3 text-sm font-semibold text-slate-900">
            {uploading
              ? "Validating, extracting pages, and indexing..."
              : replaceTarget
                ? `Drop replacement PDF for "${replaceTarget.originalFilename}"`
                : "Drag and drop a PDF here, or browse your computer"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            PDF files only (.pdf) · Private storage · Page-level source
            citations preserved
          </p>

          <label
            htmlFor="pdf-upload-input"
            tabIndex={uploading ? -1 : 0}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && !uploading) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`mt-4 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-violet-700 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none ${
              uploading ? "pointer-events-none opacity-60" : ""
            }`}
          >
            <FileUp className="h-4 w-4" />
            {uploading ? "Processing PDF..." : "Select PDF File"}
          </label>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Your Document Library
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              Private PDFs indexed exclusively for your account.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadDocuments()}
            disabled={listLoading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${listLoading ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>

        {listError ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{listError}</span>
          </div>
        ) : null}

        {listLoading ? (
          <div className="mt-8 flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
            Loading your documents...
          </div>
        ) : documents.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-12 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
              <FileText className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-800">
              No documents uploaded yet
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Upload your first PDF above to extract page text and start asking
              questions.
            </p>
          </div>
        ) : (
          <div className="mt-5 space-y-3">
            {documents.map((doc) => {
              const isDetailsOpen = selectedDetails?.document.id === doc.id;
              const isSyncing = syncingId === doc.id;

              return (
                <article
                  key={doc.id}
                  className="rounded-xl border border-slate-200/90 bg-slate-50/40 p-4 transition hover:border-slate-300 hover:bg-white"
                >
                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-600 ring-1 ring-violet-200/60">
                        <FileText className="h-5 w-5" />
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-slate-900">
                            {doc.originalFilename}
                          </span>
                          <span className="rounded-md bg-slate-200/70 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                            v{doc.version}
                          </span>
                          <StatusBadge
                            label={
                              doc.status === "ready" ? "Ready" : doc.status
                            }
                            variant={getStatusVariant(doc.status)}
                          />
                          <StatusBadge
                            label={
                              doc.embeddingStatus === "ready"
                                ? "AI Indexed"
                                : doc.embeddingStatus === "failed"
                                  ? "Index Failed"
                                  : "Index Pending"
                            }
                            variant={
                              doc.embeddingStatus === "ready"
                                ? "accent"
                                : getStatusVariant(
                                    doc.embeddingStatus === "pending"
                                      ? "processing"
                                      : doc.embeddingStatus
                                  )
                            }
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                          <span>{doc.pageCount} page(s)</span>
                          <span aria-hidden="true">·</span>
                          <span>{doc.chunkCount} chunk(s)</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatFileSize(doc.fileSize)}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Updated{" "}
                            {new Date(doc.updatedAt).toLocaleDateString()}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {doc.embeddingStatus !== "ready" ? (
                        <button
                          type="button"
                          onClick={() => void handleSyncEmbeddings(doc.id)}
                          disabled={isSyncing}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-700 transition hover:bg-violet-100 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:opacity-50"
                        >
                          {isSyncing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5" />
                          )}
                          {isSyncing ? "Indexing..." : "Index PDF"}
                        </button>
                      ) : null}

                      <a
                        href={getDocumentFileUrl(doc.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open
                      </a>

                      <button
                        type="button"
                        onClick={() => void handleViewDetails(doc.id)}
                        disabled={detailsLoadingId === doc.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:opacity-50"
                      >
                        {detailsLoadingId === doc.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                        {isDetailsOpen ? "Hide Chunks" : "Chunks"}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setReplaceTarget(doc);
                          setUploadError(null);
                          setUploadSuccess(null);
                          fileInputRef.current?.click();
                        }}
                        disabled={uploading}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:opacity-50"
                      >
                        <FileUp className="h-3.5 w-3.5" />
                        Replace
                      </button>

                      <button
                        type="button"
                        onClick={() => setDocPendingDelete(doc)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-50 focus-visible:ring-2 focus-visible:ring-rose-500/40 focus-visible:outline-none"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>

                  {isDetailsOpen && selectedDetails ? (
                    <div className="mt-4 border-t border-slate-200 pt-4">
                      <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                        Extracted Chunks ({selectedDetails.chunks.length})
                      </p>
                      <div className="mt-2.5 max-h-72 space-y-2 overflow-y-auto pr-1">
                        {selectedDetails.chunks.map((chunk) => (
                          <div
                            key={chunk.id}
                            className="rounded-xl border border-slate-200 bg-white p-3 text-xs"
                          >
                            <div className="mb-1.5 flex items-center justify-between">
                              <span className="font-semibold text-violet-700">
                                Page {chunk.pageNumber}
                              </span>
                              <span className="text-slate-400">
                                Chunk #{chunk.chunkIndex + 1}
                              </span>
                            </div>
                            <p className="whitespace-pre-wrap leading-relaxed text-slate-700">
                              {chunk.text}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>

      {docPendingDelete ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-doc-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!deletingId) setDocPendingDelete(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="delete-doc-modal-title"
                  className="text-base font-semibold text-slate-900"
                >
                  Delete PDF document?
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  This will permanently delete{" "}
                  <strong className="break-all font-semibold text-slate-900">
                    {docPendingDelete.originalFilename}
                  </strong>
                  , its stored PDF file, and all {docPendingDelete.chunkCount}{" "}
                  extracted chunks and embeddings.
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDocPendingDelete(null)}
                disabled={deletingId === docPendingDelete.id}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete(docPendingDelete.id)}
                disabled={deletingId === docPendingDelete.id}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-rose-700 focus-visible:ring-2 focus-visible:ring-rose-500/40 focus-visible:outline-none disabled:opacity-60"
              >
                {deletingId === docPendingDelete.id ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  "Delete Document"
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
