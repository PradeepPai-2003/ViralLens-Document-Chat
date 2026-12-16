"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { FileText, LayoutDashboard, LogOut } from "lucide-react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useAuth } from "@/context/AuthContext";

export function Navbar() {
  const { user, isLoading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      router.push("/login");
    } finally {
      setLoggingOut(false);
    }
  };

  const userInitial = user?.name?.trim().charAt(0).toUpperCase() || "U";

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white shadow-xs">
            <FileText className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <span className="text-sm font-semibold tracking-tight text-slate-900 sm:text-base">
              DocuMind AI
            </span>
            <span className="ml-2 hidden border-l border-slate-200 pl-2 text-xs font-medium text-slate-500 sm:inline">
              Document Intelligence
            </span>
          </div>
        </Link>

        <nav
          aria-label="Primary navigation"
          className="flex shrink-0 items-center gap-2 sm:gap-3"
        >
          {isLoading ? (
            <StatusBadge label="Checking session..." variant="neutral" />
          ) : user ? (
            <>
              <div className="hidden items-center gap-2 rounded-full border border-slate-200/80 bg-slate-50 py-1 pr-3 pl-1.5 md:flex">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-100 text-xs font-semibold text-violet-700">
                  {userInitial}
                </span>
                <span className="max-w-[140px] truncate text-xs font-medium text-slate-700">
                  {user.name}
                </span>
              </div>

              <Link
                href="/dashboard"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none sm:text-sm ${
                  pathname === "/dashboard"
                    ? "border border-violet-200 bg-violet-50 text-violet-700"
                    : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <LayoutDashboard className="h-4 w-4 text-violet-600" />
                Dashboard
              </Link>

              <button
                type="button"
                onClick={() => void handleLogout()}
                disabled={loggingOut}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none disabled:opacity-60 sm:text-sm"
              >
                <LogOut className="h-3.5 w-3.5" />
                {loggingOut ? "Signing out..." : "Logout"}
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none sm:text-sm ${
                  pathname === "/login"
                    ? "bg-slate-100 text-slate-900"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-violet-700 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none sm:text-sm"
              >
                Get started
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
