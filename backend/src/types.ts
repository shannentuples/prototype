/**
 * Pagewell domain types.
 * Kept flat and explicit so you can explain any field live in an interview.
 */

export type UserRole = "author" | "reviewer" | "admin" | "view_only";

/** Who may see a given comment thread. Filtered on the backend before Claude. */
export type CommentAudience = "everyone" | "reviewers" | "author_admin";

export type PageStatus =
  | "draft"
  | "in_review"
  | "changes_requested"
  | "approved";

export type ReviewerDecision = "pending" | "approved" | "changes_requested" | "overdue";

export type ApprovalRule =
  | { type: "all" }
  | { type: "n_of_m"; n: number };

export type User = {
  id: string;
  name: string;
  email: string;
  title: string;
  role: UserRole;
  /** Display group for reviewers, e.g. Legal / Security */
  group?: string;
};

export type Workspace = {
  id: string;
  name: string;
  plan: string;
};

export type PageVersion = {
  id: string;
  pageId: string;
  versionNumber: number;
  title: string;
  content: string;
  createdAt: string;
  createdBy: string;
  /** Set when this version is pinned by an approval. */
  pinnedLabel?: string;
};

export type Comment = {
  id: string;
  pageId: string;
  versionId: string;
  authorId: string;
  body: string;
  createdAt: string;
  audience: CommentAudience;
  resolved: boolean;
  /** Soft grouping hint for evals / UI (optional). */
  topic?: string;
};

export type ReviewerState = {
  status: ReviewerDecision;
  updatedAt?: string;
  note?: string;
};

export type ReviewRequest = {
  id: string;
  pageId: string;
  /** Version that was sent for review. */
  versionId: string;
  requestedBy: string;
  reviewerIds: string[];
  dueDate: string;
  rule: ApprovalRule;
  createdAt: string;
  /** Only one active review per page. */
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
  /** System-owned — never set directly from the client. */
  status: PageStatus;
  currentVersionId: string;
  /** Last version that received a satisfying approval under the active rule. */
  approvedVersionId: string | null;
  approvedAt: string | null;
  changedSinceApproval: boolean;
  activeReviewId: string | null;
};

export type SeedData = {
  workspace: Workspace;
  users: User[];
  pages: Page[];
  versions: PageVersion[];
  comments: Comment[];
  reviews: ReviewRequest[];
  audit: AuditEvent[];
  digestFeedback: DigestFeedback[];
};

export type AppState = SeedData;
