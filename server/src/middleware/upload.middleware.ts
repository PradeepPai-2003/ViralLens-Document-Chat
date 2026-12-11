import fs from "node:fs";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { env } from "../config/env";
import { generateSafeStoredFilename } from "../utils/fileStorage";
import { AppError } from "./errorHandler";

fs.mkdirSync(env.tempUploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(env.tempUploadsDir, { recursive: true });
    cb(null, env.tempUploadsDir);
  },
  filename: (_req, _file, cb) => {
    cb(null, generateSafeStoredFilename());
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: env.maxFileSizeBytes,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const extension = path.extname(file.originalname || "").toLowerCase();
    const isPdfExtension = extension === ".pdf";
    const isPdfMime = file.mimetype === "application/pdf";

    if (!isPdfExtension || !isPdfMime) {
      cb(
        new AppError(
          "Only valid PDF files (.pdf) are supported",
          400,
          "INVALID_FILE_TYPE"
        )
      );
      return;
    }

    cb(null, true);
  },
});

/**
 * Handles single PDF upload to temporary private staging with structured error translation.
 */
export function uploadPdfMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const singleUpload = upload.single("file");
  singleUpload(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }

    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        next(
          new AppError(
            `File size exceeds the maximum allowed limit of ${env.maxFileSizeMb} MB`,
            413,
            "FILE_TOO_LARGE"
          )
        );
        return;
      }
      if (err.code === "LIMIT_UNEXPECTED_FILE") {
        next(
          new AppError(
            "Unexpected upload field. Upload a single PDF under field 'file'.",
            400,
            "INVALID_UPLOAD_FIELD"
          )
        );
        return;
      }
      next(new AppError(err.message, 400, "UPLOAD_ERROR"));
      return;
    }

    next(err);
  });
}
