import mongoose from "mongoose";
import { assertResourceOwnership } from "../middleware/auth.middleware";
import { AppError } from "../middleware/errorHandler";
import { ChatMessage } from "../models/ChatMessage";
import { Conversation } from "../models/Conversation";
import {
  DocumentModel,
  type DocumentRecord,
  type SafeDocument,
  toSafeDocument,
} from "../models/Document";
import {
  DocumentChunk,
  type SafeDocumentChunk,
  toSafeDocumentChunk,
} from "../models/DocumentChunk";
import {
  ensurePrivateStorageDirectories,
  hasValidPdfSignature,
  moveFileToPrivateStorage,
  resolvePrivateStoragePath,
  safeUnlink,
  sanitizeOriginalFilename,
} from "../utils/fileStorage";
import { logger } from "../utils/logger";
import { chunkExtractedPages } from "./chunking.service";
import {
  computeChunkContentHash,
  type EmbeddedChunkResult,
  generateChunkEmbeddings,
  syncEmbeddingsForDocument,
} from "./embedding.service";
import { isGeminiConfigured } from "./gemini.service";
import { extractTextFromPdf } from "./pdfExtractor.service";

export interface UploadDocumentInput {
  ownerId: string;
  tempFilePath: string;
  originalFilename: string;
  storedFilename: string;
  mimeType: string;
  fileSize: number;
  replaceDocumentId?: string;
}

export interface UploadDocumentResult {
  document: SafeDocument;
  replaced: boolean;
}

export interface DocumentDetailsResult {
  document: SafeDocument;
  chunks: SafeDocumentChunk[];
}

export interface DeleteDocumentResult {
  id: string;
  message: string;
}

export interface DocumentFileDescriptor {
  storagePath: string;
  originalFilename: string;
}

function assertValidObjectId(id: string): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(
      "Invalid document identifier",
      400,
      "INVALID_DOCUMENT_ID"
    );
  }
}

export async function uploadAndProcessDocument(
  input: UploadDocumentInput
): Promise<UploadDocumentResult> {
  await ensurePrivateStorageDirectories();

  const sanitizedName = sanitizeOriginalFilename(input.originalFilename);
  const documentKey = sanitizedName.toLowerCase();
  let permanentPath: string | undefined;

  try {
    let existingDoc: DocumentRecord | null = null;

    if (input.replaceDocumentId) {
      assertValidObjectId(input.replaceDocumentId);
      const targetDoc = await DocumentModel.findById(
        input.replaceDocumentId
      ).select("+storagePath");
      if (!targetDoc) {
        throw new AppError("Document not found", 404, "DOCUMENT_NOT_FOUND");
      }
      assertResourceOwnership(targetDoc.ownerId.toString(), input.ownerId);
      existingDoc = targetDoc;
    } else {
      existingDoc = await DocumentModel.findOne({
        ownerId: input.ownerId,
        documentKey,
      }).select("+storagePath");
    }

    if (existingDoc?.status === "deleting") {
      throw new AppError(
        "This document has a pending deletion. Please complete deletion before uploading a new copy.",
        409,
        "DOCUMENT_DELETION_IN_PROGRESS"
      );
    }

    if (input.fileSize <= 0) {
      throw new AppError("Uploaded PDF file is empty", 400, "EMPTY_PDF_FILE");
    }

    const validSignature = await hasValidPdfSignature(input.tempFilePath);
    if (!validSignature) {
      throw new AppError(
        "Uploaded file does not have a valid PDF signature",
        400,
        "INVALID_PDF_SIGNATURE"
      );
    }

    const extraction = await extractTextFromPdf(input.tempFilePath);
    const chunks = chunkExtractedPages(extraction.pages);
    if (chunks.length === 0) {
      throw new AppError(
        "No extractable text chunks could be created from this PDF",
        400,
        "EMPTY_PDF_CONTENT"
      );
    }

    // Generate embeddings prior to persisting or replacing so failed AI calls preserve previous state
    let embeddedChunks: EmbeddedChunkResult[] | null = null;
    if (isGeminiConfigured()) {
      embeddedChunks = await generateChunkEmbeddings(chunks.map((c) => c.text));
    }

    const hasEmbeddings = Boolean(embeddedChunks);

    permanentPath = await moveFileToPrivateStorage(
      input.tempFilePath,
      input.ownerId,
      input.storedFilename
    );

    if (existingDoc) {
      const expectedVersion = existingDoc.version;
      const nextVersion = expectedVersion + 1;
      const lockExpiryCutoff = new Date(Date.now() - 2 * 60 * 1000);

      const lockedDoc = await DocumentModel.findOneAndUpdate(
        {
          _id: existingDoc._id,
          ownerId: existingDoc.ownerId,
          version: expectedVersion,
          $or: [
            { replacementLockAt: null },
            { replacementLockAt: { $exists: false } },
            { replacementLockAt: { $lt: lockExpiryCutoff } },
          ],
        },
        { $set: { replacementLockAt: new Date() } },
        { new: true }
      ).select("+storagePath");

      if (!lockedDoc) {
        await safeUnlink(permanentPath).catch(() => undefined);
        throw new AppError(
          "This document is already being updated or was modified concurrently. Please retry.",
          409,
          "DOCUMENT_REPLACEMENT_CONFLICT"
        );
      }

      const oldStoragePath = lockedDoc.storagePath;
      let updatedDoc: DocumentRecord | null = null;

      try {
        await DocumentChunk.insertMany(
          chunks.map((chunk, idx) => {
            const embedded = embeddedChunks?.[idx];
            return {
              documentId: lockedDoc._id,
              ownerId: lockedDoc.ownerId,
              text: chunk.text,
              pageNumber: chunk.pageNumber,
              chunkIndex: chunk.chunkIndex,
              version: nextVersion,
              contentHash:
                embedded?.contentHash ?? computeChunkContentHash(chunk.text),
              ...(embedded
                ? {
                    embedding: embedded.embedding,
                    embeddingModel: embedded.embeddingModel,
                    embeddingDimensions: embedded.embeddingDimensions,
                  }
                : {}),
            };
          })
        );

        updatedDoc = await DocumentModel.findOneAndUpdate(
          {
            _id: lockedDoc._id,
            ownerId: lockedDoc.ownerId,
            version: expectedVersion,
          },
          {
            $set: {
              originalFilename: sanitizedName,
              storedFilename: input.storedFilename,
              storagePath: permanentPath,
              mimeType: input.mimeType,
              fileSize: input.fileSize,
              pageCount: extraction.pageCount,
              chunkCount: chunks.length,
              embeddedChunkCount: hasEmbeddings ? chunks.length : 0,
              embeddingStatus: hasEmbeddings ? "ready" : "pending",
              version: nextVersion,
              status: "ready",
              processingError: null,
              replacementLockAt: null,
            },
          },
          { new: true }
        );

        if (!updatedDoc) {
          throw new AppError(
            "Document was modified concurrently during replacement. Please retry.",
            409,
            "DOCUMENT_REPLACEMENT_CONFLICT"
          );
        }
      } catch (dbError) {
        const stillAtExpectedVersion = await DocumentModel.exists({
          _id: lockedDoc._id,
          ownerId: lockedDoc.ownerId,
          version: expectedVersion,
        }).catch(() => false);

        if (stillAtExpectedVersion) {
          await DocumentChunk.deleteMany({
            documentId: lockedDoc._id,
            version: nextVersion,
          }).catch(() => undefined);
          await DocumentModel.updateOne(
            {
              _id: lockedDoc._id,
              ownerId: lockedDoc.ownerId,
              version: expectedVersion,
            },
            { $set: { replacementLockAt: null } }
          ).catch(() => undefined);
        }

        await safeUnlink(permanentPath).catch(() => undefined);
        logger.error("Failed to replace document cleanly", dbError);
        if (dbError instanceof AppError) {
          throw dbError;
        }
        throw new AppError(
          "Failed to store the replacement document. The previous version was preserved.",
          500,
          "DOCUMENT_REPLACEMENT_FAILED"
        );
      }

      // Remove superseded chunks/embeddings and previous PDF only after replacement succeeds
      await DocumentChunk.deleteMany({
        documentId: updatedDoc._id,
        version: { $lt: nextVersion },
      }).catch((cleanupErr) => {
        logger.warn("Failed to remove previous chunk versions", cleanupErr);
      });
      if (oldStoragePath && oldStoragePath !== permanentPath) {
        await safeUnlink(oldStoragePath).catch(async (cleanupErr) => {
          logger.warn("Failed to remove previous PDF file", cleanupErr);
          await DocumentModel.updateOne(
            { _id: updatedDoc._id, ownerId: updatedDoc.ownerId },
            { $addToSet: { staleStoragePaths: oldStoragePath } }
          ).catch(() => undefined);
        });
      }

      return {
        document: toSafeDocument(updatedDoc),
        replaced: true,
      };
    }

    let createdDoc: DocumentRecord | null = null;
    try {
      createdDoc = await DocumentModel.create({
        ownerId: input.ownerId,
        documentKey,
        originalFilename: sanitizedName,
        storedFilename: input.storedFilename,
        storagePath: permanentPath,
        mimeType: input.mimeType,
        fileSize: input.fileSize,
        pageCount: extraction.pageCount,
        chunkCount: chunks.length,
        embeddedChunkCount: hasEmbeddings ? chunks.length : 0,
        embeddingStatus: hasEmbeddings ? "ready" : "pending",
        version: 1,
        status: "processing",
        processingError: null,
      });

      await DocumentChunk.insertMany(
        chunks.map((chunk, idx) => {
          const embedded = embeddedChunks?.[idx];
          return {
            documentId: createdDoc!._id,
            ownerId: createdDoc!.ownerId,
            text: chunk.text,
            pageNumber: chunk.pageNumber,
            chunkIndex: chunk.chunkIndex,
            version: 1,
            contentHash:
              embedded?.contentHash ?? computeChunkContentHash(chunk.text),
            ...(embedded
              ? {
                  embedding: embedded.embedding,
                  embeddingModel: embedded.embeddingModel,
                  embeddingDimensions: embedded.embeddingDimensions,
                }
              : {}),
          };
        })
      );

      createdDoc.status = "ready";
      await createdDoc.save();

      return {
        document: toSafeDocument(createdDoc),
        replaced: false,
      };
    } catch (dbError) {
      if (createdDoc) {
        await DocumentChunk.deleteMany({ documentId: createdDoc._id }).catch(
          () => undefined
        );
        await DocumentModel.deleteOne({ _id: createdDoc._id }).catch(
          () => undefined
        );
      }
      await safeUnlink(permanentPath).catch(() => undefined);
      logger.error("Failed to persist new document", dbError);
      if (dbError instanceof AppError) {
        throw dbError;
      }
      if (
        typeof dbError === "object" &&
        dbError !== null &&
        (dbError as { code?: number }).code === 11000
      ) {
        throw new AppError(
          "A document with this filename is already being uploaded concurrently. Please retry.",
          409,
          "DOCUMENT_CONFLICT"
        );
      }
      throw new AppError(
        "Failed to store document and extracted chunks",
        500,
        "DOCUMENT_STORAGE_FAILED"
      );
    }
  } finally {
    await safeUnlink(input.tempFilePath).catch(() => undefined);
  }
}

export async function listUserDocuments(
  ownerId: string
): Promise<SafeDocument[]> {
  const docs = await DocumentModel.find({ ownerId }).sort({ updatedAt: -1 });
  return docs.map(toSafeDocument);
}

export async function getUserDocumentById(
  documentId: string,
  ownerId: string
): Promise<DocumentDetailsResult> {
  assertValidObjectId(documentId);

  const doc = await DocumentModel.findById(documentId);
  if (!doc) {
    throw new AppError("Document not found", 404, "DOCUMENT_NOT_FOUND");
  }

  assertResourceOwnership(doc.ownerId.toString(), ownerId);

  if (doc.status === "deleting") {
    throw new AppError("Document not found", 404, "DOCUMENT_NOT_FOUND");
  }

  const chunks = await DocumentChunk.find({
    documentId: doc._id,
    ownerId,
    version: doc.version,
  }).sort({ chunkIndex: 1 });

  return {
    document: toSafeDocument(doc),
    chunks: chunks.map(toSafeDocumentChunk),
  };
}

export async function getUserDocumentFile(
  documentId: string,
  ownerId: string
): Promise<DocumentFileDescriptor> {
  assertValidObjectId(documentId);

  const doc = await DocumentModel.findById(documentId).select("+storagePath");
  if (!doc) {
    throw new AppError("Document not found", 404, "DOCUMENT_NOT_FOUND");
  }

  assertResourceOwnership(doc.ownerId.toString(), ownerId);

  if (doc.status !== "ready") {
    throw new AppError("Document not found", 404, "DOCUMENT_NOT_FOUND");
  }

  const safePath = resolvePrivateStoragePath(
    doc.storagePath,
    doc.ownerId.toString()
  );
  if (!safePath) {
    throw new AppError("Stored PDF file not found", 404, "FILE_NOT_FOUND");
  }

  return {
    storagePath: safePath,
    originalFilename: doc.originalFilename,
  };
}

export async function syncDocumentEmbeddingsById(
  documentId: string,
  ownerId: string
): Promise<{ document: SafeDocument; chunksEmbedded: number }> {
  assertValidObjectId(documentId);

  const doc = await DocumentModel.findById(documentId);
  if (!doc) {
    throw new AppError("Document not found", 404, "DOCUMENT_NOT_FOUND");
  }

  assertResourceOwnership(doc.ownerId.toString(), ownerId);

  if (doc.status === "deleting") {
    throw new AppError(
      "Document deletion is in progress",
      409,
      "DOCUMENT_DELETION_IN_PROGRESS"
    );
  }

  const chunksEmbedded = await syncEmbeddingsForDocument(
    doc._id.toString(),
    ownerId,
    doc.version
  );

  const refreshed = await DocumentModel.findById(doc._id);
  return {
    document: toSafeDocument(refreshed ?? doc),
    chunksEmbedded,
  };
}

export const DELETED_SOURCE_MESSAGE_NOTICE =
  "This response has been removed because its source document was deleted.";

export async function deleteUserDocument(
  documentId: string,
  ownerId: string
): Promise<DeleteDocumentResult> {
  assertValidObjectId(documentId);

  const doc = await DocumentModel.findById(documentId).select(
    "+storagePath +staleStoragePaths"
  );
  if (!doc) {
    throw new AppError("Document not found", 404, "DOCUMENT_NOT_FOUND");
  }

  assertResourceOwnership(doc.ownerId.toString(), ownerId);

  const lockExpiryCutoff = new Date(Date.now() - 2 * 60 * 1000);
  const deletingDoc = await DocumentModel.findOneAndUpdate(
    {
      _id: doc._id,
      ownerId,
      $or: [
        { status: "deleting" },
        { replacementLockAt: null },
        { replacementLockAt: { $exists: false } },
        { replacementLockAt: { $lt: lockExpiryCutoff } },
      ],
    },
    {
      $set: {
        status: "deleting",
        processingError: null,
      },
    },
    { new: true }
  ).select("+storagePath +staleStoragePaths");

  if (!deletingDoc) {
    throw new AppError(
      "This document is currently being updated. Please wait a moment and retry deletion.",
      409,
      "DOCUMENT_REPLACEMENT_CONFLICT"
    );
  }

  try {
    // 1. Delete every chunk and embedding across all document versions
    await DocumentChunk.deleteMany({ documentId: deletingDoc._id, ownerId });

    // 2. Atomically redact historical assistant responses citing this PDF (including
    //    multi-document answers) and clear their citations, while preserving unrelated
    //    messages and citations belonging strictly to other non-deleted PDFs.
    await ChatMessage.updateMany(
      {
        ownerId,
        role: "assistant",
        "citations.documentId": deletingDoc._id,
      },
      {
        $set: {
          content: DELETED_SOURCE_MESSAGE_NOTICE,
          citations: [],
        },
      }
    );

    // Defensive sweep for any non-assistant citation references
    await ChatMessage.updateMany(
      {
        ownerId,
        role: { $ne: "assistant" },
        "citations.documentId": deletingDoc._id,
      },
      { $pull: { citations: { documentId: deletingDoc._id } } }
    );

    // 3. Scrub document-scoped metadata on preserved conversations
    await Conversation.updateMany(
      { ownerId, documentId: deletingDoc._id },
      { $set: { documentId: null, documentName: null } }
    );

    // 4. Delete current stored PDF and any retained prior-version file paths
    const filePaths = Array.from(
      new Set(
        [deletingDoc.storagePath, ...(deletingDoc.staleStoragePaths ?? [])].filter(
          (p): p is string => Boolean(p)
        )
      )
    );
    for (const filePath of filePaths) {
      await safeUnlink(filePath);
    }

    // 5. Remove the Document record only after all file, chunk, and citation cleanup succeeds
    await DocumentModel.deleteOne({ _id: deletingDoc._id, ownerId });
  } catch (error) {
    logger.error("Failed to delete document", error);
    throw new AppError(
      "Failed to delete document cleanly. You can safely retry deletion.",
      500,
      "DOCUMENT_DELETE_FAILED"
    );
  }

  return {
    id: documentId,
    message: "Document deleted successfully",
  };
}
