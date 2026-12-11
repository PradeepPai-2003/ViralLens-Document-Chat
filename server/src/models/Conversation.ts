import mongoose, { type HydratedDocument, Schema, type Types } from "mongoose";

export type ConversationScopeType = "all" | "document";

export interface IConversation {
  ownerId: Types.ObjectId;
  scopeType: ConversationScopeType;
  documentId: Types.ObjectId | null;
  documentName: string | null;
  title: string;
  messageCount: number;
  lastMessageAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type ConversationRecord = HydratedDocument<IConversation>;

export interface SafeConversation {
  id: string;
  scopeType: ConversationScopeType;
  documentId: string | null;
  documentName: string | null;
  title: string;
  messageCount: number;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
}

const conversationSchema = new Schema<IConversation>(
  {
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Conversation owner is required"],
      index: true,
    },
    scopeType: {
      type: String,
      enum: ["all", "document"],
      required: true,
      default: "all",
    },
    documentId: {
      type: Schema.Types.ObjectId,
      ref: "Document",
      default: null,
    },
    documentName: {
      type: String,
      trim: true,
      default: null,
    },
    title: {
      type: String,
      required: [true, "Conversation title is required"],
      trim: true,
      maxlength: [120, "Conversation title must be at most 120 characters"],
      default: "New conversation",
    },
    messageCount: {
      type: Number,
      required: true,
      default: 0,
      min: [0, "Message count cannot be negative"],
    },
    lastMessageAt: {
      type: Date,
      required: true,
      default: Date.now,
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

conversationSchema.index({ ownerId: 1, lastMessageAt: -1 });
conversationSchema.index({
  ownerId: 1,
  scopeType: 1,
  documentId: 1,
  lastMessageAt: -1,
});

export function toSafeConversation(
  conversation: ConversationRecord
): SafeConversation {
  return {
    id: conversation._id.toString(),
    scopeType: conversation.scopeType ?? "all",
    documentId: conversation.documentId
      ? conversation.documentId.toString()
      : null,
    documentName: conversation.documentName ?? null,
    title: conversation.title,
    messageCount: conversation.messageCount,
    lastMessageAt: conversation.lastMessageAt.toISOString(),
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
  };
}

export const Conversation =
  (mongoose.models.Conversation as
    | mongoose.Model<IConversation>
    | undefined) ||
  mongoose.model<IConversation>("Conversation", conversationSchema);
