import type { NextFunction, Request, Response } from "express";
import {
  getAuthenticatedUser,
  verifyAuthToken,
} from "../services/auth.service";
import { AUTH_COOKIE_NAME, parseCookies } from "../utils/cookies";
import { asyncHandler } from "./asyncHandler";
import { AppError } from "./errorHandler";

export function extractAuthToken(req: Request): string | undefined {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[AUTH_COOKIE_NAME]) {
    return cookies[AUTH_COOKIE_NAME];
  }

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearerToken = authHeader.slice(7).trim();
    return bearerToken || undefined;
  }

  return undefined;
}

/**
 * Protects routes by validating the JWT session token and hydrating `req.user`.
 */
export const requireAuth = asyncHandler(
  async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = extractAuthToken(req);
    if (!token) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const payload = verifyAuthToken(token);
    req.user = await getAuthenticatedUser(payload.sub, payload.tokenVersion);
    next();
  }
);

/**
 * Enforces user-level resource isolation by comparing owner and authenticated user IDs.
 */
export function assertResourceOwnership(
  resourceOwnerId: string,
  authenticatedUserId: string
): void {
  if (resourceOwnerId !== authenticatedUserId) {
    throw new AppError(
      "You do not have permission to access this resource",
      403,
      "FORBIDDEN_RESOURCE"
    );
  }
}
