import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { env } from "../config/env";
import { AppError } from "../middleware/errorHandler";

export interface ExtractedPage {
  pageNumber: number;
  text: string;
}

export interface PdfExtractionResult {
  pageCount: number;
  pages: ExtractedPage[];
}

export interface PdfParseLimitsOverride {
  maxFileSizeBytes?: number;
  maxPdfPages?: number;
  maxExtractedTextBytes?: number;
  timeoutMs?: number;
  maxConcurrentPdfParses?: number;
  workerPathOverride?: string;
}

interface PdfWorkerResponse {
  ok: boolean;
  result?: PdfExtractionResult;
  error?: {
    message: string;
    statusCode: number;
    code: string;
  };
}

let activePdfParses = 0;
let testingLimitsOverride: PdfParseLimitsOverride | null = null;

/**
 * Allows automated tests to tune parsing resource/timeout limits deterministically.
 */
export function setPdfParseLimitsForTesting(
  override: PdfParseLimitsOverride | null
): void {
  testingLimitsOverride = override;
}

export function getActivePdfParseCount(): number {
  return activePdfParses;
}

function supportsNativeTypeScriptWorkers(): boolean {
  const [majorStr, minorStr] = process.versions.node.split(".");
  const major = Number(majorStr);
  const minor = Number(minorStr);
  return major > 22 || (major === 22 && minor >= 18);
}

function resolveWorkerSpec(workerPathOverride?: string): {
  workerPath: string;
  execArgv?: string[];
} {
  if (workerPathOverride) {
    if (workerPathOverride.endsWith(".ts") && !supportsNativeTypeScriptWorkers()) {
      const tsxLoaderUrl = pathToFileURL(require.resolve("tsx")).href;
      return {
        workerPath: workerPathOverride,
        execArgv: ["--import", tsxLoaderUrl],
      };
    }
    return { workerPath: workerPathOverride };
  }

  const isTypeScriptRuntime = __filename.endsWith(".ts");
  if (isTypeScriptRuntime) {
    const tsWorkerPath = path.join(__dirname, "pdfParse.worker.ts");
    if (supportsNativeTypeScriptWorkers()) {
      return { workerPath: tsWorkerPath };
    }
    const tsxLoaderUrl = pathToFileURL(require.resolve("tsx")).href;
    return {
      workerPath: tsWorkerPath,
      execArgv: ["--import", tsxLoaderUrl],
    };
  }

  return {
    workerPath: path.join(__dirname, "pdfParse.worker.js"),
  };
}

/**
 * Extracts text page-by-page inside an isolated Worker thread with bounded V8 heap,
 * hard worker termination timeout, incremental extracted-text size checks, and concurrency limits.
 */
export async function extractTextFromPdf(
  filePath: string
): Promise<PdfExtractionResult> {
  const maxConcurrent =
    testingLimitsOverride?.maxConcurrentPdfParses ?? env.maxConcurrentPdfParses;

  if (activePdfParses >= maxConcurrent) {
    throw new AppError(
      "PDF processing is temporarily busy. Please try again shortly.",
      503,
      "PDF_PROCESSING_BUSY"
    );
  }

  activePdfParses += 1;

  const maxFileSizeBytes =
    testingLimitsOverride?.maxFileSizeBytes ?? env.maxFileSizeBytes;
  const maxPdfPages = testingLimitsOverride?.maxPdfPages ?? env.maxPdfPages;
  const maxExtractedTextBytes =
    testingLimitsOverride?.maxExtractedTextBytes ?? env.maxExtractedTextBytes;
  const timeoutMs =
    testingLimitsOverride?.timeoutMs ?? env.maxPdfParseTimeoutMs;

  const { workerPath, execArgv } = resolveWorkerSpec(
    testingLimitsOverride?.workerPathOverride
  );

  let worker: Worker | undefined;
  let timeoutHandle: NodeJS.Timeout | undefined;
  let workerExited = false;

  try {
    return await new Promise<PdfExtractionResult>((resolve, reject) => {
      let settled = false;

      const finishReject = (err: AppError) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
        }
        reject(err);
      };

      const finishResolve = (result: PdfExtractionResult) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
        }
        resolve(result);
      };

      worker = new Worker(workerPath, {
        workerData: {
          filePath,
          maxFileSizeBytes,
          maxPdfPages,
          maxExtractedTextBytes,
        },
        ...(execArgv ? { execArgv } : {}),
        resourceLimits: {
          maxOldGenerationSizeMb: 384,
        },
      });

      timeoutHandle = setTimeout(() => {
        if (!workerExited) {
          void worker?.terminate();
        }
        finishReject(
          new AppError(
            "PDF processing timed out. Please upload a smaller or simpler PDF.",
            408,
            "PDF_PARSE_TIMEOUT"
          )
        );
      }, timeoutMs);
      timeoutHandle.unref();

      worker.once("message", (msg: PdfWorkerResponse) => {
        if (msg.ok && msg.result) {
          finishResolve(msg.result);
          return;
        }
        const errInfo = msg.error;
        finishReject(
          new AppError(
            errInfo?.message ||
              "Unable to process the uploaded PDF. The file may be corrupted or malformed.",
            errInfo?.statusCode || 400,
            errInfo?.code || "INVALID_OR_CORRUPTED_PDF"
          )
        );
      });

      worker.once("error", () => {
        finishReject(
          new AppError(
            "Unable to process the uploaded PDF safely.",
            400,
            "INVALID_OR_CORRUPTED_PDF"
          )
        );
      });

      worker.once("exit", (code) => {
        workerExited = true;
        if (!settled && code !== 0) {
          finishReject(
            new AppError(
              "PDF processing terminated unexpectedly due to resource limits or malformed content.",
              400,
              "INVALID_OR_CORRUPTED_PDF"
            )
          );
        }
      });
    });
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
    if (worker && !workerExited) {
      await worker.terminate().catch(() => undefined);
    }
    activePdfParses = Math.max(0, activePdfParses - 1);
  }
}
