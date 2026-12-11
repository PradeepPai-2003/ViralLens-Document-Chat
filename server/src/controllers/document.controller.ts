import type { Request, Response } from "express";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { asyncHandler } from "../middleware/asyncHandler";
import { AppError } from "../middleware/errorHandler";
import type { SafeDocument } from "../models/Document";
import {
  type DeleteDocumentResult,
  deleteUserDocument,
  type DocumentDetailsResult,
  getUserDocumentById,
  getUserDocumentFile,
  listUserDocuments,
  syncDocumentEmbeddingsById,
  uploadAndProcessDocument,
  type UploadDocumentResult,
} from "../services/document.service";
import {
  ensureUserDocumentsEmbedded,
  type SyncEmbeddingsSummary,
} from "../services/embedding.service";
import type { ApiSuccessResponse } from "../types/api.types";
import { safeUnlink } from "../utils/fileStorage";
import { logger } from "../utils/logger";

export const uploadDocument = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<UploadDocumentResult>>
  ): Promise<void> => {
    if (!req.user) {
      await safeUnlink(req.file?.path).catch(() => undefined);
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    if (!req.file) {
      throw new AppError("A PDF file is required", 400, "FILE_REQUIRED");
    }

    const replaceDocumentId =
      typeof req.body?.replaceDocumentId === "string" &&
      req.body.replaceDocumentId.trim().length > 0
        ? req.body.replaceDocumentId.trim()
        : undefined;

    const result = await uploadAndProcessDocument({
      ownerId: req.user.id,
      tempFilePath: req.file.path,
      originalFilename: req.file.originalname,
      storedFilename: req.file.filename,
      mimeType: req.file.mimetype,
      fileSize: req.file.size,
      replaceDocumentId,
    });

    res.status(result.replaced ? 200 : 201).json({
      success: true,
      data: result,
    });
  }
);

export const getDocuments = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<{ documents: SafeDocument[] }>>
  ): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const documents = await listUserDocuments(req.user.id);
    res.status(200).json({
      success: true,
      data: { documents },
    });
  }
);

export const getDocumentById = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<DocumentDetailsResult>>
  ): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const documentId = String(req.params.id || "");
    const result = await getUserDocumentById(documentId, req.user.id);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);

function buildSafeContentDisposition(originalFilename: string): string {
  const base = path.basename(originalFilename || "document.pdf");
  let withoutControls = "";
  for (let i = 0; i < base.length; i++) {
    const code = base.charCodeAt(i);
    withoutControls += code < 32 || code === 127 ? "" : base[i];
  }

  let unicodeName = withoutControls
    .replace(/["'\\/;<>:*?|]/g, "_")
    .replace(/\s+/g, " ")
    .trim();

  if (!unicodeName) {
    unicodeName = "document.pdf";
  } else if (!unicodeName.toLowerCase().endsWith(".pdf")) {
    unicodeName = `${unicodeName}.pdf`;
  }
  unicodeName = unicodeName.slice(0, 180);

  const asciiBase = unicodeName
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  const asciiFallback =
    asciiBase && asciiBase.toLowerCase().endsWith(".pdf")
      ? asciiBase
      : "document.pdf";

  const encodedUtf8 = encodeURIComponent(unicodeName).replace(
    /['()*!]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );

  return `inline; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

export const getDocumentFile = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const documentId = String(req.params.id || "");
    const file = await getUserDocumentFile(documentId, req.user.id);

    let stats: fs.Stats;
    try {
      stats = await fsPromises.stat(file.storagePath);
    } catch {
      throw new AppError("Stored PDF file not found", 404, "FILE_NOT_FOUND");
    }

    if (!stats.isFile()) {
      throw new AppError("Stored PDF file not found", 404, "FILE_NOT_FOUND");
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Length", String(stats.size));
    res.setHeader(
      "Content-Disposition",
      buildSafeContentDisposition(file.originalFilename)
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'none'; object-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
    );

    await new Promise<void>((resolve, reject) => {
      const readStream = fs.createReadStream(file.storagePath);
      let settled = false;

      const finishOnce = (err?: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        res.off("close", handleClientClose);
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      };

      const handleClientClose = () => {
        if (!res.writableFinished) {
          readStream.destroy();
          finishOnce();
        }
      };

      res.on("close", handleClientClose);

      readStream.on("error", (streamErr) => {
        readStream.destroy();
        logger.error("Failed to stream stored PDF file", {
          documentId,
          code: (streamErr as NodeJS.ErrnoException).code,
        });
        if (!res.headersSent) {
          finishOnce(
            new AppError("Stored PDF file could not be read", 500, "FILE_STREAM_ERROR")
          );
        } else {
          res.destroy();
          finishOnce();
        }
      });

      res.on("finish", () => {
        finishOnce();
      });

      readStream.pipe(res);
    });
  }
);

export const syncAllDocumentEmbeddings = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<SyncEmbeddingsSummary>>
  ): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const summary = await ensureUserDocumentsEmbedded(req.user.id);
    res.status(200).json({
      success: true,
      data: summary,
    });
  }
);

export const syncSingleDocumentEmbeddings = asyncHandler(
  async (
    req: Request,
    res: Response<
      ApiSuccessResponse<{ document: SafeDocument; chunksEmbedded: number }>
    >
  ): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const documentId = String(req.params.id || "");
    const result = await syncDocumentEmbeddingsById(documentId, req.user.id);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);

export const deleteDocument = asyncHandler(
  async (
    req: Request,
    res: Response<ApiSuccessResponse<DeleteDocumentResult>>
  ): Promise<void> => {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        "AUTHENTICATION_REQUIRED"
      );
    }

    const documentId = String(req.params.id || "");
    const result = await deleteUserDocument(documentId, req.user.id);

    res.status(200).json({
      success: true,
      data: result,
    });
  }
);
