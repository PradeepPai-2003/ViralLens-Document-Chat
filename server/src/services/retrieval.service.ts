import mongoose from "mongoose";
import { env } from "../config/env";
import { assertResourceOwnership } from "../middleware/auth.middleware";
import { AppError } from "../middleware/errorHandler";
import { DocumentModel } from "../models/Document";
import { DocumentChunk } from "../models/DocumentChunk";
import { logger } from "../utils/logger";
import {
  ensureUserDocumentsEmbedded,
  syncEmbeddingsForDocument,
} from "./embedding.service";
import { embedTexts } from "./gemini.service";

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentName: string;
  pageNumber: number;
  chunkIndex: number;
  text: string;
  score: number;
}

export interface RetrievalOptions {
  documentId?: string;
  topK?: number;
  similarityThreshold?: number;
}

export interface RetrievalResult {
  hasDocuments: boolean;
  chunks: RetrievedChunk[];
}

export interface RawVectorSearchRow {
  _id: mongoose.Types.ObjectId | string;
  documentId: mongoose.Types.ObjectId | string;
  ownerId: mongoose.Types.ObjectId | string;
  text: string;
  pageNumber: number;
  chunkIndex: number;
  version: number;
  score: number;
}

export type VectorSearchExecutor = (params: {
  ownerId: string;
  documentId?: string;
  queryVector: number[];
  limit: number;
}) => Promise<RawVectorSearchRow[]>;

interface AtlasIndexField {
  type?: string;
  path?: string;
}

interface AtlasSearchIndexInfo {
  name?: string;
  status?: string;
  queryable?: boolean;
  latestDefinition?: {
    fields?: AtlasIndexField[];
  };
}

interface VectorIndexReadinessState {
  verifiedAt: number;
  supportsDocumentFilter: boolean;
}

let testVectorSearchExecutor: VectorSearchExecutor | null = null;
let readinessCache: VectorIndexReadinessState | null = null;
let readinessCheckPromise: Promise<VectorIndexReadinessState> | null = null;
let readinessTtlOverrideMs: number | null = null;

/**
 * Allows automated tests to override MongoDB Atlas $vectorSearch execution deterministically.
 */
export function setVectorSearchExecutorForTesting(
  executor: VectorSearchExecutor | null
): void {
  testVectorSearchExecutor = executor;
}

/**
 * Allows automated tests to reset or tune the Vector Search readiness TTL cache.
 */
export function configureVectorIndexCacheForTesting(options?: {
  ttlMs?: number | null;
  resetCache?: boolean;
}): void {
  if (options?.ttlMs !== undefined) {
    readinessTtlOverrideMs = options.ttlMs;
  }
  if (options?.resetCache) {
    readinessCache = null;
    readinessCheckPromise = null;
  }
}

function computeAtlasCosineScore(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) {
    return 0;
  }
  const cosine = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return (1 + cosine) / 2;
}

async function verifyAtlasVectorIndexLive(): Promise<VectorIndexReadinessState> {
  let indexes: AtlasSearchIndexInfo[];
  try {
    indexes = (await DocumentChunk.collection
      .listSearchIndexes(env.vectorIndexName)
      .toArray()) as AtlasSearchIndexInfo[];
  } catch (error) {
    readinessCache = null;
    const message = error instanceof Error ? error.message : String(error);
    logger.error("Failed to inspect MongoDB Atlas Search indexes", { message });
    throw new AppError(
      `Semantic search is unavailable because MongoDB Atlas Vector Search index "${env.vectorIndexName}" cannot be verified.`,
      503,
      "VECTOR_SEARCH_NOT_CONFIGURED"
    );
  }

  const index = indexes.find((idx) => idx.name === env.vectorIndexName);
  if (!index) {
    readinessCache = null;
    throw new AppError(
      `Semantic search is unavailable because MongoDB Atlas Vector Search index "${env.vectorIndexName}" does not exist. Create it on test.documentchunks per README.md.`,
      503,
      "VECTOR_SEARCH_NOT_CONFIGURED"
    );
  }

  if (index.queryable === false || (index.status && index.status !== "READY")) {
    readinessCache = null;
    throw new AppError(
      `MongoDB Atlas Vector Search index "${env.vectorIndexName}" is currently "${index.status ?? "building"}" and not ready for queries yet.`,
      503,
      "VECTOR_SEARCH_NOT_CONFIGURED"
    );
  }

  const fields = index.latestDefinition?.fields ?? [];
  const supportsDocumentFilter = fields.some(
    (f) => f.type === "filter" && f.path === "documentId"
  );

  const verifiedState: VectorIndexReadinessState = {
    verifiedAt: Date.now(),
    supportsDocumentFilter,
  };
  readinessCache = verifiedState;
  return verifiedState;
}

/**
 * Ensures the MongoDB Atlas Vector Search index is READY using a bounded TTL cache
 * and single-flight concurrency deduplication. Failures are never cached.
 */
export async function ensureAtlasVectorIndexReady(): Promise<VectorIndexReadinessState> {
  const ttlMs = readinessTtlOverrideMs ?? env.vectorIndexCacheTtlMs;
  if (readinessCache && Date.now() - readinessCache.verifiedAt < ttlMs) {
    return readinessCache;
  }

  if (readinessCheckPromise) {
    return readinessCheckPromise;
  }

  const inFlight = verifyAtlasVectorIndexLive().finally(() => {
    if (readinessCheckPromise === inFlight) {
      readinessCheckPromise = null;
    }
  });
  readinessCheckPromise = inFlight;

  return inFlight;
}

async function executeAtlasVectorSearch(params: {
  ownerId: string;
  documentId?: string;
  queryVector: number[];
  limit: number;
}): Promise<RawVectorSearchRow[]> {
  const readiness = await ensureAtlasVectorIndexReady();
  const ownerObjectId = new mongoose.Types.ObjectId(params.ownerId);

  const filter: Record<string, mongoose.Types.ObjectId> = {
    ownerId: ownerObjectId,
  };
  if (params.documentId && readiness.supportsDocumentFilter) {
    filter.documentId = new mongoose.Types.ObjectId(params.documentId);
  }

  try {
    const rows = await DocumentChunk.aggregate<RawVectorSearchRow>([
      {
        $vectorSearch: {
          index: env.vectorIndexName,
          path: "embedding",
          queryVector: params.queryVector,
          numCandidates: Math.max(params.limit * 25, 150),
          limit: Math.max(params.limit * 6, 36),
          filter,
        },
      },
      {
        $project: {
          _id: 1,
          documentId: 1,
          ownerId: 1,
          text: 1,
          pageNumber: 1,
          chunkIndex: 1,
          version: 1,
          score: { $meta: "vectorSearchScore" },
        },
      },
    ]);

    return rows;
  } catch (error) {
    // Invalidate readiness cache on query failure so the next call re-verifies index state
    readinessCache = null;
    const message = error instanceof Error ? error.message : String(error);
    logger.error("MongoDB Atlas Vector Search failed", { message });
    throw new AppError(
      `Semantic search is unavailable because MongoDB Atlas Vector Search index "${env.vectorIndexName}" is not configured or not ready.`,
      503,
      "VECTOR_SEARCH_NOT_CONFIGURED"
    );
  }
}

async function executeScopedSingleDocumentSearch(params: {
  ownerId: string;
  documentId: string;
  version: number;
  queryVector: number[];
  limit: number;
}): Promise<RawVectorSearchRow[]> {
  const readiness = await ensureAtlasVectorIndexReady();

  // If the Atlas index supports pre-filtering by documentId, use $vectorSearch directly
  if (readiness.supportsDocumentFilter) {
    return executeAtlasVectorSearch({
      ownerId: params.ownerId,
      documentId: params.documentId,
      queryVector: params.queryVector,
      limit: params.limit,
    });
  }

  // Otherwise score strictly within the verified single document's current-version chunks
  const chunks = await DocumentChunk.find({
    ownerId: params.ownerId,
    documentId: params.documentId,
    version: params.version,
  }).select("+embedding documentId ownerId text pageNumber chunkIndex version");

  return chunks
    .filter(
      (c) =>
        Array.isArray(c.embedding) &&
        c.embedding.length === params.queryVector.length
    )
    .map((c) => ({
      _id: c._id,
      documentId: c.documentId,
      ownerId: c.ownerId,
      text: c.text,
      pageNumber: c.pageNumber,
      chunkIndex: c.chunkIndex,
      version: c.version,
      score: computeAtlasCosineScore(params.queryVector, c.embedding!),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, params.limit);
}

/**
 * Balances multi-document retrieval so the best evidence from each matching PDF is surfaced
 * before filling remaining context slots with the highest-scoring chunks overall.
 */
function selectMultiDocumentCandidates(
  candidates: RetrievedChunk[],
  limit: number
): RetrievedChunk[] {
  if (candidates.length <= 1) {
    return candidates.slice(0, limit);
  }

  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const selected: RetrievedChunk[] = [];
  const selectedIds = new Set<string>();
  const seenDocuments = new Set<string>();

  // Round 1: pick the strongest chunk per matching PDF so no relevant PDF is crowded out
  for (const chunk of sorted) {
    if (!seenDocuments.has(chunk.documentId)) {
      seenDocuments.add(chunk.documentId);
      selected.push(chunk);
      selectedIds.add(chunk.chunkId);
      if (selected.length >= limit) {
        return selected;
      }
    }
  }

  // Round 2: fill remaining slots by highest relevance score overall
  for (const chunk of sorted) {
    if (!selectedIds.has(chunk.chunkId)) {
      selected.push(chunk);
      selectedIds.add(chunk.chunkId);
      if (selected.length >= limit) {
        break;
      }
    }
  }

  return selected;
}

/**
 * Retrieves top relevant, current-version chunks strictly scoped to the authenticated user
 * and optionally restricted to a single owned document.
 */
export async function retrieveRelevantChunks(
  ownerId: string,
  query: string,
  options: RetrievalOptions = {}
): Promise<RetrievalResult> {
  const topK = options.topK ?? env.ragTopK;
  const effectiveLimit = options.documentId ? topK : Math.max(topK, 8);
  const threshold = options.similarityThreshold ?? env.ragSimilarityThreshold;

  const activeDocMap = new Map<
    string,
    { originalFilename: string; version: number }
  >();

  if (options.documentId) {
    if (!mongoose.isValidObjectId(options.documentId)) {
      throw new AppError(
        "Invalid document identifier",
        400,
        "INVALID_DOCUMENT_ID"
      );
    }

    const selectedDoc = await DocumentModel.findById(options.documentId).select(
      "_id ownerId originalFilename version status embeddingStatus"
    );

    if (!selectedDoc) {
      throw new AppError("Document not found", 404, "DOCUMENT_NOT_FOUND");
    }

    assertResourceOwnership(selectedDoc.ownerId.toString(), ownerId);

    if (selectedDoc.status !== "ready") {
      throw new AppError(
        "Selected document is not ready for querying",
        400,
        "DOCUMENT_NOT_READY"
      );
    }

    activeDocMap.set(selectedDoc._id.toString(), {
      originalFilename: selectedDoc.originalFilename,
      version: selectedDoc.version,
    });

    if (selectedDoc.embeddingStatus !== "ready") {
      await syncEmbeddingsForDocument(
        selectedDoc._id.toString(),
        ownerId,
        selectedDoc.version
      );
    }
  } else {
    const activeDocs = await DocumentModel.find({
      ownerId,
      status: "ready",
    }).select("_id originalFilename version");

    if (activeDocs.length === 0) {
      return { hasDocuments: false, chunks: [] };
    }

    for (const doc of activeDocs) {
      activeDocMap.set(doc._id.toString(), {
        originalFilename: doc.originalFilename,
        version: doc.version,
      });
    }

    await ensureUserDocumentsEmbedded(ownerId);
  }

  const [queryVector] = await embedTexts([query], "RETRIEVAL_QUERY");

  let rawRows: RawVectorSearchRow[];
  if (testVectorSearchExecutor) {
    rawRows = await testVectorSearchExecutor({
      ownerId,
      documentId: options.documentId,
      queryVector,
      limit: effectiveLimit,
    });
  } else if (options.documentId) {
    const selectedMeta = activeDocMap.get(options.documentId)!;
    rawRows = await executeScopedSingleDocumentSearch({
      ownerId,
      documentId: options.documentId,
      version: selectedMeta.version,
      queryVector,
      limit: effectiveLimit,
    });
  } else {
    rawRows = await executeAtlasVectorSearch({
      ownerId,
      queryVector,
      limit: effectiveLimit,
    });
  }

  const eligible: RetrievedChunk[] = [];

  for (const row of rawRows) {
    if (row.ownerId.toString() !== ownerId) {
      continue;
    }

    const docId = row.documentId.toString();
    if (options.documentId && docId !== options.documentId) {
      continue;
    }

    const activeDoc = activeDocMap.get(docId);
    if (!activeDoc || row.version !== activeDoc.version) {
      continue;
    }

    const score = typeof row.score === "number" ? row.score : 0;
    if (score < threshold) {
      continue;
    }

    eligible.push({
      chunkId: row._id.toString(),
      documentId: docId,
      documentName: activeDoc.originalFilename,
      pageNumber: row.pageNumber,
      chunkIndex: row.chunkIndex,
      text: row.text,
      score,
    });
  }

  const finalChunks = options.documentId
    ? eligible.sort((a, b) => b.score - a.score).slice(0, effectiveLimit)
    : selectMultiDocumentCandidates(eligible, effectiveLimit);

  return {
    hasDocuments: true,
    chunks: finalChunks,
  };
}
