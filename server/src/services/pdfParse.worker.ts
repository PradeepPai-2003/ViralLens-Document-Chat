import fs from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";

interface ExtractedPage {
  pageNumber: number;
  text: string;
}

interface PdfWorkerInput {
  filePath: string;
  maxFileSizeBytes: number;
  maxPdfPages: number;
  maxExtractedTextBytes: number;
}

interface PdfWorkerResponse {
  ok: boolean;
  result?: {
    pageCount: number;
    pages: ExtractedPage[];
  };
  error?: {
    message: string;
    statusCode: number;
    code: string;
  };
}

interface PdfTextItemLike {
  str?: string;
  hasEOL?: boolean;
  width?: number;
  height?: number;
  transform?: number[];
}

class WorkerAppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function formatPageTextItems(items: unknown[]): string {
  const segments: string[] = [];
  let prevXEnd: number | null = null;
  let prevY: number | null = null;
  let prevLineHeight = 12;

  for (const rawItem of items) {
    const item = rawItem as PdfTextItemLike;
    if (typeof item.str !== "string") {
      continue;
    }

    const text = item.str;
    const transform = Array.isArray(item.transform) ? item.transform : null;
    const x =
      transform && typeof transform[4] === "number" ? transform[4] : null;
    const y =
      transform && typeof transform[5] === "number" ? transform[5] : null;
    const height =
      typeof item.height === "number" && item.height > 0
        ? item.height
        : transform && typeof transform[3] === "number" && transform[3] > 0
          ? Math.abs(transform[3])
          : prevLineHeight;
    const width = typeof item.width === "number" ? item.width : 0;

    if (prevY !== null && y !== null) {
      const yDiff = Math.abs(prevY - y);
      const effectiveLineHeight = Math.max(prevLineHeight, height, 8);

      if (yDiff > effectiveLineHeight * 1.65) {
        segments.push("\n\n");
      } else if (yDiff > effectiveLineHeight * 0.4) {
        segments.push("\n");
      } else if (prevXEnd !== null && x !== null) {
        const xGap = x - prevXEnd;
        if (xGap > effectiveLineHeight * 1.5) {
          segments.push("\t");
        } else if (xGap > effectiveLineHeight * 0.2 && !text.startsWith(" ")) {
          segments.push(" ");
        }
      }
    }

    segments.push(text);

    if (item.hasEOL) {
      segments.push("\n");
      prevXEnd = null;
    } else if (x !== null) {
      prevXEnd = x + width;
    }

    if (y !== null) {
      prevY = y;
    }
    prevLineHeight = height;
  }

  return segments
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

interface PdfPageLike {
  getTextContent: () => Promise<{ items: unknown[] }>;
  cleanup: () => void;
}

interface PdfDocumentLike {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPageLike>;
  destroy: () => Promise<void>;
}

interface PdfLoadingTaskLike {
  promise: Promise<PdfDocumentLike>;
  destroy: () => Promise<void>;
}

async function runExtraction(input: PdfWorkerInput): Promise<void> {
  const send = (payload: PdfWorkerResponse) => {
    parentPort?.postMessage(payload);
  };

  let loadingTask: PdfLoadingTaskLike | undefined;
  let pdfDocument: PdfDocumentLike | undefined;

  try {
    const stats = await fs.stat(input.filePath);
    if (stats.size <= 0) {
      throw new WorkerAppError(
        "Uploaded PDF file is empty",
        400,
        "EMPTY_PDF_FILE"
      );
    }
    if (stats.size > input.maxFileSizeBytes) {
      throw new WorkerAppError(
        "Uploaded PDF exceeds the maximum allowed file size limit",
        413,
        "FILE_TOO_LARGE"
      );
    }

    const fileBuffer = await fs.readFile(input.filePath);
    if (fileBuffer.length === 0) {
      throw new WorkerAppError(
        "Uploaded PDF file is empty",
        400,
        "EMPTY_PDF_FILE"
      );
    }

    const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.mjs");

    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(fileBuffer),
      useWorkerFetch: false,
      disableFontFace: true,
      verbosity: 0,
    });

    pdfDocument = await loadingTask.promise;
    if (!pdfDocument) {
      throw new WorkerAppError(
        "Unable to process the uploaded PDF.",
        400,
        "INVALID_OR_CORRUPTED_PDF"
      );
    }
    const pageCount = pdfDocument.numPages;

    if (pageCount < 1) {
      throw new WorkerAppError(
        "Uploaded PDF contains no pages",
        400,
        "EMPTY_PDF_FILE"
      );
    }

    if (pageCount > input.maxPdfPages) {
      throw new WorkerAppError(
        `PDF exceeds the maximum allowed limit of ${input.maxPdfPages} pages`,
        400,
        "PDF_PAGE_LIMIT_EXCEEDED"
      );
    }

    const pages: ExtractedPage[] = [];
    let totalExtractedBytes = 0;

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const page = await pdfDocument.getPage(pageNumber);
      try {
        const textContent = await page.getTextContent();
        const pageText = formatPageTextItems(textContent.items);
        if (pageText.length > 0) {
          totalExtractedBytes += Buffer.byteLength(pageText, "utf8");
          if (totalExtractedBytes > input.maxExtractedTextBytes) {
            throw new WorkerAppError(
              "PDF extracted text exceeds the maximum allowed text size limit",
              413,
              "PDF_TEXT_LIMIT_EXCEEDED"
            );
          }
          pages.push({ pageNumber, text: pageText });
        }
      } finally {
        page.cleanup();
      }
    }

    if (pages.length === 0) {
      throw new WorkerAppError(
        "No extractable text was found in this PDF (scanned or image-only PDFs are not supported)",
        400,
        "EMPTY_PDF_CONTENT"
      );
    }

    send({
      ok: true,
      result: {
        pageCount,
        pages,
      },
    });
  } catch (error) {
    if (error instanceof WorkerAppError) {
      send({
        ok: false,
        error: {
          message: error.message,
          statusCode: error.statusCode,
          code: error.code,
        },
      });
      return;
    }

    send({
      ok: false,
      error: {
        message:
          "Unable to process the uploaded PDF. The file may be corrupted, encrypted, or malformed.",
        statusCode: 400,
        code: "INVALID_OR_CORRUPTED_PDF",
      },
    });
  } finally {
    if (pdfDocument) {
      await pdfDocument.destroy().catch(() => undefined);
    }
    if (loadingTask) {
      await loadingTask.destroy().catch(() => undefined);
    }
  }
}

void runExtraction(workerData as PdfWorkerInput);
