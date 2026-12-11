import type { Request, Response } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { extractAuthToken } from "../middleware/auth.middleware";
import { generateCsrfToken } from "../middleware/csrf.middleware";
import { AppError } from "../middleware/errorHandler";
import type { SafeUser } from "../models/User";
import {
  loginUser,
  registerUser,
  revokeUserTokenVersion,
  verifyAuthToken,
} from "../services/auth.service";
import type { ApiSuccessResponse } from "../types/api.types";
import {
  clearAuthCookies,
  CSRF_COOKIE_NAME,
  getCsrfCookieOptions,
  parseCookies,
  setAuthCookies,
} from "../utils/cookies";
import type { LoginInput, RegisterInput } from "../validators/auth.validator";

interface AuthResponsePayload {
  user: SafeUser;
  csrfToken: string;
}

interface CsrfResponsePayload {
  csrfToken: string;
}

interface LogoutResponsePayload {
  message: string;
}

function getOrCreateCsrfToken(req: Request, res: Response): string {
  const cookies = parseCookies(req.headers.cookie);
  const existing = cookies[CSRF_COOKIE_NAME];
  if (existing && existing.length >= 32) {
    return existing;
  }
  const fresh = generateCsrfToken();
  res.cookie(CSRF_COOKIE_NAME, fresh, getCsrfCookieOptions());
  return fresh;
}

export const getCsrfToken = (
  req: Request,
  res: Response<ApiSuccessResponse<CsrfResponsePayload>>
): void => {
  const csrfToken = getOrCreateCsrfToken(req, res);
  res.status(200).json({
    success: true,
    data: { csrfToken },
  });
};

export const register = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<AuthResponsePayload>>
  ): Promise<void> => {
    const input = req.body as RegisterInput;
    const { user, token } = await registerUser(input);
    const csrfToken = generateCsrfToken();

    setAuthCookies(res, token, csrfToken);

    res.status(201).json({
      success: true,
      data: { user, csrfToken },
    });
  }
);

export const login = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<AuthResponsePayload>>
  ): Promise<void> => {
    const input = req.body as LoginInput;
    const { user, token } = await loginUser(input);
    const csrfToken = generateCsrfToken();

    setAuthCookies(res, token, csrfToken);

    res.status(200).json({
      success: true,
      data: { user, csrfToken },
    });
  }
);

export const logout = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<LogoutResponsePayload>>
  ): Promise<void> => {
    const token = extractAuthToken(req);
    if (token) {
      let payload: { sub: string; tokenVersion: number } | undefined;
      try {
        payload = verifyAuthToken(token);
      } catch {
        // Ignore expired or invalid tokens when clearing cookies on logout
      }

      if (payload) {
        await revokeUserTokenVersion(payload.sub, payload.tokenVersion);
      }
    }

    clearAuthCookies(res);
    res.status(200).json({
      success: true,
      data: { message: "Logged out successfully" },
    });
  }
);

export const getMe = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<AuthResponsePayload>>
  ): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const csrfToken = getOrCreateCsrfToken(req, res);
    res.status(200).json({
      success: true,
      data: {
        user: req.user,
        csrfToken,
      },
    });
  }
);
