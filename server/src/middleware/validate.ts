import type { NextFunction, Request, Response } from "express";
import type { ZodSchema } from "zod";
import { AppError } from "./errorHandler";

/**
 * Validates `req.body` against a Zod schema and replaces it with parsed output.
 */
export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const fieldErrors = result.error.flatten().fieldErrors;
      const firstIssue =
        result.error.issues[0]?.message || "Request validation failed";
      next(
        new AppError(firstIssue, 400, "VALIDATION_ERROR", {
          fields: fieldErrors,
        })
      );
      return;
    }
    req.body = result.data;
    next();
  };
}
