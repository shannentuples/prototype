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

/** Mock Slack nudges sent during this session (cleared on workspace reset). */
export type SlackReminderMessage = {
  id: string;
  pageId: string;
  channel: string;
  toUserId: string;
  severity: "pending" | "overdue" | "nudge";
  text: string;
  label?: string;
  at?: string;
};

let slackNudgeLog: SlackReminderMessage[] = [];

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** End-of-day UTC after N weekdays (Mon–Fri), starting from the next calendar day. */
function addBusinessDays(from: Date, days: number): Date {
  const d = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  let added = 0;
  while (added < days) {
    d.setUTCDate(d.getUTCDate() + 1);
    const weekday = d.getUTCDay();
    if (weekday !== 0 && weekday !== 6) added += 1;
  }
  d.setUTCHours(23, 59, 0, 0);
  return d;
}

function reviewerDueDate(
  review: ReviewRequest,
  reviewerId: string,
): string {
  return review.reviewers[reviewerId]?.dueDate ?? review.dueDate;
}

function joinFirstNames(fullNames: string[]): string {
  const names = fullNames.map((name) => name.split(" ")[0] ?? name);
  if (names.length === 0) return "";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function getState(): AppState {
  return state;
}

export function resetStore(): AppState {
  state = clone(normalizeSeed(loadSeed()));
  slackNudgeLog = [];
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

/** Mark overdue reviewers based on their due date (personal or review-level). */
export function refreshOverdue(now = new Date()): void {
  const nowMs = now.getTime();
  for (const review of state.reviews) {
    if (!review.active) continue;
    for (const reviewerId of review.reviewerIds) {
      const row = review.reviewers[reviewerId];
      if (!row || row.status !== "pending") continue;
      const due = new Date(reviewerDueDate(review, reviewerId)).getTime();
      if (!Number.isNaN(due) && nowMs > due) {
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

export function addComment(input: {
  pageId: string;
  authorId: string;
  body: string;
  topic?: string;
}): Comment {
  const page = findPage(input.pageId);
  if (!page) {
    throw Object.assign(new Error("Page not found"), { status: 404 });
  }
  const body = input.body.trim();
  if (!body) {
    throw Object.assign(new Error("Comment body is required."), { status: 400 });
  }
  const comment: Comment = {
    id: `c_${page.id}_${Date.now()}`,
    pageId: page.id,
    versionId: page.currentVersionId,
    authorId: input.authorId,
    body,
    createdAt: new Date().toISOString(),
    resolved: false,
    topic: input.topic,
  };
  state.comments.push(comment);
  addAudit({
    actorId: input.authorId,
    pageId: page.id,
    type: "comment_added",
    detail: `Added a comment on the current version.`,
    meta: { commentId: comment.id },
  });
  return comment;
}

export function nudgeReviewers(input: {
  pageId: string;
  actorId: string;
  reviewerId?: string;
}): { sent: SlackReminderMessage[]; confirmation: string } {
  refreshOverdue();
  const page = findPage(input.pageId);
  const review = activeReviewForPage(input.pageId);
  if (!page || !review) {
    throw Object.assign(new Error("No active review on this page"), {
      status: 400,
    });
  }
  const actor = requireUser(input.actorId);
  const dueLabel = formatShortDate(review.dueDate);

  // Prefer overdue reviewers (demo Nudge); fall back to pending if none overdue.
  let targetIds = review.reviewerIds.filter((id) => {
    const status = review.reviewers[id]?.status ?? "pending";
    return status === "overdue";
  });
  if (targetIds.length === 0) {
    targetIds = review.reviewerIds.filter((id) => {
      const status = review.reviewers[id]?.status ?? "pending";
      return status === "pending";
    });
  }
  if (input.reviewerId) {
    targetIds = targetIds.filter((id) => id === input.reviewerId);
  }
  if (targetIds.length === 0) {
    throw Object.assign(
      new Error(
        input.reviewerId
          ? "That reviewer is not pending or overdue on this review."
          : "No pending or overdue reviewers to nudge.",
      ),
      { status: 400 },
    );
  }

  const now = new Date().toISOString();
  const sent: SlackReminderMessage[] = targetIds.map((reviewerId) => {
    const reviewer = findUser(reviewerId);
    const status = review.reviewers[reviewerId]?.status ?? "pending";
    const dueBit =
      status === "overdue"
        ? `due ${dueLabel}, overdue`
        : `due ${dueLabel}`;
    return {
      id: `slack_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      pageId: page.id,
      channel: "#pagewell-reviews",
      toUserId: reviewerId,
      severity: "nudge",
      label: `Nudge from ${actor.name} · just now`,
      text: `:wave: Hi ${reviewer?.name ?? reviewerId}, ${actor.name} is waiting on your review of *${page.title}* (${dueBit}).`,
      at: now,
    };
  });

  slackNudgeLog = [...sent, ...slackNudgeLog];

  const names = targetIds.map(
    (id) => findUser(id)?.name ?? id,
  );
  const confirmation = `Nudge sent to ${joinFirstNames(names)} in Slack (mocked).`;

  addAudit({
    actorId: input.actorId,
    pageId: page.id,
    type: "nudge_sent",
    detail: confirmation,
    meta: { reviewId: review.id, count: sent.length },
  });

  return { sent, confirmation };
}

export function reassignReviewer(input: {
  pageId: string;
  actorId: string;
  fromUserId: string;
  toUserId: string;
}): {
  review: ReviewRequest;
  confirmation: string;
  slackMessage: SlackReminderMessage;
} {
  refreshOverdue();
  const page = findPage(input.pageId);
  const review = activeReviewForPage(input.pageId);
  if (!page || !review) {
    throw Object.assign(new Error("No active review on this page"), {
      status: 400,
    });
  }
  if (!review.reviewerIds.includes(input.fromUserId)) {
    throw Object.assign(new Error("fromUserId is not on this review"), {
      status: 400,
    });
  }
  if (review.reviewerIds.includes(input.toUserId)) {
    throw Object.assign(new Error("toUserId is already on this review"), {
      status: 400,
    });
  }
  const fromUser = requireUser(input.fromUserId);
  const replacement = requireUser(input.toUserId);
  if (replacement.role !== "reviewer" && replacement.role !== "admin") {
    throw Object.assign(
      new Error("Replacement must be a reviewer or admin."),
      { status: 400 },
    );
  }

  review.reviewerIds = review.reviewerIds.map((id) =>
    id === input.fromUserId ? input.toUserId : id,
  );
  delete review.reviewers[input.fromUserId];
  const personalDue = addBusinessDays(new Date(), 3).toISOString();
  review.reviewers[input.toUserId] = {
    status: "pending",
    dueDate: personalDue,
    updatedAt: new Date().toISOString(),
  };

  const fromFirst = fromUser.name.split(" ")[0] ?? fromUser.name;
  const toFirst = replacement.name.split(" ")[0] ?? replacement.name;
  const confirmation = `Reassigned ${fromFirst} → ${toFirst}`;

  addAudit({
    actorId: input.actorId,
    pageId: page.id,
    type: "reviewer_reassigned",
    detail: confirmation,
    meta: {
      reviewId: review.id,
      fromUserId: input.fromUserId,
      toUserId: input.toUserId,
      dueDate: personalDue,
    },
  });

  const dueLabel = formatShortDate(personalDue);
  const actor = requireUser(input.actorId);
  const slackMessage: SlackReminderMessage = {
    id: `slack_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    pageId: page.id,
    channel: "#pagewell-reviews",
    toUserId: input.toUserId,
    severity: "nudge",
    label: `Reassigned by ${actor.name} · just now`,
    text: `:wave: Hi ${replacement.name}, you've been assigned to review *${page.title}* (due ${dueLabel}).`,
    at: new Date().toISOString(),
  };
  slackNudgeLog = [slackMessage, ...slackNudgeLog];

  refreshOverdue();
  recomputePageStatus(page);
  return { review, confirmation, slackMessage };
}

export type MyReviewItem = {
  reviewId: string;
  pageId: string;
  pageTitle: string;
  pageStatus: Page["status"];
  myStatus: string;
  dueDate: string;
  requestedById: string;
  requestedByName: string;
  versionNumber: number;
  changedSinceLastReview: boolean;
};

export function listMyReviews(userId: string): MyReviewItem[] {
  refreshOverdue();
  const items: MyReviewItem[] = [];
  for (const review of state.reviews) {
    if (!review.active || !review.reviewerIds.includes(userId)) continue;
    const page = findPage(review.pageId);
    if (!page) continue;
    const myStatus = review.reviewers[userId]?.status ?? "pending";
    if (myStatus !== "pending" && myStatus !== "overdue") continue;
    const version = state.versions.find((v) => v.id === review.versionId);
    const current = state.versions.find((v) => v.id === page.currentVersionId);
    const lastTouch = review.reviewers[userId]?.updatedAt;
    const changedSinceLastReview = lastTouch
      ? Boolean(current && current.createdAt > lastTouch)
      : page.currentVersionId !== review.versionId || page.changedSinceApproval;
    items.push({
      reviewId: review.id,
      pageId: page.id,
      pageTitle: page.title,
      pageStatus: page.status,
      myStatus,
      dueDate: reviewerDueDate(review, userId),
      requestedById: review.requestedBy,
      requestedByName: findUser(review.requestedBy)?.name ?? review.requestedBy,
      versionNumber: version?.versionNumber ?? 0,
      changedSinceLastReview,
    });
  }
  items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return items;
}

/** Build mock Slack reminder lines for pending/overdue reviewers (+ session nudges). */
export function mockSlackReminders(pageId: string): SlackReminderMessage[] {
  refreshOverdue();
  const page = findPage(pageId);
  const review = activeReviewForPage(pageId);
  const nudged = slackNudgeLog.filter((msg) => msg.pageId === pageId);
  if (!page || !review) return nudged;

  const messages: SlackReminderMessage[] = [];
  for (const reviewerId of review.reviewerIds) {
    const status = review.reviewers[reviewerId]?.status ?? "pending";
    if (status !== "pending" && status !== "overdue") continue;
    const user = findUser(reviewerId);
    const dueLabel = formatShortDate(reviewerDueDate(review, reviewerId));
    const severity: "pending" | "overdue" =
      status === "overdue" ? "overdue" : "pending";
    messages.push({
      id: `reminder_${pageId}_${reviewerId}`,
      pageId,
      channel: "#pagewell-reviews",
      toUserId: reviewerId,
      severity,
      text:
        severity === "overdue"
          ? `:warning: Hi ${user?.name ?? reviewerId} — your review on *${page.title}* is overdue (due ${dueLabel}).`
          : `:memo: Reminder: please review *${page.title}* in Pagewell (due ${dueLabel}).`,
    });
  }
  return [...nudged, ...messages];
}
