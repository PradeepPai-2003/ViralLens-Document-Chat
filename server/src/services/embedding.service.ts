import crypto from "node:crypto";
import { env } from "../config/env";
import { AppError } from "../middleware/errorHandler";
import { DocumentModel } from "../models/Document";
import { DocumentChunk } from "../models/DocumentChunk";
import { embedTexts, isGeminiConfigured } from "./gemini.service";

export interface EmbeddedChunkResult {
  contentHash: string;
  embedding: number[];
  embeddingModel: string;
  embeddingDimensions: number;
}

export interface SyncEmbeddingsSummary {
  documentsProcessed: number;
  chunksEmbedded: number;
}

export function computeChunkContentHash(text: string): string {
  return crypto.createHash("sha256").update(text.trim(), "utf8").digest("hex");
}

/**
 * Generates embeddings for chunk texts while deduplicating identical texts within the batch.
 */
export async function generateChunkEmbeddings(
  texts: string[]
): Promise<EmbeddedChunkResult[]> {
  if (texts.length === 0) {
    return [];
  }

  const hashes = texts.map(computeChunkContentHash);
  const uniqueIndexByHash = new Map<string, number>();
  const uniqueTexts: string[] = [];
  const uniqueHashes: string[] = [];

  for (let i = 0; i < texts.length; i++) {
    const hash = hashes[i];
    if (!uniqueIndexByHash.has(hash)) {
      uniqueIndexByHash.set(hash, uniqueTexts.length);
      uniqueTexts.push(texts[i]);
      uniqueHashes.push(hash);
    }
  }

  const uniqueVectors = await embedTexts(uniqueTexts, "RETRIEVAL_DOCUMENT");

  return hashes.map((hash) => {
    const idx = uniqueIndexByHash.get(hash)!;
    return {
      contentHash: hash,
      embedding: uniqueVectors[idx],
      embeddingModel: env.geminiEmbeddingModel,
      embeddingDimensions: env.embeddingDimensions,
    };
  });
}

/**
 * Safely generates missing embeddings for a single document version without duplicating existing vectors.
 */
export async function syncEmbeddingsForDocument(
  documentId: string,
  ownerId: string,
  version: number
): Promise<number> {
  if (!isGeminiConfigured()) {
    throw new AppError(
      "Gemini API key is not configured on the server",
      503,
      "AI_NOT_CONFIGURED"
    );
  }

  const chunks = await DocumentChunk.find({
    documentId,
    ownerId,
    version,
  })
    .select("+embedding")
    .sort({ chunkIndex: 1 });

  if (chunks.length === 0) {
    return 0;
  }

  const cachedByHash = new Map<string, number[]>();
  const chunksNeedingEmbedding: typeof chunks = [];

  for (const chunk of chunks) {
    const hash = chunk.contentHash || computeChunkContentHash(chunk.text);
    const hasCurrentEmbedding =
      Array.isArray(chunk.embedding) &&
      chunk.embedding.length === env.embeddingDimensions &&
      chunk.embeddingModel === env.geminiEmbeddingModel &&
      chunk.embeddingDimensions === env.embeddingDimensions;

    if (hasCurrentEmbedding && chunk.embedding) {
      cachedByHash.set(hash, chunk.embedding);
    } else {
      chunksNeedingEmbedding.push(chunk);
    }
  }

  if (chunksNeedingEmbedding.length === 0) {
    await DocumentModel.updateOne(
      { _id: documentId, ownerId, version },
      { $set: { embeddedChunkCount: chunks.length, embeddingStatus: "ready" } }
    );
    return 0;
  }

  try {
    const textsToCompute: string[] = [];
    const hashesToCompute: string[] = [];
    const seenComputeHashes = new Set<string>();

    for (const chunk of chunksNeedingEmbedding) {
      const hash = chunk.contentHash || computeChunkContentHash(chunk.text);
      if (!cachedByHash.has(hash) && !seenComputeHashes.has(hash)) {
        seenComputeHashes.add(hash);
        textsToCompute.push(chunk.text);
        hashesToCompute.push(hash);
      }
    }

    if (textsToCompute.length > 0) {
      const computed = await embedTexts(textsToCompute, "RETRIEVAL_DOCUMENT");
      for (let i = 0; i < hashesToCompute.length; i++) {
        cachedByHash.set(hashesToCompute[i], computed[i]);
      }
    }

    await DocumentChunk.bulkWrite(
      chunksNeedingEmbedding.map((chunk) => {
        const hash = chunk.contentHash || computeChunkContentHash(chunk.text);
        const vector = cachedByHash.get(hash)!;
        return {
          updateOne: {
            filter: { _id: chunk._id, ownerId },
            update: {
              $set: {
                contentHash: hash,
                embedding: vector,
                embeddingModel: env.geminiEmbeddingModel,
                embeddingDimensions: env.embeddingDimensions,
              },
            },
          },
        };
      })
    );

    await DocumentModel.updateOne(
      { _id: documentId, ownerId, version },
      { $set: { embeddedChunkCount: chunks.length, embeddingStatus: "ready" } }
    );

    return chunksNeedingEmbedding.length;
  } catch (error) {
    await DocumentModel.updateOne(
      { _id: documentId, ownerId, version },
      { $set: { embeddingStatus: "failed" } }
    ).catch(() => undefined);
    throw error;
  }
}

/**
 * Ensures all ready documents owned by the user have current vector embeddings.
 */
export async function ensureUserDocumentsEmbedded(
  ownerId: string
): Promise<SyncEmbeddingsSummary> {
  const pendingDocs = await DocumentModel.find({
    ownerId,
    status: "ready",
    embeddingStatus: { $ne: "ready" },
  }).select("_id version");

  if (pendingDocs.length === 0) {
    return { documentsProcessed: 0, chunksEmbedded: 0 };
  }

  let chunksEmbedded = 0;
  for (const doc of pendingDocs) {
    chunksEmbedded += await syncEmbeddingsForDocument(
      doc._id.toString(),
      ownerId,
      doc.version
    );
  }

  return {
    documentsProcessed: pendingDocs.length,
    chunksEmbedded,
  };
}
