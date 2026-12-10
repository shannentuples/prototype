/**
 * Permission helpers for Pagewell.
 * Interview talking point: filter comments HERE before any Claude call.
 */
import type { Comment, CommentAudience, User, UserRole } from "./types.js";

const AUDIENCE_RANK: Record<CommentAudience, number> = {
  everyone: 0,
  reviewers: 1,
  author_admin: 2,
};

/** Max audience rank this role may see. */
export function maxAudienceForRole(role: UserRole): number {
  switch (role) {
    case "view_only":
      return AUDIENCE_RANK.everyone;
    case "reviewer":
      return AUDIENCE_RANK.reviewers;
    case "author":
    case "admin":
      return AUDIENCE_RANK.author_admin;
    default:
      return AUDIENCE_RANK.everyone;
  }
}

export function canSeeComment(user: User, comment: Comment): boolean {
  return AUDIENCE_RANK[comment.audience] <= maxAudienceForRole(user.role);
}

export function filterCommentsForUser(user: User, comments: Comment[]): Comment[] {
  return comments.filter((c) => canSeeComment(user, c));
}

export function canRequestReview(user: User): boolean {
  return user.role === "author" || user.role === "admin";
}

export function canEditPage(user: User): boolean {
  return user.role === "author" || user.role === "admin";
}

export function canReview(user: User): boolean {
  return user.role === "reviewer" || user.role === "admin";
}

export function canViewAdminAudit(user: User): boolean {
  return user.role === "admin";
}

export function canGenerateDigest(user: User): boolean {
  // View-only can open digest UI, but only on comments they can see (often few).
  return true;
}
