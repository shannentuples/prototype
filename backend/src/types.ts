/**
 * Pagewell domain types.
 * Access is workspace / space / page level — not per-comment.
 */

export type UserRole = "author" | "reviewer" | "admin" | "view_only";

/** Pagewell sharing levels (View → Full). */
export type PageAccessLevel = "view" | "comment" | "edit" | "full";

export type PageStatus =
  | "draft"
  | "in_review"
  | "changes_requested"
  | "approved";

export type ReviewerDecision =
  | "pending"
  | "approved"
  | "changes_requested"
  | "overdue";

export type ApprovalRule = { type: "all" } | { type: "n_of_m"; n: number };

export type User = {
  id: string;
  name: string;
  email: string;
  title: string;
  role: UserRole;
  /** Display group, e.g. Legal / Security */
  group?: string;
};

export type Workspace = {
  id: string;
  name: string;
  plan: string;
};

export type Space = {
  id: string;
  name: string;
};

/**
 * ACL entry. More specific scopes win (page > space > workspace).
 * Subject: user, group name, role, or everyone in the workspace.
 */
export type AccessGrant = {
  id: string;
  level: PageAccessLevel | "none";
  scope:
    | { type: "workspace" }
    | { type: "space"; spaceId: string }
    | { type: "page"; pageId: string };
  subject:
    | { type: "everyone" }
    | { type: "role"; role: UserRole }
    | { type: "group"; group: string }
    | { type: "user"; userId: string };
};

export type PageVersion = {
  id: string;
  pageId: string;
  versionNumber: number;
  title: string;
  content: string;
  createdAt: string;
  createdBy: string;
  pinnedLabel?: string;
};

export type Comment = {
  id: string;
  pageId: string;
  versionId: string;
  authorId: string;
  body: string;
  createdAt: string;
  resolved: boolean;
  topic?: string;
};

export type ReviewerState = {
  status: ReviewerDecision;
  updatedAt?: string;
  note?: string;
  /** Optional personal due date (e.g. after reassignment). */
  dueDate?: string;
};

export type ReviewRequest = {
  id: string;
  pageId: string;
  versionId: string;
  requestedBy: string;
  reviewerIds: string[];
  dueDate: string;
  rule: ApprovalRule;
  createdAt: string;
  active: boolean;
  reviewers: Record<string, ReviewerState>;
};

export type AuditEvent = {
  id: string;
  at: string;
  actorId: string;
  pageId?: string;
  type: string;
  detail: string;
  meta?: Record<string, string | number | boolean | null>;
};

export type DigestFeedback = {
  id: string;
  pageId: string;
  userId: string;
  rating: "up" | "down";
  at: string;
};

export type Page = {
  id: string;
  title: string;
  spaceId: string;
  /** Page owner — always retains access in seed ACLs. */
  authorId: string;
  status: PageStatus;
  currentVersionId: string;
  approvedVersionId: string | null;
  approvedAt: string | null;
  changedSinceApproval: boolean;
  activeReviewId: string | null;
};

export type SeedData = {
  workspace: Workspace;
  spaces: Space[];
  access: AccessGrant[];
  users: User[];
  pages: Page[];
  versions: PageVersion[];
  comments: Comment[];
  reviews: ReviewRequest[];
  audit: AuditEvent[];
  digestFeedback: DigestFeedback[];
};

export type AppState = SeedData;
