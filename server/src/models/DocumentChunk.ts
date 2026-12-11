import mongoose, { type HydratedDocument, Schema, type Types } from "mongoose";

export interface IDocumentChunk {
  documentId: Types.ObjectId;
  ownerId: Types.ObjectId;
  text: string;
  pageNumber: number;
  chunkIndex: number;
  version: number;
  contentHash?: string;
  embedding?: number[];
  embeddingModel?: string;
  embeddingDimensions?: number;
  createdAt: Date;
  updatedAt: Date;
}

export type DocumentChunkRecord = HydratedDocument<IDocumentChunk>;

export interface SafeDocumentChunk {
  id: string;
  documentId: string;
  text: string;
  pageNumber: number;
  chunkIndex: number;
}

const documentChunkSchema = new Schema<IDocumentChunk>(
  {
    documentId: {
      type: Schema.Types.ObjectId,
      ref: "Document",
      required: [true, "Document reference is required"],
    },
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Owner reference is required"],
    },
    text: {
      type: String,
      required: [true, "Chunk text is required"],
      trim: true,
    },
    pageNumber: {
      type: Number,
      required: [true, "Page number is required"],
      min: [1, "Page number must be at least 1"],
    },
    chunkIndex: {
      type: Number,
      required: [true, "Chunk index is required"],
      min: [0, "Chunk index cannot be negative"],
    },
    version: {
      type: Number,
      required: true,
      default: 1,
      min: [1, "Version must be at least 1"],
    },
    contentHash: {
      type: String,
      required: false,
    },
    embedding: {
      type: [Number],
      required: false,
      select: false,
    },
    embeddingModel: {
      type: String,
      required: false,
    },
    embeddingDimensions: {
      type: Number,
      required: false,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        delete ret.embedding;
        return ret;
      },
    },
  }
);

documentChunkSchema.index({ documentId: 1, version: 1, chunkIndex: 1 });
documentChunkSchema.index({ ownerId: 1, documentId: 1 });
documentChunkSchema.index({ ownerId: 1, version: 1, documentId: 1 });

export function toSafeDocumentChunk(
  chunk: DocumentChunkRecord
): SafeDocumentChunk {
  return {
    id: chunk._id.toString(),
    documentId: chunk.documentId.toString(),
    text: chunk.text,
    pageNumber: chunk.pageNumber,
    chunkIndex: chunk.chunkIndex,
  };
}

export const DocumentChunk =
  (mongoose.models.DocumentChunk as
    | mongoose.Model<IDocumentChunk>
    | undefined) ||
  mongoose.model<IDocumentChunk>("DocumentChunk", documentChunkSchema);
