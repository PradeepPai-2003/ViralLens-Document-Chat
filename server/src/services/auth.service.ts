import bcrypt from "bcrypt";
import jwt, { type JwtPayload } from "jsonwebtoken";
import mongoose from "mongoose";
import { env } from "../config/env";
import { AppError } from "../middleware/errorHandler";
import { type SafeUser, toSafeUser, User } from "../models/User";
import type { LoginInput, RegisterInput } from "../validators/auth.validator";

const BCRYPT_SALT_ROUNDS = 12;
// Valid bcrypt hash used for constant-time comparison when email does not exist
const DUMMY_PASSWORD_HASH =
  "$2b$12$C6UzMDM.H6dfI/f/IKxGhu5f5a5vH6l1U1jK2h8K7sV8w9mP2vW2K";

export interface AuthTokenPayload extends JwtPayload {
  sub: string;
  tokenVersion: number;
}

export interface AuthResult {
  user: SafeUser;
  token: string;
}

function getJwtSecret(): string {
  if (!env.jwtSecret) {
    throw new AppError(
      "Authentication service is not configured",
      500,
      "AUTH_CONFIG_ERROR"
    );
  }
  return env.jwtSecret;
}

export function signAuthToken(userId: string, tokenVersion: number): string {
  return jwt.sign({ sub: userId, tokenVersion }, getJwtSecret(), {
    expiresIn: env.jwtExpiresIn as jwt.SignOptions["expiresIn"],
  });
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (
      typeof decoded === "string" ||
      !decoded ||
      typeof decoded.sub !== "string" ||
      typeof decoded.tokenVersion !== "number" ||
      !Number.isInteger(decoded.tokenVersion) ||
      decoded.tokenVersion < 0
    ) {
      throw new AppError(
        "Invalid authentication token",
        401,
        "INVALID_TOKEN"
      );
    }
    return decoded as AuthTokenPayload;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(
      "Invalid or expired authentication token",
      401,
      "INVALID_TOKEN"
    );
  }
}

export async function registerUser(input: RegisterInput): Promise<AuthResult> {
  const normalizedEmail = input.email.trim().toLowerCase();

  const existingUser = await User.exists({ email: normalizedEmail });
  if (existingUser) {
    throw new AppError(
      "An account with this email already exists",
      409,
      "EMAIL_ALREADY_EXISTS"
    );
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_SALT_ROUNDS);

  const user = await User.create({
    name: input.name.trim(),
    email: normalizedEmail,
    passwordHash,
  });

  const token = signAuthToken(user._id.toString(), user.tokenVersion ?? 0);
  return {
    user: toSafeUser(user),
    token,
  };
}

export async function loginUser(input: LoginInput): Promise<AuthResult> {
  const normalizedEmail = input.email.trim().toLowerCase();

  const user = await User.findOne({ email: normalizedEmail }).select(
    "+passwordHash"
  );

  const hashToVerify = user ? user.passwordHash : DUMMY_PASSWORD_HASH;
  const passwordMatches = await bcrypt.compare(input.password, hashToVerify);

  if (!user || !passwordMatches) {
    throw new AppError(
      "Invalid email or password",
      401,
      "INVALID_CREDENTIALS"
    );
  }

  const token = signAuthToken(user._id.toString(), user.tokenVersion ?? 0);
  return {
    user: toSafeUser(user),
    token,
  };
}

/**
 * Loads the user and verifies that the token's `tokenVersion` matches the active DB version.
 */
export async function getAuthenticatedUser(
  userId: string,
  expectedTokenVersion: number
): Promise<SafeUser> {
  if (!mongoose.isValidObjectId(userId)) {
    throw new AppError(
      "Authentication required",
      401,
      "AUTHENTICATION_REQUIRED"
    );
  }

  const user = await User.findById(userId);
  if (!user) {
    throw new AppError(
      "Authentication required",
      401,
      "AUTHENTICATION_REQUIRED"
    );
  }

  const currentTokenVersion = user.tokenVersion ?? 0;
  if (expectedTokenVersion !== currentTokenVersion) {
    throw new AppError(
      "Authentication session has been revoked. Please log in again.",
      401,
      "TOKEN_REVOKED"
    );
  }

  return toSafeUser(user);
}

/**
 * Atomically increments the user's `tokenVersion` when the presented token matches
 * the current version, revoking all previously issued sessions for that user.
 */
export async function revokeUserTokenVersion(
  userId: string,
  expectedTokenVersion: number
): Promise<void> {
  if (!mongoose.isValidObjectId(userId)) {
    return;
  }

  await User.updateOne(
    {
      _id: userId,
      $or: [
        { tokenVersion: expectedTokenVersion },
        ...(expectedTokenVersion === 0
          ? [{ tokenVersion: { $exists: false } }]
          : []),
      ],
    },
    { $inc: { tokenVersion: 1 } }
  );
}
