import type { CookieOptions, Response } from "express";
import { env } from "../config/env";

export const AUTH_COOKIE_NAME = "vl_token";
export const CSRF_COOKIE_NAME = "vl_csrf";

/**
 * Parses an HTTP Cookie header string into a key-value map.
 */
export function parseCookies(
  cookieHeader: string | undefined
): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }

  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }
    const rawKey = part.slice(0, separatorIndex).trim();
    const rawValue = part.slice(separatorIndex + 1).trim();
    if (!rawKey) {
      continue;
    }
    try {
      cookies[rawKey] = decodeURIComponent(rawValue);
    } catch {
      cookies[rawKey] = rawValue;
    }
  }
  return cookies;
}

export function getAuthCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.nodeEnv === "production",
    sameSite: "lax",
    path: "/",
    maxAge: env.jwtCookieMaxAgeMs,
  };
}

export function getCsrfCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.nodeEnv === "production",
    sameSite: "lax",
    path: "/",
    maxAge: env.jwtCookieMaxAgeMs,
  };
}

export function setAuthCookies(
  res: Response,
  authToken: string,
  csrfToken: string
): void {
  res.cookie(AUTH_COOKIE_NAME, authToken, getAuthCookieOptions());
  res.cookie(CSRF_COOKIE_NAME, csrfToken, getCsrfCookieOptions());
}

export function clearAuthCookies(res: Response): void {
  const { maxAge: _authMaxAge, ...authClearOptions } = getAuthCookieOptions();
  const { maxAge: _csrfMaxAge, ...csrfClearOptions } = getCsrfCookieOptions();
  res.clearCookie(AUTH_COOKIE_NAME, authClearOptions);
  res.clearCookie(CSRF_COOKIE_NAME, csrfClearOptions);
}
