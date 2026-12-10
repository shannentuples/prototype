/**
 * In-memory Pagewell store.
 * Loads dummy data from data/seed.json. Mutations live only in process memory
 * (reset on restart or POST /api/demo/reset). No real database.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type {
  AppState,
  ApprovalRule,
  AuditEvent,
  Comment,
  DigestFeedback,
  Page,
  PageVersion,
  ReviewRequest,
  SeedData,
  User,
} from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.resolve(__dirname, "../data/seed.json");

function loadSeed(): SeedData {
  const raw = readFileSync(SEED_PATH, "utf8");
  return JSON.parse(raw) as SeedData;
}

/** Keep IRP author + Maya Security ACL consistent even if an old seed ships. */
function normalizeSeed(seed: SeedData): SeedData {
  const irp = seed.pages.find((page) => page.id === "page_irp");
  if (irp) irp.authorId = "u_maya";

  const access = seed.access ?? [];
  const has = (id: string) => access.some((grant) => grant.id === id);
  if (!has("acl_sec_maya")) {
    access.push({
      id: "acl_sec_maya",
      level: "edit",
      scope: { type: "space", spaceId: "space_security" },
      subject: { type: "user", userId: "u_maya" },
    });
  }
  if (!has("acl_irp_author")) {
    access.push({
      id: "acl_irp_author",
      level: "full",
      scope: { type: "page", pageId: "page_irp" },
      subject: { type: "user", userId: "u_maya" },
    });
  } else {
    const grant = access.find((row) => row.id === "acl_irp_author");
    if (grant && grant.subject.type === "user") {
      grant.subject.userId = "u_maya";
      grant.level = "full";
    }
  }
  seed.access = access;
  return seed;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

let state: AppState = clone(normalizeSeed(loadSeed()));

export function getState(): AppState {
  return state;
}

export function resetStore(): AppState {
  state = clone(normalizeSeed(loadSeed()));
  return state;
}

export function findUser(userId: string): User | undefined {
  return state.users.find((u) => u.id === userId);
}

export function requireUser(userId: string): User {
  const user = findUser(userId);
  if (!user) {
    throw Object.assign(new Error(`Unknown user: ${userId}`), { status: 401 });
  }
  return user;
}

export function findPage(pageId: string): Page | undefined {
  return state.pages.find((p) => p.id === pageId);
}

export function versionsForPage(pageId: string): PageVersion[] {
  return state.versions
    .filter((v) => v.pageId === pageId)
    .sort((a, b) => a.versionNumber - b.versionNumber);
}

export function commentsForPage(pageId: string): Comment[] {
  return state.comments
    .filter((c) => c.pageId === pageId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function activeReviewForPage(pageId: string): ReviewRequest | undefined {
  return state.reviews.find((r) => r.pageId === pageId && r.active);
}

export function addAudit(
  partial: Omit<AuditEvent, "id" | "at"> & { at?: string },
): AuditEvent {
  const event: AuditEvent = {
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    at: partial.at ?? new Date().toISOString(),
    actorId: partial.actorId,
    pageId: partial.pageId,
    type: partial.type,
    detail: partial.detail,
    meta: partial.meta,
  };
  state.audit.unshift(event);
  return event;
}

/** Mark overdue reviewers based on due date (demo helper). */
export function refreshOverdue(now = new Date()): void {
  for (const review of state.reviews) {
    if (!review.active) continue;
    const due = new Date(review.dueDate).getTime();
    if (Number.isNaN(due) || now.getTime() <= due) continue;
    for (const reviewerId of review.reviewerIds) {
      const row = review.reviewers[reviewerId];
      if (row && row.status === "pending") {
        row.status = "overdue";
      }
    }
  }
}

export function recomputePageStatus(page: Page): void {
  const review = page.activeReviewId
    ? state.reviews.find((r) => r.id === page.activeReviewId)
    : undefined;

  if (!review || !review.active) {
    if (page.approvedVersionId && page.approvedVersionId === page.currentVersionId) {
      page.status = "approved";
      page.changedSinceApproval = false;
      return;
    }
    if (page.approvedVersionId && page.approvedVersionId !== page.currentVersionId) {
      page.status = "draft";
      page.changedSinceApproval = true;
      return;
    }
    page.status = "draft";
    return;
  }

  const statuses = review.reviewerIds.map(
    (id) => review.reviewers[id]?.status ?? "pending",
  );

  if (statuses.some((s) => s === "changes_requested")) {
    page.status = "changes_requested";
    return;
  }

  if (ruleSatisfied(review.rule, statuses)) {
    page.status = "approved";
    page.approvedVersionId = review.versionId;
    page.approvedAt = new Date().toISOString();
    page.changedSinceApproval = false;
    const version = state.versions.find((v) => v.id === review.versionId);
    if (version && !version.pinnedLabel) {
      version.pinnedLabel = `Approved v${version.versionNumber} — ${new Date(
        page.approvedAt,
      ).toLocaleString("en-US", { timeZone: "America/Phoenix" })} AZ`;
    }
    return;
  }

  page.status = "in_review";
}

function ruleSatisfied(
  rule: ApprovalRule,
  statuses: Array<string>,
): boolean {
  const approved = statuses.filter((s) => s === "approved").length;
  if (rule.type === "all") {
    return statuses.length > 0 && approved === statuses.length;
  }
  return approved >= rule.n;
}

export function createReview(input: {
  pageId: string;
  requestedBy: string;
  reviewerIds: string[];
  dueDate: string;
  rule: ApprovalRule;
}): ReviewRequest {
  const page = findPage(input.pageId);
  if (!page) {
    throw Object.assign(new Error("Page not found"), { status: 404 });
  }

  // Deactivate prior reviews on this page.
  for (const review of state.reviews) {
    if (review.pageId === input.pageId && review.active) {
      review.active = false;
    }
  }

  const reviewers: ReviewRequest["reviewers"] = {};
  for (const id of input.reviewerIds) {
    reviewers[id] = { status: "pending" };
  }

  const review: ReviewRequest = {
    id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    pageId: input.pageId,
    versionId: page.currentVersionId,
    requestedBy: input.requestedBy,
    reviewerIds: input.reviewerIds,
    dueDate: input.dueDate,
    rule: input.rule,
    createdAt: new Date().toISOString(),
    active: true,
    reviewers,
  };

  state.reviews.unshift(review);
  page.activeReviewId = review.id;
  page.changedSinceApproval = Boolean(
    page.approvedVersionId && page.approvedVersionId !== page.currentVersionId,
  );
  recomputePageStatus(page);

  addAudit({
    actorId: input.requestedBy,
    pageId: page.id,
    type: "review_requested",
    detail: `Review requested for current version (${review.rule.type === "all" ? "all must approve" : `${review.rule.n} of ${review.reviewerIds.length}`}).`,
    meta: { reviewId: review.id },
  });

  return review;
}

export function recordDecision(input: {
  pageId: string;
  actorId: string;
  decision: "approved" | "changes_requested";
  note?: string;
}): ReviewRequest {
  const page = findPage(input.pageId);
  if (!page) {
    throw Object.assign(new Error("Page not found"), { status: 404 });
  }
  const review = activeReviewForPage(input.pageId);
  if (!review) {
    throw Object.assign(new Error("No active review on this page"), {
      status: 400,
    });
  }
  if (!review.reviewerIds.includes(input.actorId)) {
    throw Object.assign(new Error("You are not a reviewer on this request"), {
      status: 403,
    });
  }

  // Approvals always pin the version under review (the specific version).
  if (review.versionId !== page.currentVersionId) {
    throw Object.assign(
      new Error("Active review targets an older version — request a new review."),
      { status: 409 },
    );
  }

  review.reviewers[input.actorId] = {
    status: input.decision,
    updatedAt: new Date().toISOString(),
    note: input.note,
  };

  addAudit({
    actorId: input.actorId,
    pageId: page.id,
    type: input.decision === "approved" ? "reviewer_approved" : "changes_requested",
    detail:
      input.decision === "approved"
        ? `Approved version ${versionsForPage(page.id).find((v) => v.id === review.versionId)?.versionNumber ?? "?"}.`
        : `Requested changes on the version under review.`,
    meta: {
      versionId: review.versionId,
      reviewId: review.id,
    },
  });

  recomputePageStatus(page);
  return review;
}

export function editPageContent(input: {
  pageId: string;
  actorId: string;
  content: string;
  title?: string;
}): PageVersion {
  const page = findPage(input.pageId);
  if (!page) {
    throw Object.assign(new Error("Page not found"), { status: 404 });
  }

  const current = state.versions.find((v) => v.id === page.currentVersionId);
  const nextNum = (current?.versionNumber ?? 0) + 1;
  const version: PageVersion = {
    id: `ver_${page.id}_${nextNum}_${Date.now()}`,
    pageId: page.id,
    versionNumber: nextNum,
    title: input.title ?? current?.title ?? page.title,
    content: input.content,
    createdAt: new Date().toISOString(),
    createdBy: input.actorId,
  };

  state.versions.push(version);
  page.currentVersionId = version.id;
  page.title = version.title;

  // Editing after approval → banner + restart review.
  if (page.approvedVersionId && page.approvedVersionId !== version.id) {
    page.changedSinceApproval = true;
  }

  if (page.activeReviewId) {
    const prior = state.reviews.find((r) => r.id === page.activeReviewId);
    if (prior) prior.active = false;
    page.activeReviewId = null;
  }

  recomputePageStatus(page);

  addAudit({
    actorId: input.actorId,
    pageId: page.id,
    type: "page_edited",
    detail: `Published version ${nextNum}. Active review cleared; status recomputed by the system.`,
    meta: { versionId: version.id, versionNumber: nextNum },
  });

  return version;
}

export function addDigestFeedback(input: {
  pageId: string;
  userId: string;
  rating: "up" | "down";
}): DigestFeedback {
  const row: DigestFeedback = {
    id: `df_${Date.now()}`,
    pageId: input.pageId,
    userId: input.userId,
    rating: input.rating,
    at: new Date().toISOString(),
  };
  state.digestFeedback.push(row);
  return row;
}

/** Build mock Slack reminder lines for pending/overdue reviewers. */
export function mockSlackReminders(pageId: string): Array<{
  channel: string;
  toUserId: string;
  severity: "pending" | "overdue";
  text: string;
}> {
  refreshOverdue();
  const page = findPage(pageId);
  const review = activeReviewForPage(pageId);
  if (!page || !review) return [];

  const messages: Array<{
    channel: string;
    toUserId: string;
    severity: "pending" | "overdue";
    text: string;
  }> = [];
  for (const reviewerId of review.reviewerIds) {
    const status = review.reviewers[reviewerId]?.status ?? "pending";
    if (status !== "pending" && status !== "overdue") continue;
    const user = findUser(reviewerId);
    const severity: "pending" | "overdue" =
      status === "overdue" ? "overdue" : "pending";
    messages.push({
      channel: "#pagewell-reviews",
      toUserId: reviewerId,
      severity,
      text:
        severity === "overdue"
          ? `:warning: Hi ${user?.name ?? reviewerId} — your review on *${page.title}* is overdue (due ${review.dueDate.slice(0, 10)}).`
          : `:memo: Reminder: please review *${page.title}* in Pagewell (due ${review.dueDate.slice(0, 10)}).`,
    });
  }
  return messages;
}
