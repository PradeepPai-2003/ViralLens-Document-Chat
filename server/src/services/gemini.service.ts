import { GoogleGenAI, type Schema, Type } from "@google/genai";
import { env } from "../config/env";
import { AppError } from "../middleware/errorHandler";
import { logger } from "../utils/logger";

export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

export interface GeminiProvider {
  embedTexts(texts: string[], taskType: EmbeddingTaskType): Promise<number[][]>;
  generateGroundedJson(
    systemInstruction: string,
    userPrompt: string
  ): Promise<string>;
}

const EMBEDDING_BATCH_SIZE = 20;
const MAX_CHAT_OUTPUT_TOKENS = 4096;

const GROUNDED_JSON_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    answer: { type: Type.STRING },
    grounded: { type: Type.BOOLEAN },
    citedChunkIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: ["answer", "grounded", "citedChunkIds"],
};

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;
let testProviderOverride: GeminiProvider | null = null;

export function isGeminiConfigured(): boolean {
  return Boolean(testProviderOverride || env.geminiApiKey);
}

/**
 * Allows automated tests to inject a deterministic Gemini mock provider.
 */
export function setGeminiProviderForTesting(
  provider: GeminiProvider | null
): void {
  testProviderOverride = provider;
}

function getClient(): GoogleGenAI {
  if (!env.geminiApiKey) {
    throw new AppError(
      "Gemini API key is not configured on the server",
      503,
      "AI_NOT_CONFIGURED"
    );
  }

  if (!cachedClient || cachedApiKey !== env.geminiApiKey) {
    cachedClient = new GoogleGenAI({ apiKey: env.geminiApiKey });
    cachedApiKey = env.geminiApiKey;
  }

  return cachedClient;
}

function extractStatusCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const maybeErr = error as { status?: unknown; code?: unknown };
  if (typeof maybeErr.status === "number") {
    return maybeErr.status;
  }
  if (typeof maybeErr.code === "number") {
    return maybeErr.code;
  }
  return undefined;
}

function mapGeminiError(error: unknown, operation: string): AppError {
  if (error instanceof AppError) {
    return error;
  }

  const status = extractStatusCode(error);
  const rawMessage = error instanceof Error ? error.message : String(error);
  const lower = rawMessage.toLowerCase();

  logger.error(`Gemini ${operation} failed`, {
    status,
    message: rawMessage.slice(0, 200),
  });

  if (
    error instanceof Error &&
    (error.name === "AbortError" ||
      error.name === "TimeoutError" ||
      lower.includes("timeout") ||
      lower.includes("timed out") ||
      lower.includes("aborted"))
  ) {
    return new AppError(
      "AI service request timed out. Please try again.",
      504,
      "AI_TIMEOUT"
    );
  }

  if (
    status === 429 ||
    lower.includes("quota") ||
    lower.includes("rate limit") ||
    lower.includes("resource_exhausted")
  ) {
    return new AppError(
      "AI service quota or rate limit reached. Please try again shortly.",
      429,
      "AI_QUOTA_EXCEEDED"
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes("api key") ||
    lower.includes("permission_denied")
  ) {
    return new AppError(
      "AI service authentication failed. Please verify server configuration.",
      502,
      "AI_PROVIDER_ERROR"
    );
  }

  if (
    status === 404 ||
    lower.includes("not found") ||
    lower.includes("no longer available")
  ) {
    return new AppError(
      "Configured AI model is unavailable. Please verify GEMINI_CHAT_MODEL or GEMINI_EMBEDDING_MODEL.",
      502,
      "AI_MODEL_UNAVAILABLE"
    );
  }

  if (
    status === 503 ||
    lower.includes("high demand") ||
    lower.includes("unavailable")
  ) {
    return new AppError(
      "AI service is temporarily busy. Please try again shortly.",
      503,
      "AI_UNAVAILABLE"
    );
  }

  return new AppError(
    "AI service encountered an error while processing your request.",
    502,
    "AI_PROVIDER_ERROR"
  );
}

const liveGeminiProvider: GeminiProvider = {
  async embedTexts(
    texts: string[],
    taskType: EmbeddingTaskType
  ): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }

    const client = getClient();
    const vectors: number[][] = [];

    try {
      for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
        const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE);
        const response = await client.models.embedContent({
          model: env.geminiEmbeddingModel,
          contents: batch,
          config: {
            taskType,
            outputDimensionality: env.embeddingDimensions,
            abortSignal: AbortSignal.timeout(env.geminiTimeoutMs),
            httpOptions: { timeout: env.geminiTimeoutMs },
          },
        });

        const embeddings = response.embeddings ?? [];
        if (embeddings.length !== batch.length) {
          throw new AppError(
            "Embedding provider returned an unexpected vector count",
            502,
            "AI_PROVIDER_ERROR"
          );
        }

        for (const item of embeddings) {
          if (!item.values || item.values.length !== env.embeddingDimensions) {
            throw new AppError(
              "Embedding provider returned invalid vector dimensions",
              502,
              "AI_PROVIDER_ERROR"
            );
          }
          vectors.push(item.values);
        }
      }

      return vectors;
    } catch (error) {
      throw mapGeminiError(error, "embedding");
    }
  },

  async generateGroundedJson(
    systemInstruction: string,
    userPrompt: string
  ): Promise<string> {
    const client = getClient();

    try {
      const response = await client.models.generateContent({
        model: env.geminiChatModel,
        contents: userPrompt,
        config: {
          systemInstruction,
          temperature: 0.1,
          maxOutputTokens: MAX_CHAT_OUTPUT_TOKENS,
          responseMimeType: "application/json",
          responseSchema: GROUNDED_JSON_RESPONSE_SCHEMA,
          abortSignal: AbortSignal.timeout(env.geminiTimeoutMs),
          httpOptions: { timeout: env.geminiTimeoutMs },
        },
      });

      const text = response.text?.trim();
      if (!text) {
        throw new AppError(
          "AI service returned an empty response",
          502,
          "AI_PROVIDER_ERROR"
        );
      }
      return text;
    } catch (error) {
      throw mapGeminiError(error, "generation");
    }
  },
};

export async function embedTexts(
  texts: string[],
  taskType: EmbeddingTaskType
): Promise<number[][]> {
  const provider = testProviderOverride ?? liveGeminiProvider;
  try {
    return await provider.embedTexts(texts, taskType);
  } catch (error) {
    throw mapGeminiError(error, "embedding");
  }
}

export async function generateGroundedJson(
  systemInstruction: string,
  userPrompt: string
): Promise<string> {
  const provider = testProviderOverride ?? liveGeminiProvider;
  try {
    return await provider.generateGroundedJson(systemInstruction, userPrompt);
  } catch (error) {
    throw mapGeminiError(error, "generation");
  }
}
