import { z } from "zod";

export const chatRequestSchema = z
  .object({
    question: z
      .string({ required_error: "Question is required" })
      .trim()
      .min(1, "Question cannot be empty")
      .max(2000, "Question must be at most 2000 characters"),
    conversationId: z.string().trim().optional(),
    scope: z.enum(["all", "document"]).optional(),
    documentId: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    const resolvedScope =
      data.scope ?? (data.documentId ? "document" : "all");

    if (resolvedScope === "document" && !data.documentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["documentId"],
        message: "A document ID is required when asking about a single PDF",
      });
    }

    if (resolvedScope === "all" && data.documentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["documentId"],
        message: "documentId cannot be specified in All Documents mode",
      });
    }
  });

export type ChatRequestInput = z.infer<typeof chatRequestSchema>;
