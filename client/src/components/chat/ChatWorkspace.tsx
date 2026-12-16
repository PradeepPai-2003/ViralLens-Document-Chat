"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  AlertCircle,
  BookOpen,
  ChevronRight,
  FileText,
  History,
  Layers,
  Loader2,
  MessageSquarePlus,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { DocumentPageModal } from "@/components/documents/DocumentPageModal";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  ApiClientError,
  deleteConversation,
  fetchConversationDetails,
  fetchConversations,
  sendChatMessage,
} from "@/lib/api";
import type {
  ChatMessageItem,
  ConversationItem,
  DocumentItem,
  MessageCitation,
} from "@/types";

const NO_EVIDENCE_RESPONSES = new Set([
  "I couldn't find this information in your uploaded documents.",
  "I couldn't find the information you're asking for in any of your uploaded PDFs.",
  "I couldn't find the information you're asking for in this PDF. Please try asking a question related to the selected document.",
]);

function isNoEvidenceMessage(content: string): boolean {
  const trimmed = content.trim();
  if (NO_EVIDENCE_RESPONSES.has(trimmed)) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  return (
    lower.startsWith(
      "i couldn't find the information you're asking for in this pdf"
    ) ||
    lower.startsWith(
      "i couldn't find the information you're asking for in any of your uploaded pdfs"
    ) ||
    lower.startsWith(
      "i couldn't find this information in your uploaded documents"
    )
  );
}

const SUGGESTED_PROMPTS_ALL = [
  "Summarize the key highlights across my documents",
  "Compare policies or benefits mentioned in these PDFs",
];

const SUGGESTED_PROMPTS_SINGLE = [
  "Summarize the main points of this document",
  "What key dates, numbers, or terms are defined here?",
];

interface ChatWorkspaceProps {
  documents: DocumentItem[];
  onSwitchToDocuments: () => void;
}

export function ChatWorkspace({
  documents,
  onSwitchToDocuments,
}: ChatWorkspaceProps) {
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const scopeRequestSeqRef = useRef(0);

  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [selectedScope, setSelectedScope] = useState<string>("all");
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [activeCitation, setActiveCitation] = useState<MessageCitation | null>(
    null
  );

  const readyDocuments = useMemo(
    () => documents.filter((d) => d.status === "ready"),
    [documents]
  );

  const effectiveScope = useMemo(() => {
    if (
      selectedScope !== "all" &&
      !readyDocuments.some((doc) => doc.id === selectedScope)
    ) {
      return "all";
    }
    return selectedScope;
  }, [selectedScope, readyDocuments]);

  const selectedDocument = useMemo(
    () =>
      effectiveScope === "all"
        ? null
        : (readyDocuments.find((doc) => doc.id === effectiveScope) ?? null),
    [effectiveScope, readyDocuments]
  );

  const scopedConversations = useMemo(
    () =>
      conversations.filter((conv) => {
        if (effectiveScope === "all") {
          return (conv.scopeType ?? "all") === "all";
        }
        return (
          conv.scopeType === "document" && conv.documentId === effectiveScope
        );
      }),
    [conversations, effectiveScope]
  );

  useEffect(() => {
    let cancelled = false;

    fetchConversations()
      .then((list) => {
        if (!cancelled) {
          setConversations(list);
          const initialAll = list.find(
            (c) => (c.scopeType ?? "all") === "all"
          );
          if (initialAll) {
            setActiveConversationId(initialAll.id);
            setMessagesLoading(true);
            fetchConversationDetails(initialAll.id)
              .then((details) => {
                if (!cancelled) {
                  setMessages(details.messages);
                }
              })
              .catch(() => undefined)
              .finally(() => {
                if (!cancelled) {
                  setMessagesLoading(false);
                }
              });
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Unable to load conversation history."
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setConversationsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const handleSelectConversation = async (conversationId: string) => {
    const requestSeq = ++scopeRequestSeqRef.current;
    setError(null);
    setActiveConversationId(conversationId);
    setMobileSidebarOpen(false);
    setMessagesLoading(true);
    try {
      const details = await fetchConversationDetails(conversationId);
      if (scopeRequestSeqRef.current === requestSeq) {
        setMessages(details.messages);
      }
    } catch (err) {
      if (scopeRequestSeqRef.current === requestSeq) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : "Unable to load conversation messages."
        );
      }
    } finally {
      if (scopeRequestSeqRef.current === requestSeq) {
        setMessagesLoading(false);
      }
    }
  };

  const handleScopeChange = async (nextScope: string) => {
    const requestSeq = ++scopeRequestSeqRef.current;
    setSelectedScope(nextScope);
    setError(null);
    setConfirmDeleteId(null);

    const matching = conversations.filter((conv) =>
      nextScope === "all"
        ? (conv.scopeType ?? "all") === "all"
        : conv.scopeType === "document" && conv.documentId === nextScope
    );

    if (matching.length === 0) {
      setActiveConversationId(null);
      setMessages([]);
      setMessagesLoading(false);
      return;
    }

    const latestConv = matching[0];
    setActiveConversationId(latestConv.id);
    setMessages([]);
    setMessagesLoading(true);
    try {
      const details = await fetchConversationDetails(latestConv.id);
      if (scopeRequestSeqRef.current === requestSeq) {
        setMessages(details.messages);
      }
    } catch (err) {
      if (scopeRequestSeqRef.current === requestSeq) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : "Unable to restore conversation for the selected document."
        );
      }
    } finally {
      if (scopeRequestSeqRef.current === requestSeq) {
        setMessagesLoading(false);
      }
    }
  };

  const handleNewConversation = () => {
    scopeRequestSeqRef.current += 1;
    setActiveConversationId(null);
    setMessages([]);
    setError(null);
    setMobileSidebarOpen(false);
  };

  const handleDeleteConversation = async (conversationId: string) => {
    setDeletingId(conversationId);
    setError(null);
    try {
      await deleteConversation(conversationId);
      setConversations((prev) => prev.filter((c) => c.id !== conversationId));
      if (activeConversationId === conversationId) {
        setActiveConversationId(null);
        setMessages([]);
      }
      setConfirmDeleteId(null);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to delete conversation."
      );
    } finally {
      setDeletingId(null);
    }
  };

  const submitQuestion = async () => {
    const trimmed = question.trim();
    if (!trimmed || sending) return;

    if (trimmed.length > 2000) {
      setError("Question must be at most 2000 characters.");
      return;
    }

    setError(null);
    setSending(true);

    const scopeForRequest: "all" | "document" =
      effectiveScope === "all" ? "all" : "document";

    try {
      const result = await sendChatMessage({
        question: trimmed,
        conversationId: activeConversationId ?? undefined,
        scope: scopeForRequest,
        documentId: scopeForRequest === "document" ? effectiveScope : undefined,
      });

      setQuestion("");
      setActiveConversationId(result.conversation.id);
      setMessages((prev) => [
        ...prev,
        result.userMessage,
        result.assistantMessage,
      ]);
      setConversations((prev) => {
        const withoutCurrent = prev.filter(
          (c) => c.id !== result.conversation.id
        );
        return [result.conversation, ...withoutCurrent];
      });
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to generate an answer. Please try again."
      );
    } finally {
      setSending(false);
    }
  };

  const handleFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submitQuestion();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitQuestion();
    }
  };

  const activeConversation = scopedConversations.find(
    (c) => c.id === activeConversationId
  );
  const readyDocCount = readyDocuments.length;
  const promptSuggestions = selectedDocument
    ? SUGGESTED_PROMPTS_SINGLE
    : SUGGESTED_PROMPTS_ALL;

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3.5">
        <div className="min-w-0">
          <span className="block text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
            Conversations
          </span>
          <span className="mt-0.5 block truncate text-xs font-medium text-slate-700">
            {selectedDocument
              ? selectedDocument.originalFilename
              : "All Documents"}
          </span>
        </div>
        <button
          type="button"
          onClick={handleNewConversation}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-violet-700 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
          New Chat
        </button>
      </div>

      <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
        {conversationsLoading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
            Loading history...
          </div>
        ) : scopedConversations.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-6 text-center text-xs text-slate-500">
            No threads yet for{" "}
            <span className="font-medium text-slate-700">
              {selectedDocument
                ? selectedDocument.originalFilename
                : "All Documents"}
            </span>
            . Ask a question to begin.
          </div>
        ) : (
          scopedConversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const isConfirming = confirmDeleteId === conv.id;
            const isDeleting = deletingId === conv.id;

            return (
              <div
                key={conv.id}
                className={`rounded-xl border p-2.5 transition ${
                  isActive
                    ? "border-violet-200 bg-violet-50/80 shadow-2xs"
                    : "border-transparent bg-white/70 hover:border-slate-200 hover:bg-white"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSelectConversation(conv.id)}
                    className="min-w-0 flex-1 rounded text-left focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
                  >
                    <p
                      className={`truncate text-xs font-semibold ${
                        isActive ? "text-violet-950" : "text-slate-900"
                      }`}
                    >
                      {conv.title}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {conv.messageCount} msgs ·{" "}
                      {new Date(conv.lastMessageAt).toLocaleDateString()}
                    </p>
                  </button>

                  {!isConfirming ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(conv.id)}
                      aria-label={`Delete conversation ${conv.title}`}
                      className="rounded-lg p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 focus-visible:ring-2 focus-visible:ring-rose-500/40 focus-visible:outline-none"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                {isConfirming ? (
                  <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-rose-200/80 pt-2">
                    <span className="text-[11px] font-medium text-rose-700">
                      Delete thread?
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleDeleteConversation(conv.id)}
                        disabled={isDeleting}
                        className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white transition hover:bg-rose-700 focus-visible:ring-2 focus-visible:ring-rose-500/40 focus-visible:outline-none disabled:opacity-60"
                      >
                        {isDeleting ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : null}
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        disabled={isDeleting}
                        className="rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:bg-slate-200 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs">
      <div className="relative flex min-h-[580px] h-[calc(100vh-19rem)] max-h-[760px] flex-col lg:flex-row">
        {/* Desktop Sidebar */}
        <aside className="hidden w-72 shrink-0 border-r border-slate-200/80 bg-slate-50/60 lg:block">
          {renderSidebarContent()}
        </aside>

        {/* Mobile Drawer */}
        {mobileSidebarOpen ? (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div
              className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
              onClick={() => setMobileSidebarOpen(false)}
            />
            <div className="relative z-50 flex w-72 max-w-[85vw] flex-col bg-slate-50 shadow-xl">
              <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
                <span className="text-sm font-semibold text-slate-900">
                  Chat History
                </span>
                <button
                  type="button"
                  onClick={() => setMobileSidebarOpen(false)}
                  aria-label="Close chat history"
                  className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="flex-1 overflow-hidden">
                {renderSidebarContent()}
              </div>
            </div>
          </div>
        ) : null}

        {/* Main Chat Area */}
        <div className="flex min-w-0 flex-1 flex-col bg-white">
          <div className="flex flex-col gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(true)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none lg:hidden"
              >
                <History className="h-3.5 w-3.5 text-violet-600" />
                History
              </button>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-sm font-semibold text-slate-900 sm:text-base">
                    {activeConversation
                      ? activeConversation.title
                      : selectedDocument
                        ? selectedDocument.originalFilename
                        : "Ask Your Documents"}
                  </h2>
                  <StatusBadge
                    label={
                      selectedDocument ? "Single PDF Mode" : "All Documents Mode"
                    }
                    variant={selectedDocument ? "neutral" : "accent"}
                  />
                </div>
                <p className="mt-0.5 truncate text-xs text-slate-500">
                  {selectedDocument
                    ? `Searching strictly within ${selectedDocument.originalFilename}`
                    : "Automatically finds answers across all your uploaded PDFs"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex min-w-0 items-center">
                <span className="pointer-events-none absolute left-2.5 text-violet-600">
                  {selectedDocument ? (
                    <FileText className="h-3.5 w-3.5" />
                  ) : (
                    <Layers className="h-3.5 w-3.5" />
                  )}
                </span>
                <label htmlFor="chat-pdf-selector" className="sr-only">
                  Document scope
                </label>
                <select
                  id="chat-pdf-selector"
                  aria-label="Select PDF document for chat"
                  value={effectiveScope}
                  onChange={(e) => void handleScopeChange(e.target.value)}
                  disabled={sending}
                  className="max-w-[230px] truncate rounded-xl border border-slate-200 bg-slate-50/70 py-1.5 pr-7 pl-8 text-xs font-medium text-slate-800 transition hover:border-slate-300 focus:border-violet-500 focus:bg-white focus:ring-2 focus:ring-violet-500/20 focus:outline-none disabled:opacity-60"
                >
                  <option value="all">
                    All Documents ({readyDocCount})
                  </option>
                  {readyDocuments.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.originalFilename}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={onSwitchToDocuments}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
              >
                <Upload className="h-3.5 w-3.5 text-violet-600" />
                Upload PDF
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto bg-slate-50/30 px-4 py-5 sm:px-6">
            {messagesLoading ? (
              <div className="flex h-full items-center justify-center gap-2.5 text-sm text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-violet-600" />
                Loading conversation...
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-2 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-50 text-violet-600 ring-1 ring-violet-200/70">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-slate-900">
                  {selectedDocument
                    ? `Ask about "${selectedDocument.originalFilename}"`
                    : "Ask anything across your PDF library"}
                </h3>
                <p className="mt-1.5 max-w-md text-sm leading-relaxed text-slate-600">
                  {readyDocCount === 0
                    ? "Upload at least one PDF document first, then return here to ask grounded questions with source citations."
                    : selectedDocument
                      ? `Questions search only "${selectedDocument.originalFilename}" (${selectedDocument.pageCount} pages). Its conversation history stays saved separately.`
                      : "DocuMind AI automatically searches all your uploaded PDFs, identifies the relevant files, and cites exact page numbers."}
                </p>

                {readyDocCount === 0 ? (
                  <button
                    type="button"
                    onClick={onSwitchToDocuments}
                    className="mt-5 inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-violet-700 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
                  >
                    <Upload className="h-4 w-4" />
                    Upload Your First PDF
                  </button>
                ) : (
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                    {promptSuggestions.map((promptText) => (
                      <button
                        key={promptText}
                        type="button"
                        onClick={() => setQuestion(promptText)}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 shadow-2xs transition hover:border-violet-300 hover:bg-violet-50/40 hover:text-violet-700 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
                      >
                        {promptText}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-5">
                {messages.map((msg) => {
                  const isUser = msg.role === "user";
                  const isNoEvidence =
                    !isUser && isNoEvidenceMessage(msg.content);

                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[90%] rounded-2xl px-4 py-3.5 sm:max-w-[80%] ${
                          isUser
                            ? "rounded-br-sm bg-violet-600 text-white shadow-xs"
                            : isNoEvidence
                              ? "rounded-bl-sm border border-amber-200 bg-amber-50/90 text-amber-950"
                              : "rounded-bl-sm border border-slate-200/90 bg-white text-slate-900 shadow-xs"
                        }`}
                      >
                        {!isUser ? (
                          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                            <Sparkles
                              className={`h-3.5 w-3.5 ${
                                isNoEvidence
                                  ? "text-amber-600"
                                  : "text-violet-600"
                              }`}
                            />
                            DocuMind AI Assistant
                          </div>
                        ) : null}

                        <p className="whitespace-pre-wrap text-sm leading-relaxed">
                          {msg.content}
                        </p>

                        {!isUser && !isNoEvidence && msg.citations.length > 0 ? (
                          <div className="mt-3.5 border-t border-slate-100 pt-3">
                            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                              <BookOpen className="h-3.5 w-3.5 text-violet-600" />
                              Sources ({msg.citations.length})
                            </p>
                            <div className="grid gap-2 sm:grid-cols-2">
                              {msg.citations.map((citation, idx) => (
                                <button
                                  key={`${citation.documentId}-${citation.pageNumber}-${citation.chunkIndex}-${idx}`}
                                  type="button"
                                  onClick={() => setActiveCitation(citation)}
                                  className="group block w-full rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 text-left transition hover:border-violet-300 hover:bg-violet-50/40 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-slate-900 group-hover:text-violet-700">
                                      <FileText className="h-3.5 w-3.5 shrink-0 text-violet-600" />
                                      <span className="truncate">
                                        {citation.documentName}
                                      </span>
                                    </span>
                                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-violet-100/80 px-2 py-0.5 text-[11px] font-semibold text-violet-700">
                                      Page {citation.pageNumber}
                                      <ChevronRight className="h-3 w-3 opacity-70 transition group-hover:translate-x-0.5" />
                                    </span>
                                  </div>
                                  <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600">
                                    {citation.excerpt}
                                  </p>
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}

                {sending ? (
                  <div className="flex justify-start">
                    <div className="flex items-center gap-2.5 rounded-2xl rounded-bl-sm border border-slate-200/90 bg-white px-4 py-3 text-sm text-slate-600 shadow-xs">
                      <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
                      {selectedDocument
                        ? `Searching ${selectedDocument.originalFilename} & generating answer...`
                        : "Searching across your PDFs & generating grounded answer..."}
                    </div>
                  </div>
                ) : null}

                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {error ? (
            <div className="bg-slate-50/30 px-4 pb-2 sm:px-6">
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 sm:text-sm"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            </div>
          ) : null}

          <form
            onSubmit={handleFormSubmit}
            className="border-t border-slate-200/80 bg-white p-3 sm:p-4"
          >
            <div className="flex items-end gap-2.5 rounded-2xl border border-slate-300 bg-white p-2 shadow-2xs transition focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-500/20">
              <label htmlFor="chat-question-input" className="sr-only">
                Ask a question
              </label>
              <textarea
                id="chat-question-input"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleKeyDown}
                rows={2}
                maxLength={2000}
                disabled={sending}
                placeholder={
                  selectedDocument
                    ? `Ask a question about ${selectedDocument.originalFilename}...`
                    : "Ask a question across all your uploaded PDFs..."
                }
                className="min-h-[44px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={sending || question.trim().length === 0}
                aria-label="Send question"
                className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-violet-700 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span className="hidden sm:inline">Send</span>
              </button>
            </div>
            <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-slate-400">
              <span>Press Enter to send · Shift+Enter for a new line</span>
              <span>{question.length}/2000</span>
            </div>
          </form>
        </div>
      </div>

      {activeCitation ? (
        <DocumentPageModal
          key={`${activeCitation.documentId}-${activeCitation.pageNumber}-${activeCitation.chunkIndex}`}
          citation={activeCitation}
          onClose={() => setActiveCitation(null)}
        />
      ) : null}
    </section>
  );
}
