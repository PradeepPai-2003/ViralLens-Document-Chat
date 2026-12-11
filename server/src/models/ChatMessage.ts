import mongoose, { type HydratedDocument, Schema, type Types } from "mongoose";

export type ChatMessageRole = "user" | "assistant";

export interface IMessageCitation {
  documentId: Types.ObjectId;
  documentName: string;
  pageNumber: number;
  chunkIndex: number;
  excerpt: string;
  score: number;
}

export interface IChatMessage {
  conversationId: Types.ObjectId;
  ownerId: Types.ObjectId;
  role: ChatMessageRole;
  content: string;
  citations: IMessageCitation[];
  createdAt: Date;
  updatedAt: Date;
}

export type ChatMessageRecord = HydratedDocument<IChatMessage>;

export interface SafeMessageCitation {
  documentId: string;
  documentName: string;
  pageNumber: number;
  chunkIndex: number;
  excerpt: string;
  score: number;
}

export interface SafeChatMessage {
  id: string;
  conversationId: string;
  role: ChatMessageRole;
  content: string;
  citations: SafeMessageCitation[];
  createdAt: string;
}

const messageCitationSchema = new Schema<IMessageCitation>(
  {
    documentId: {
      type: Schema.Types.ObjectId,
      ref: "Document",
      required: true,
    },
    documentName: {
      type: String,
      required: true,
      trim: true,
    },
    pageNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    chunkIndex: {
      type: Number,
      required: true,
      min: 0,
    },
    excerpt: {
      type: String,
      required: true,
      trim: true,
    },
    score: {
      type: Number,
      required: true,
    },
  },
  { _id: false }
);

const chatMessageSchema = new Schema<IChatMessage>(
  {
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: "Conversation",
      required: [true, "Conversation reference is required"],
    },
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Owner reference is required"],
    },
    role: {
      type: String,
      enum: ["user", "assistant"],
      required: [true, "Message role is required"],
    },
    content: {
      type: String,
      required: [true, "Message content is required"],
      trim: true,
    },
    citations: {
      type: [messageCitationSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

chatMessageSchema.index({ conversationId: 1, createdAt: 1 });
chatMessageSchema.index({ ownerId: 1, conversationId: 1 });
chatMessageSchema.index({ ownerId: 1, "citations.documentId": 1 });

export function toSafeChatMessage(
  message: ChatMessageRecord
): SafeChatMessage {
  return {
    id: message._id.toString(),
    conversationId: message.conversationId.toString(),
    role: message.role,
    content: message.content,
    citations: (message.citations || []).map((c) => ({
      documentId: c.documentId.toString(),
      documentName: c.documentName,
      pageNumber: c.pageNumber,
      chunkIndex: c.chunkIndex,
      excerpt: c.excerpt,
      score: c.score,
    })),
    createdAt: message.createdAt.toISOString(),
  };
}

export const ChatMessage =
  (mongoose.models.ChatMessage as
    | mongoose.Model<IChatMessage>
    | undefined) ||
  mongoose.model<IChatMessage>("ChatMessage", chatMessageSchema);
