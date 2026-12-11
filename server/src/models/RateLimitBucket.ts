import mongoose, { type HydratedDocument, Schema } from "mongoose";

export interface IRateLimitBucket {
  key: string;
  count: number;
  expiresAt: Date;
}

export type RateLimitBucketDocument = HydratedDocument<IRateLimitBucket>;

const rateLimitBucketSchema = new Schema<IRateLimitBucket>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
    },
    count: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    versionKey: false,
  }
);

// Automatically remove expired rate-limit windows via MongoDB TTL background sweep
rateLimitBucketSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimitBucket =
  (mongoose.models.RateLimitBucket as
    | mongoose.Model<IRateLimitBucket>
    | undefined) ||
  mongoose.model<IRateLimitBucket>("RateLimitBucket", rateLimitBucketSchema);
