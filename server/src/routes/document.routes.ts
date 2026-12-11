import { Router } from "express";
import {
  deleteDocument,
  getDocumentById,
  getDocumentFile,
  getDocuments,
  syncAllDocumentEmbeddings,
  syncSingleDocumentEmbeddings,
  uploadDocument,
} from "../controllers/document.controller";
import { requireAuth } from "../middleware/auth.middleware";
import { createRateLimiter } from "../middleware/rateLimiter";
import { uploadPdfMiddleware } from "../middleware/upload.middleware";

const documentRouter = Router();

const documentUploadRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  maxRequests: 20,
  keyByUser: true,
  keyPrefix: "documents:upload",
  message: "Too many document uploads. Please wait a moment and try again.",
});

const embeddingSyncRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  maxRequests: 15,
  keyByUser: true,
  keyPrefix: "documents:sync-embeddings",
  message:
    "Too many embedding sync requests. Please wait a moment and try again.",
});

documentRouter.use(requireAuth);

documentRouter.post(
  "/",
  documentUploadRateLimiter,
  uploadPdfMiddleware,
  uploadDocument
);
documentRouter.post(
  "/sync-embeddings",
  embeddingSyncRateLimiter,
  syncAllDocumentEmbeddings
);
documentRouter.get("/", getDocuments);
documentRouter.get("/:id", getDocumentById);
documentRouter.get("/:id/file", getDocumentFile);
documentRouter.post(
  "/:id/embeddings",
  embeddingSyncRateLimiter,
  syncSingleDocumentEmbeddings
);
documentRouter.delete("/:id", deleteDocument);

export { documentRouter };
