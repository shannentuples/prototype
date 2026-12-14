/** Mirrors backend Pagewell types used by the UI. */

export type UserRole = "author" | "reviewer" | "admin" | "view_only";

export type PageAccessLevel = "view" | "comment" | "edit" | "full";

export type User = {
  id: string;
  name: string;
  email: string;
  title: string;
  role: UserRole;
  group?: string;
};

export type Workspace = {
  id: string;
  name: string;
  plan: string;
};

export type PageStatus =
  | "draft"
  | "in_review"
  | "changes_requested"
  | "approved";

export type PageSummary = {
  id: string;
  title: string;
  spaceId: string;
  spaceName?: string;
  authorId: string;
  status: PageStatus;
  currentVersionId: string;
  approvedVersionId: string | null;
  approvedAt: string | null;
  changedSinceApproval: boolean;
  activeReviewId: string | null;
  accessLevel?: PageAccessLevel | "none";
  reviewSummary: {
    id: string;
    dueDate: string;
    rule: { type: "all" } | { type: "n_of_m"; n: number };
    reviewerCount: number;
    approvedCount: number;
  } | null;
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
  status: "pending" | "approved" | "changes_requested" | "overdue";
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
  rule: { type: "all" } | { type: "n_of_m"; n: number };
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
};

export type PageDetail = {
  viewer: User;
  page: Omit<PageSummary, "reviewSummary"> & {
    reviewSummary?: PageSummary["reviewSummary"];
  };
  currentVersion: PageVersion | null;
  approvedVersion: PageVersion | null;
  versions: PageVersion[];
  review: ReviewRequest | null;
  comments: Comment[];
  commentTotalOnPage: number;
  accessLevel?: PageAccessLevel | "none";
  permissions: {
    canEdit: boolean;
    canRequestReview: boolean;
    canReview: boolean;
    canComment?: boolean;
    canGenerateDigest?: boolean;
    canViewAdminAudit: boolean;
  };
  slackReminders: Array<{
    id?: string;
    channel: string;
    toUserId: string;
    severity: "pending" | "overdue" | "nudge";
    text: string;
    label?: string;
    at?: string;
  }>;
  reassignCandidates?: Array<{
    id: string;
    name: string;
    group: string | null;
    role: UserRole;
  }>;
  nextStep?: {
    kind: "author_progress" | "reviewer_pending" | "status";
    message: string;
    dueDate?: string;
    canDecide?: boolean;
    approved?: number;
    needed?: number;
    overdueReviewerIds?: string[];
    pendingReviewerIds?: string[];
    canNudge?: boolean;
    canReassign?: boolean;
  };
};

export type MyReviewItem = {
  reviewId: string;
  pageId: string;
  pageTitle: string;
  pageStatus: PageStatus;
  myStatus: string;
  dueDate: string;
  requestedById: string;
  requestedByName: string;
  versionNumber: number;
  changedSinceLastReview: boolean;
};

export type DigestResponse = {
  digest: {
    model: string;
    disclaimer: string;
    items: Array<{
      summary: string;
      kind: "duplicate_group" | "conflict" | "unresolved";
      commentIds: string[];
    }>;
    commentCountSent: number;
    droppedInvalidCitations?: number;
    estimatedCostUsd?: number | null;
  };
  visibleCommentIds: string[];
  hiddenCommentCount: number;
  viewer: User;
};
