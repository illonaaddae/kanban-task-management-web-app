import type { Types } from "mongoose";
import { User, type IUser, type UserDocument } from "../models/User";

export type UserId = string | Types.ObjectId;

export interface CreateUserInput {
  name: string;
  email: string;
  password?: string;
  role?: IUser["role"];
  themePreference?: IUser["themePreference"];
  avatar?: string;
  googleId?: string;
  emailVerified?: boolean;
  emailVerificationTokenHash?: string;
  emailVerificationExpiresAt?: Date;
}

/**
 * Fields a client may change on an existing user.
 *
 * `password` is deliberately excluded: findByIdAndUpdate bypasses the
 * pre-save hook, so routing a password through here would store it in
 * plaintext. Use setPassword() instead.
 */
export type UpdateUserInput = Partial<
  Pick<IUser, "name" | "themePreference" | "avatar" | "role">
>;

export const userRepository = {
  create(data: CreateUserInput): Promise<UserDocument> {
    return User.create(data);
  },

  findById(id: UserId): Promise<UserDocument | null> {
    return User.findById(id).exec();
  },

  findByEmail(email: string): Promise<UserDocument | null> {
    return User.findOne({ email: email.toLowerCase() }).exec();
  },

  /** Includes the hash - only for login. `password` is `select: false`. */
  findByEmailWithPassword(email: string): Promise<UserDocument | null> {
    return User.findOne({ email: email.toLowerCase() })
      .select("+password")
      .exec();
  },

  findByIdWithPassword(id: UserId): Promise<UserDocument | null> {
    return User.findById(id).select("+password").exec();
  },

  findByGoogleId(googleId: string): Promise<UserDocument | null> {
    return User.findOne({ googleId }).exec();
  },

  existsByEmail(email: string): Promise<boolean> {
    return User.exists({ email: email.toLowerCase() }).then(Boolean);
  },

  findAll(): Promise<UserDocument[]> {
    return User.find().sort({ createdAt: -1 }).exec();
  },

  updateById(id: UserId, updates: UpdateUserInput): Promise<UserDocument | null> {
    return User.findByIdAndUpdate(id, updates, {
      returnDocument: "after",
      runValidators: true,
    }).exec();
  },

  /**
   * Sets a new password through save() so the pre-save bcrypt hook runs.
   * Returns null when the user does not exist.
   */
  async setPassword(id: UserId, plainPassword: string): Promise<UserDocument | null> {
    const user = await User.findById(id).select("+password").exec();
    if (!user) return null;

    user.password = plainPassword;
    await user.save();
    return user;
  },

  /** Invalidates every outstanding refresh token for this user. */
  async incrementTokenVersion(id: UserId): Promise<UserDocument | null> {
    return User.findByIdAndUpdate(
      id,
      { $inc: { tokenVersion: 1 } },
      { returnDocument: "after" },
    ).exec();
  },

  /**
   * Links a Google identity to an existing account whose address Google has
   * verified, and marks that address verified.
   *
   * When the account had *not* proved ownership of the address, whoever set its
   * password may not be the Google user now claiming it (a pre-registered
   * squatter). In that case the password is removed and tokenVersion bumped, so
   * the Google user ends up the only one who can sign in and every session the
   * squatter held is revoked.
   */
  async linkGoogleId(user: UserDocument, googleId: string): Promise<UserDocument | null> {
    if (user.emailVerified) {
      return User.findByIdAndUpdate(
        user._id,
        { $set: { googleId } },
        { returnDocument: "after" },
      ).exec();
    }

    // Conditional on still being unverified: if the owner verified in between,
    // their password is legitimately theirs and must not be wiped.
    const reclaimed = await User.findOneAndUpdate(
      { _id: user._id, emailVerified: { $ne: true } },
      {
        $set: { googleId, emailVerified: true },
        $unset: {
          password: 1,
          emailVerificationTokenHash: 1,
          emailVerificationExpiresAt: 1,
        },
        $inc: { tokenVersion: 1 },
      },
      { returnDocument: "after" },
    ).exec();

    return (
      reclaimed ??
      User.findByIdAndUpdate(user._id, { $set: { googleId } }, { returnDocument: "after" }).exec()
    );
  },

  /** Marks the address verified when Google vouches for it on a returning sign-in. */
  markEmailVerified(id: UserId): Promise<UserDocument | null> {
    return User.findByIdAndUpdate(
      id,
      {
        $set: { emailVerified: true },
        $unset: { emailVerificationTokenHash: 1, emailVerificationExpiresAt: 1 },
      },
      { returnDocument: "after" },
    ).exec();
  },

  /**
   * Stores a new verification token. With `replaceIfExpiresBy`, an outstanding
   * token expiring after that date is kept and null is returned instead, which
   * is how resends are throttled without a separate timestamp.
   */
  setEmailVerificationToken(
    id: UserId,
    tokenHash: string,
    expiresAt: Date,
    replaceIfExpiresBy?: Date,
  ): Promise<UserDocument | null> {
    const filter = replaceIfExpiresBy
      ? {
          _id: id,
          $or: [
            { emailVerificationExpiresAt: { $exists: false } },
            { emailVerificationExpiresAt: { $lte: replaceIfExpiresBy } },
          ],
        }
      : { _id: id };
    return User.findOneAndUpdate(
      filter,
      {
        $set: {
          emailVerificationTokenHash: tokenHash,
          emailVerificationExpiresAt: expiresAt,
        },
      },
      { returnDocument: "after" },
    ).exec();
  },

  /**
   * Consumes a verification token: single use, and only while unexpired.
   * Returns null for an unknown, used or expired token.
   */
  consumeEmailVerificationToken(tokenHash: string): Promise<UserDocument | null> {
    return User.findOneAndUpdate(
      {
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpiresAt: { $gt: new Date() },
      },
      {
        $set: { emailVerified: true },
        $unset: { emailVerificationTokenHash: 1, emailVerificationExpiresAt: 1 },
      },
      { returnDocument: "after" },
    ).exec();
  },

  deleteById(id: UserId): Promise<UserDocument | null> {
    return User.findByIdAndDelete(id).exec();
  },
};

export default userRepository;
