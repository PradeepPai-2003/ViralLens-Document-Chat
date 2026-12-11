import type { NextFunction, Request, Response } from "express";
import type { ApiErrorResponse } from "../types/api.types";
import { logger, sanitizeLogText } from "../utils/logger";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code?: string;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode = 500,
    code?: string,
    details?: unknown
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export function notFoundHandler(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  next(
    new AppError(
      `Route not found: ${req.method} ${req.originalUrl}`,
      404,
      "ROUTE_NOT_FOUND"
    )
  );
}

interface MongoDuplicateError {
  code?: number;
  keyPattern?: Record<string, unknown>;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response<ApiErrorResponse>,
  _next: NextFunction
): void {
  let statusCode = 500;
  let message = "An unexpected internal server error occurred.";
  let code: string | undefined;
  let details: unknown;

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    message = sanitizeLogText(err.message);
    code = err.code;
    details = err.details;
  } else if (
    typeof err === "object" &&
    err !== null &&
    (err as MongoDuplicateError).code === 11000
  ) {
    statusCode = 409;
    message = "A record with this unique value already exists.";
    code = "DUPLICATE_RESOURCE";
  } else if (err instanceof SyntaxError && "body" in err) {
    statusCode = 400;
    message = "Malformed JSON request payload.";
    code = "INVALID_JSON";
  } else if (err instanceof Error && err.name === "ValidationError") {
    statusCode = 400;
    message = "Request data validation failed.";
    code = "VALIDATION_ERROR";
  } else if (err instanceof Error && err.name === "CastError") {
    statusCode = 400;
    message = "Invalid resource identifier.";
    code = "INVALID_IDENTIFIER";
  } else {
    code = "INTERNAL_SERVER_ERROR";
  }

  if (statusCode >= 500) {
    logger.error("Unhandled server error", err);
  }

  const response: ApiErrorResponse = {
    success: false,
    error: {
      message,
      ...(code ? { code } : {}),
      ...(details !== undefined ? { details } : {}),
    },
  };

  res.status(statusCode).json(response);
}
