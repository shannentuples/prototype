/**
 * Pagewell access control.
 * Sharing is workspace / space / page level (View, Comment, Edit, Full).
 * Anyone who can open a page sees all of its comments — no per-comment ACLs.
 */
import { getState } from "./store.js";
import type {
  AccessGrant,
  Page,
  PageAccessLevel,
  User,
  UserRole,
} from "./types.js";

const LEVEL_RANK: Record<PageAccessLevel | "none", number> = {
  none: 0,
  view: 1,
  comment: 2,
  edit: 3,
  full: 4,
};

const SCOPE_RANK = { workspace: 1, space: 2, page: 3 } as const;

function subjectMatches(grant: AccessGrant, user: User): boolean {
  const { subject } = grant;
  if (subject.type === "everyone") return true;
  if (subject.type === "user") return subject.userId === user.id;
  if (subject.type === "role") return subject.role === user.role;
  if (subject.type === "group") return user.group === subject.group;
  return false;
}

function grantAppliesToPage(grant: AccessGrant, page: Page): boolean {
  if (grant.scope.type === "workspace") return true;
  if (grant.scope.type === "space") return grant.scope.spaceId === page.spaceId;
  return grant.scope.pageId === page.id;
}

/** Effective access for this user on this page (most specific matching grant wins). */
export function resolvePageAccess(
  user: User,
  page: Page,
  grants: AccessGrant[] = getState().access,
): PageAccessLevel | "none" {
  // Page authors always retain Full on their own pages (overrides space denials).
  if (page.authorId === user.id) return "full";

  const matches = grants.filter(
    (grant) => grantAppliesToPage(grant, page) && subjectMatches(grant, user),
  );
  if (matches.length === 0) return "none";

  matches.sort((a, b) => {
    const scopeDelta = SCOPE_RANK[b.scope.type] - SCOPE_RANK[a.scope.type];
    if (scopeDelta !== 0) return scopeDelta;
    return LEVEL_RANK[b.level] - LEVEL_RANK[a.level];
  });

  return matches[0]!.level;
}

export function canAccessPage(user: User, page: Page): boolean {
  return resolvePageAccess(user, page) !== "none";
}

export function requirePageAccess(user: User, page: Page): PageAccessLevel {
  const level = resolvePageAccess(user, page);
  if (level === "none") {
    throw Object.assign(new Error("You do not have access to this page."), {
      status: 403,
    });
  }
  return level;
}

function atLeast(
  level: PageAccessLevel | "none",
  needed: PageAccessLevel,
): boolean {
  return LEVEL_RANK[level] >= LEVEL_RANK[needed];
}

/** View-only (and anyone with View+) can read + digest. */
export function canViewContent(
  user: User,
  page: Page,
): boolean {
  return atLeast(resolvePageAccess(user, page), "view");
}

/** Comment access or higher can add comments (view_only never writes). */
export function canComment(user: User, page: Page): boolean {
  if (user.role === "view_only") return false;
  return atLeast(resolvePageAccess(user, page), "comment");
}

export function canRequestReview(user: User, page: Page): boolean {
  if (user.role === "view_only") return false;
  const level = resolvePageAccess(user, page);
  return (
    atLeast(level, "edit") && (user.role === "author" || user.role === "admin")
  );
}

export function canEditPage(user: User, page: Page): boolean {
  if (user.role === "view_only") return false;
  const level = resolvePageAccess(user, page);
  return (
    atLeast(level, "edit") && (user.role === "author" || user.role === "admin")
  );
}

export function canReview(user: User, page: Page): boolean {
  if (user.role === "view_only") return false;
  const level = resolvePageAccess(user, page);
  return (
    atLeast(level, "view") &&
    (user.role === "reviewer" || user.role === "admin")
  );
}

export function canViewAdminAudit(user: User): boolean {
  return user.role === "admin";
}

export function canGenerateDigest(user: User, page: Page): boolean {
  return canViewContent(user, page);
}

export function pagesVisibleToUser(user: User, pages: Page[]): Page[] {
  return pages.filter((page) => canAccessPage(user, page));
}

/**
 * People who can be reassigned onto a review: Comment+ access, not already
 * on the review, and able to act as a reviewer (reviewer or admin role).
 */
export function listReassignCandidates(page: Page): User[] {
  const { users, reviews } = getState();
  const review = reviews.find((row) => row.pageId === page.id && row.active);
  const onReview = new Set(review?.reviewerIds ?? []);
  return users.filter(
    (user) =>
      !onReview.has(user.id) &&
      canComment(user, page) &&
      (user.role === "reviewer" || user.role === "admin"),
  );
}

export function accessLabel(level: PageAccessLevel | "none"): string {
  if (level === "none") return "No access";
  if (level === "view") return "View";
  if (level === "comment") return "Comment";
  if (level === "edit") return "Edit";
  return "Full access";
}

export type { UserRole };
