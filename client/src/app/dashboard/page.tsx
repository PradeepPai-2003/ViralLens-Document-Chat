"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Database,
  FileText,
  Layers,
  Loader2,
  LogOut,
  MessageSquare,
  ShieldCheck,
  User as UserIcon,
} from "lucide-react";
import { ChatWorkspace } from "@/components/chat/ChatWorkspace";
import { DocumentWorkspace } from "@/components/documents/DocumentWorkspace";
import { Navbar } from "@/components/layout/Navbar";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useAuth } from "@/context/AuthContext";
import { fetchBackendHealth, fetchDocuments } from "@/lib/api";
import type { DocumentItem, HealthStatus } from "@/types";

type ActiveTab = "chat" | "documents";

export default function DashboardPage() {
  const router = useRouter();
  const { user, isLoading, logout } = useAuth();

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>("chat");
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace("/login");
    }
  }, [isLoading, user, router]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    fetchBackendHealth()
      .then((data) => {
        if (!cancelled) {
          setHealth(data);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHealth(null);
        }
      });

    fetchDocuments()
      .then((docs) => {
        if (!cancelled) {
          setDocuments(docs);
          setDocumentsError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDocumentsError(
            err instanceof Error
              ? err.message
              : "Unable to load uploaded documents."
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  const docStats = useMemo(() => {
    const readyCount = documents.filter((d) => d.status === "ready").length;
    const totalPages = documents.reduce((sum, d) => sum + d.pageCount, 0);
    const totalChunks = documents.reduce((sum, d) => sum + d.chunkCount, 0);
    return { readyCount, totalPages, totalChunks };
  }, [documents]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      router.replace("/login");
    } finally {
      setLoggingOut(false);
    }
  };

  if (isLoading || !user) {
    return (
      <div className="min-h-screen bg-slate-50/70">
        <Navbar />
        <main className="mx-auto flex max-w-6xl items-center justify-center px-4 py-24">
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-medium text-slate-600 shadow-xs">
            <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
            Verifying your session...
          </div>
        </main>
      </div>
    );
  }

  const userInitial = user.name.trim().charAt(0).toUpperCase() || "U";

  return (
    <div className="min-h-screen bg-slate-50/70">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs sm:p-7">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge label="Workspace Active" variant="success" />
                <StatusBadge label="Gemini RAG" variant="accent" />
              </div>
              <h1 className="pt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                Welcome back, {user.name}
              </h1>
              <p className="text-sm text-slate-600">
                Upload PDFs, switch between single-document or full-library
                search, and verify every answer with page citations.
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              className="inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:opacity-60 sm:self-auto"
            >
              {loggingOut ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              {loggingOut ? "Signing out..." : "Logout"}
            </button>
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  <UserIcon className="h-3.5 w-3.5 text-violet-600" />
                  Account
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Isolated
                </span>
              </div>

              <div className="mt-3 flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-semibold text-violet-700">
                  {userInitial}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {user.name}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    {user.email}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                <Layers className="h-3.5 w-3.5 text-violet-600" />
                Document Library
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2">
                <div>
                  <p className="text-lg font-bold text-slate-900">
                    {docStats.readyCount}
                  </p>
                  <p className="text-[11px] text-slate-500">Ready PDFs</p>
                </div>
                <div>
                  <p className="text-lg font-bold text-slate-900">
                    {docStats.totalPages}
                  </p>
                  <p className="text-[11px] text-slate-500">Total Pages</p>
                </div>
                <div>
                  <p className="text-lg font-bold text-slate-900">
                    {docStats.totalChunks}
                  </p>
                  <p className="text-[11px] text-slate-500">Chunks</p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                <Database className="h-3.5 w-3.5 text-violet-600" />
                Connections
              </div>

              <div className="mt-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">MongoDB Atlas</span>
                  <StatusBadge
                    label={
                      health?.database.status === "connected"
                        ? "Connected"
                        : "Checking"
                    }
                    variant={
                      health?.database.status === "connected"
                        ? "success"
                        : "neutral"
                    }
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Gemini AI</span>
                  <StatusBadge
                    label={health?.ai.configured ? "Ready" : "Pending Key"}
                    variant={health?.ai.configured ? "success" : "warning"}
                  />
                </div>
              </div>
            </div>
          </div>

          {documentsError ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{documentsError}</span>
            </div>
          ) : null}

          <div
            role="tablist"
            aria-label="Workspace views"
            className="mt-6 inline-flex w-full flex-wrap gap-1.5 rounded-xl border border-slate-200/80 bg-slate-100/70 p-1 sm:w-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "chat"}
              onClick={() => setActiveTab("chat")}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none sm:flex-initial ${
                activeTab === "chat"
                  ? "bg-white text-violet-700 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <MessageSquare className="h-4 w-4" />
              AI Document Chat
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "documents"}
              onClick={() => setActiveTab("documents")}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none sm:flex-initial ${
                activeTab === "documents"
                  ? "bg-white text-violet-700 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <FileText className="h-4 w-4" />
              Manage Documents
              <span
                className={`rounded-full px-2 py-0.5 text-xs ${
                  activeTab === "documents"
                    ? "bg-violet-100 text-violet-700"
                    : "bg-slate-200/80 text-slate-700"
                }`}
              >
                {documents.length}
              </span>
            </button>
          </div>
        </section>

        {activeTab === "chat" ? (
          <ChatWorkspace
            documents={documents}
            onSwitchToDocuments={() => setActiveTab("documents")}
          />
        ) : (
          <DocumentWorkspace
            onDocumentsChange={setDocuments}
            onStartChat={() => setActiveTab("chat")}
          />
        )}
      </main>
    </div>
  );
}
