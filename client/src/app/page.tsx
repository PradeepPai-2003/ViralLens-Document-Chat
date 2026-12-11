"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Database,
  FileSearch,
  Lock,
  RefreshCw,
  Server,
  Sparkles,
} from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useAuth } from "@/context/AuthContext";
import { fetchBackendHealth } from "@/lib/api";
import type { HealthStatus } from "@/types";

const architecturePillars = [
  {
    title: "Page-Aware PDF Ingestion",
    description:
      "Validates PDF uploads, extracts text page by page, and preserves exact page metadata for accurate citations.",
    icon: FileSearch,
  },
  {
    title: "Gemini RAG Answers",
    description:
      "Combines semantic vector retrieval across your documents with grounded Gemini responses and zero invented facts.",
    icon: Sparkles,
  },
  {
    title: "Single-PDF & Multi-Doc Chat",
    description:
      "Focus on an individual PDF with isolated history, or query across all documents with automatic source identification.",
    icon: Database,
  },
  {
    title: "Private Workspace Isolation",
    description:
      "Protected by HTTP-only JWT cookies, CSRF verification, private file storage, and strict per-user access controls.",
    icon: Lock,
  },
];

export default function HomePage() {
  const { user, isLoading: authLoading } = useAuth();
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    const data = await fetchBackendHealth();
    return data;
  }, []);

  const handleRefresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await loadHealth();
      setHealth(data);
    } catch (err) {
      setHealth(null);
      setError(
        err instanceof Error
          ? err.message
          : "Unable to reach the backend API server."
      );
    } finally {
      setLoading(false);
    }
  }, [loadHealth]);

  useEffect(() => {
    let cancelled = false;

    loadHealth()
      .then((data) => {
        if (!cancelled) {
          setHealth(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setHealth(null);
          setError(
            err instanceof Error
              ? err.message
              : "Unable to reach the backend API server."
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
  }, [loadHealth]);

  return (
    <div className="min-h-screen bg-slate-50/70">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs sm:p-10">
          <div className="flex flex-col justify-between gap-8 lg:flex-row lg:items-center">
            <div className="max-w-2xl space-y-4">
              <StatusBadge
                label="AI Document Intelligence"
                variant="accent"
              />
              <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
                Chat With Your Documents
              </h1>
              <p className="text-base leading-relaxed text-slate-600">
                Upload PDFs to your private workspace, ask targeted questions
                about a single file or across your entire library, and verify
                every answer with page-level source citations.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                {!authLoading && user ? (
                  <Link
                    href="/dashboard"
                    className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-violet-700 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
                  >
                    Open Workspace
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : (
                  <>
                    <Link
                      href="/register"
                      className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-violet-700 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
                    >
                      Get Started
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                    <Link
                      href="/login"
                      className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
                    >
                      Sign in
                    </Link>
                  </>
                )}
              </div>
            </div>

            <div className="w-full rounded-xl border border-slate-200/90 bg-slate-50/70 p-5 lg:w-80">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                  <Server className="h-4 w-4 text-violet-600" />
                  System Status
                </div>
                <button
                  type="button"
                  onClick={() => void handleRefresh()}
                  disabled={loading}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                  />
                  Refresh
                </button>
              </div>

              <div className="mt-4 space-y-2.5 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">API Server</span>
                  {loading ? (
                    <StatusBadge label="Checking..." variant="neutral" />
                  ) : health ? (
                    <StatusBadge label="Online" variant="success" />
                  ) : (
                    <StatusBadge label="Unreachable" variant="error" />
                  )}
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-500">MongoDB Atlas</span>
                  {health ? (
                    <StatusBadge
                      label={
                        health.database.status === "connected"
                          ? "Connected"
                          : health.database.status === "not_configured"
                            ? "Not Configured"
                            : "Disconnected"
                      }
                      variant={
                        health.database.status === "connected"
                          ? "success"
                          : "warning"
                      }
                    />
                  ) : (
                    <StatusBadge label="Unknown" variant="neutral" />
                  )}
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Gemini AI</span>
                  {health ? (
                    <StatusBadge
                      label={health.ai.configured ? "Ready" : "Pending Key"}
                      variant={health.ai.configured ? "success" : "warning"}
                    />
                  ) : (
                    <StatusBadge label="Unknown" variant="neutral" />
                  )}
                </div>
              </div>

              {error ? (
                <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {error}
                </p>
              ) : null}
            </div>
          </div>
        </section>

        <section className="mt-8 grid gap-4 sm:grid-cols-2">
          {architecturePillars.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <div
                key={pillar.title}
                className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs transition hover:border-slate-300"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
                  <Icon className="h-5 w-5" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-slate-900">
                  {pillar.title}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  {pillar.description}
                </p>
              </div>
            );
          })}
        </section>
      </main>
    </div>
  );
}
