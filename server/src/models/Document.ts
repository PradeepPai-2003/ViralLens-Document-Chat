import mongoose, { type HydratedDocument, Schema, type Types } from "mongoose";

export type DocumentStatus = "processing" | "ready" | "failed" | "deleting";
export type EmbeddingStatus = "pending" | "ready" | "failed";

export interface IDocument {
  ownerId: Types.ObjectId;
  documentKey: string;
  originalFilename: string;
  storedFilename: string;
  storagePath: string;
  mimeType: string;
  fileSize: number;
  pageCount: number;
  chunkCount: number;
  embeddedChunkCount: number;
  embeddingStatus: EmbeddingStatus;
  version: number;
  status: DocumentStatus;
  processingError: string | null;
  staleStoragePaths?: string[];
  replacementLockAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type DocumentRecord = HydratedDocument<IDocument>;

export interface SafeDocument {
  id: string;
  originalFilename: string;
  fileSize: number;
  pageCount: number;
  chunkCount: number;
  embeddedChunkCount: number;
  embeddingStatus: EmbeddingStatus;
  version: number;
  status: DocumentStatus;
  processingError: string | null;
  createdAt: string;
  updatedAt: string;
}

const documentSchema = new Schema<IDocument>(
  {
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Document owner is required"],
      index: true,
    },
    documentKey: {
      type: String,
      required: [true, "Document identity key is required"],
      trim: true,
      lowercase: true,
      maxlength: [255, "Document key must be at most 255 characters"],
    },
    originalFilename: {
      type: String,
      required: [true, "Original filename is required"],
      trim: true,
      maxlength: [255, "Filename must be at most 255 characters"],
    },
    storedFilename: {
      type: String,
      required: [true, "Stored filename is required"],
      select: false,
    },
    storagePath: {
      type: String,
      required: [true, "Storage path is required"],
      select: false,
    },
    mimeType: {
      type: String,
      required: [true, "MIME type is required"],
      default: "application/pdf",
    },
    fileSize: {
      type: Number,
      required: [true, "File size is required"],
      min: [1, "File size must be greater than 0"],
    },
    pageCount: {
      type: Number,
      required: true,
      default: 0,
      min: [0, "Page count cannot be negative"],
    },
    chunkCount: {
      type: Number,
      required: true,
      default: 0,
      min: [0, "Chunk count cannot be negative"],
    },
    embeddedChunkCount: {
      type: Number,
      required: true,
      default: 0,
      min: [0, "Embedded chunk count cannot be negative"],
    },
    embeddingStatus: {
      type: String,
      enum: ["pending", "ready", "failed"],
      required: true,
      default: "pending",
    },
    version: {
      type: Number,
      required: true,
      default: 1,
      min: [1, "Version must be at least 1"],
    },
    status: {
      type: String,
      enum: ["processing", "ready", "failed", "deleting"],
      required: true,
      default: "processing",
    },
    processingError: {
      type: String,
      default: null,
    },
    staleStoragePaths: {
      type: [String],
      default: [],
      select: false,
    },
    replacementLockAt: {
      type: Date,
      default: null,
      select: false,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        delete ret.storedFilename;
        delete ret.storagePath;
        delete ret.staleStoragePaths;
        delete ret.replacementLockAt;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        delete ret.storedFilename;
        delete ret.storagePath;
        delete ret.staleStoragePaths;
        delete ret.replacementLockAt;
        return ret;
      },
    },
  }
);

documentSchema.index({ ownerId: 1, createdAt: -1 });
documentSchema.index({ ownerId: 1, documentKey: 1 }, { unique: true });

/**
 * Projects a Mongoose Document record onto a safe public DTO without internal storage paths.
 */
export function toSafeDocument(doc: DocumentRecord): SafeDocument {
  return {
    id: doc._id.toString(),
    originalFilename: doc.originalFilename,
    fileSize: doc.fileSize,
    pageCount: doc.pageCount,
    chunkCount: doc.chunkCount,
    embeddedChunkCount: doc.embeddedChunkCount ?? 0,
    embeddingStatus: doc.embeddingStatus ?? "pending",
    version: doc.version,
    status: doc.status,
    processingError: doc.processingError,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export const DocumentModel =
  (mongoose.models.Document as mongoose.Model<IDocument> | undefined) ||
  mongoose.model<IDocument>("Document", documentSchema);
