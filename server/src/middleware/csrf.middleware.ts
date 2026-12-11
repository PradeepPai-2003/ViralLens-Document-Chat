import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env";
import {
  AUTH_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  parseCookies,
} from "../utils/cookies";
import { AppError } from "./errorHandler";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAllowedReferer(referer: string): boolean {
  try {
    const parsed = new URL(referer);
    return parsed.origin === env.clientUrl;
  } catch {
    return false;
  }
}

/**
 * Enforces Sec-Fetch-Site, Origin/Referer verification, and Double-Submit CSRF
 * token checks for state-changing requests.
 */
export function csrfProtection(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const secFetchSite = req.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    next(new AppError("Cross-origin request blocked", 403, "ORIGIN_BLOCKED"));
    return;
  }

  const origin = req.headers.origin;
  if (origin !== undefined) {
    if (origin === "null" || origin.replace(/\/$/, "") !== env.clientUrl) {
      next(new AppError("Cross-origin request blocked", 403, "ORIGIN_BLOCKED"));
      return;
    }
  } else {
    const referer = req.headers.referer;
    if (referer && !isAllowedReferer(referer)) {
      next(new AppError("Cross-origin request blocked", 403, "ORIGIN_BLOCKED"));
      return;
    }
  }

  // Reject simple HTML form payloads (application/x-www-form-urlencoded, text/plain)
  const contentType = req.get("content-type")?.toLowerCase() ?? "";
  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.startsWith("text/plain")
  ) {
    next(
      new AppError(
        "Unsupported content type for state-changing request",
        415,
        "UNSUPPORTED_MEDIA_TYPE"
      )
    );
    return;
  }

  const cookies = parseCookies(req.headers.cookie);
  const hasAuthCookie = Boolean(cookies[AUTH_COOKIE_NAME]);
  const hasCsrfCookie = Boolean(cookies[CSRF_COOKIE_NAME]);

  // Enforce double-submit CSRF whenever an auth cookie or CSRF cookie is carried,
  // protecting both authenticated actions and browser login/register flows.
  if (!hasAuthCookie && !hasCsrfCookie) {
    next();
    return;
  }

  const csrfCookie = cookies[CSRF_COOKIE_NAME];
  const csrfHeader = req.get("x-csrf-token");

  if (!csrfCookie || !csrfHeader || !constantTimeEquals(csrfCookie, csrfHeader)) {
    next(
      new AppError(
        "Invalid or missing CSRF token",
        403,
        "CSRF_TOKEN_INVALID"
      )
    );
    return;
  }

  next();
}
