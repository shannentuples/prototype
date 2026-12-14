/**
 * Pagewell REST routes.
 * Identity comes from signed demo sessions (not a client-picked user header).
 * User switcher asks the server to mint a new session for another seed user.
 */
import { Router } from "express";

import {
  digestRateLimit,
  pagewellWriteRateLimit,
  sessionRateLimit,
} from "../middleware/access.js";
import { attachSessionUser, mintSessionToken } from "../middleware/session.js";
import {
  canComment,
  canEditPage,
  canGenerateDigest,
  canRequestReview,
  canReview,
  canViewAdminAudit,
  listReassignCandidates,
  pagesVisibleToUser,
  requirePageAccess,
  resolvePageAccess,
} from "../permissions.js";
import {
  getClaudeCallCount,
  resetClaudeCallCount,
} from "../services/claude.js";
import { buildFeedbackDigest } from "../services/digest.js";
import {
  activeReviewForPage,
  addComment,
  addDigestFeedback,
  commentsForPage,
  createReview,
  editPageContent,
  findPage,
  findUser,
  getState,
  listMyReviews,
  mockSlackReminders,
  nudgeReviewers,
  reassignReviewer,
  recordDecision,
  refreshOverdue,
  requireUser,
  resetStore,
  versionsForPage,
} from "../store.js";
import type { ApprovalRule, Page, ReviewRequest, User } from "../types.js";

export const pagewellRouter = Router();

/**
 * Mint a signed session for a known seed user (rate-limited).
 * Body: { userId }
 */
pagewellRouter.post("/session", sessionRateLimit, (req, res) => {
  try {
    const userId =
      typeof req.body?.userId === "string" ? req.body.userId.trim() : "";
    if (!userId) {
      res.status(400).json({ error: "userId is required." });
      return;
    }
    const user = requireUser(userId);
    const session = mintSessionToken(user.id);
    refreshOverdue();
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user,
      ...workspacePayload(user),
    });
  } catch (error) {
    sendError(res, error);
  }
});

// Authenticated Pagewell routes (Bearer session required).
pagewellRouter.use(attachSessionUser);

/** Switch persona: requires a valid session. Not counted as a write. */
pagewellRouter.post("/session/switch", (req, res) => {
  try {
    const userId =
      typeof req.body?.userId === "string" ? req.body.userId.trim() : "";
    if (!userId) {
      res.status(400).json({ error: "userId is required." });
      return;
    }
    const user = requireUser(userId);
    const session = mintSessionToken(user.id);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user,
    });
  } catch (error) {
    sendError(res, error);
  }
});

pagewellRouter.get("/workspace", (req, res) => {
  refreshOverdue();
  const viewer = requireUser(req.userId!);
  res.json({
    ...workspacePayload(viewer),
    viewer,
  });
});

/** Eval helper: Claude Messages call counter (no side effects). */
pagewellRouter.get("/eval/claude-calls", (_req, res) => {
  res.json({ count: getClaudeCallCount() });
});

pagewellRouter.post("/eval/claude-calls/reset", (_req, res) => {
  resetClaudeCallCount();
  res.json({ count: getClaudeCallCount() });
});

/** Reset workspace data — admin-only. */
pagewellRouter.post("/workspace/reset", pagewellWriteRateLimit, (req, res) => {
  try {
    const viewer = requireUser(req.userId!);
    if (viewer.role !== "admin") {
      res.status(403).json({ error: "Only admins can reset workspace data." });
      return;
    }
    const state = resetStore();
    res.json({ ok: true, pages: state.pages.length, users: state.users.length });
  } catch (error) {
    sendError(res, error);
  }
});

/** Back-compat alias for older clients. */
pagewellRouter.post("/demo/reset", pagewellWriteRateLimit, (req, res) => {
  try {
    const viewer = requireUser(req.userId!);
    if (viewer.role !== "admin") {
      res.status(403).json({ error: "Only admins can reset workspace data." });
      return;
    }
    const state = resetStore();
    res.json({ ok: true, pages: state.pages.length, users: state.users.length });
  } catch (error) {
    sendError(res, error);
  }
});

pagewellRouter.get("/pages", (req, res) => {
  refreshOverdue();
  const viewer = requireUser(req.userId!);
  res.json({
    ...workspacePayload(viewer),
    viewer,
  });
});

pagewellRouter.get("/pages/:pageId", (req, res) => {
  refreshOverdue();
  try {
    const viewer = requireUser(req.userId!);
    const page = findPage(req.params.pageId);
    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
    requirePageAccess(viewer, page);

    const versions = versionsForPage(page.id);
    const current = versions.find((v) => v.id === page.currentVersionId) ?? null;
    const approved =
      versions.find((v) => v.id === page.approvedVersionId) ?? null;
    const review = activeReviewForPage(page.id) ?? null;
    const comments = commentsForPage(page.id);
    const accessLevel = resolvePageAccess(viewer, page);

    res.json({
      viewer,
      page: summarizePage(page, viewer),
      currentVersion: current,
      approvedVersion: approved,
      versions,
      review,
      comments,
      commentTotalOnPage: comments.length,
      accessLevel,
      permissions: {
        canEdit: canEditPage(viewer, page),
        canRequestReview: canRequestReview(viewer, page),
        canReview:
          canReview(viewer, page) &&
          Boolean(review?.reviewerIds.includes(viewer.id)),
        canComment: canComment(viewer, page),
        canGenerateDigest: canGenerateDigest(viewer, page),
        canViewAdminAudit: canViewAdminAudit(viewer),
      },
      slackReminders: mockSlackReminders(page.id),
      reassignCandidates: listReassignCandidates(page).map((user) => ({
        id: user.id,
        name: user.name,
        group: user.group ?? null,
        role: user.role,
      })),
      nextStep: buildNextStep(viewer, page, review, current),
    });
  } catch (error) {
    sendError(res, error);
  }
});

pagewellRouter.get("/me/reviews", (req, res) => {
  refreshOverdue();
  try {
    const viewer = requireUser(req.userId!);
    res.json({ viewer, items: listMyReviews(viewer.id) });
  } catch (error) {
    sendError(res, error);
  }
});

pagewellRouter.post(
  "/pages/:pageId/comments",
  pagewellWriteRateLimit,
  (req, res) => {
    try {
      const viewer = requireUser(req.userId!);
      const page = findPage(req.params.pageId);
      if (!page) {
        res.status(404).json({ error: "Page not found" });
        return;
      }
      requirePageAccess(viewer, page);
      if (!canComment(viewer, page)) {
        res.status(403).json({
          error: "You do not have permission to comment on this page.",
        });
        return;
      }
      const body = typeof req.body?.body === "string" ? req.body.body : "";
      const topic =
        typeof req.body?.topic === "string" ? req.body.topic : undefined;
      const comment = addComment({
        pageId: page.id,
        authorId: viewer.id,
        body,
        topic,
      });
      res.json({ comment, comments: commentsForPage(page.id) });
    } catch (error) {
      sendError(res, error);
    }
  },
);

pagewellRouter.post(
  "/pages/:pageId/nudge",
  pagewellWriteRateLimit,
  (req, res) => {
    try {
      const viewer = requireUser(req.userId!);
      const page = findPage(req.params.pageId);
      if (!page) {
        res.status(404).json({ error: "Page not found" });
        return;
      }
      requirePageAccess(viewer, page);
      if (!canRequestReview(viewer, page)) {
        res.status(403).json({
          error: "Only authors and admins can nudge reviewers.",
        });
        return;
      }
      const reviewerId =
        typeof req.body?.reviewerId === "string"
          ? req.body.reviewerId
          : undefined;
      const result = nudgeReviewers({
        pageId: page.id,
        actorId: viewer.id,
        reviewerId,
      });
      res.json({
        sent: result.sent,
        confirmation: result.confirmation,
        slackReminders: mockSlackReminders(page.id),
      });
    } catch (error) {
      sendError(res, error);
    }
  },
);

pagewellRouter.post(
  "/pages/:pageId/reassign-reviewer",
  pagewellWriteRateLimit,
  (req, res) => {
    try {
      const viewer = requireUser(req.userId!);
      const page = findPage(req.params.pageId);
      if (!page) {
        res.status(404).json({ error: "Page not found" });
        return;
      }
      requirePageAccess(viewer, page);
      if (!canRequestReview(viewer, page)) {
        res.status(403).json({
          error: "Only authors and admins can reassign reviewers.",
        });
        return;
      }
      const fromUserId =
        typeof req.body?.fromUserId === "string" ? req.body.fromUserId : "";
      const toUserId =
        typeof req.body?.toUserId === "string" ? req.body.toUserId : "";
      if (!fromUserId || !toUserId) {
        res.status(400).json({
          error: "fromUserId and toUserId are required.",
        });
        return;
      }
      const replacement = findUser(toUserId);
      if (!replacement || !canComment(replacement, page)) {
        res.status(400).json({
          error: "Replacement must have Comment access on this page.",
        });
        return;
      }
      const result = reassignReviewer({
        pageId: page.id,
        actorId: viewer.id,
        fromUserId,
        toUserId,
      });
      res.json({
        review: result.review,
        confirmation: result.confirmation,
        page: summarizePage(page, viewer),
        slackReminders: mockSlackReminders(page.id),
        reassignCandidates: listReassignCandidates(page).map((user) => ({
          id: user.id,
          name: user.name,
          group: user.group ?? null,
          role: user.role,
        })),
      });
    } catch (error) {
      sendError(res, error);
    }
  },
);

pagewellRouter.post(
  "/pages/:pageId/request-review",
  pagewellWriteRateLimit,
  (req, res) => {
  try {
    const viewer = requireUser(req.userId!);
    const page = findPage(req.params.pageId);
    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
    requirePageAccess(viewer, page);
    if (!canRequestReview(viewer, page)) {
      res.status(403).json({
        error: "You do not have permission to request review on this page.",
      });
      return;
    }

    const reviewerIds = Array.isArray(req.body?.reviewerIds)
      ? req.body.reviewerIds.filter((id: unknown) => typeof id === "string")
      : [];
    const dueDate =
      typeof req.body?.dueDate === "string" ? req.body.dueDate : "";
    const rule = parseRule(req.body?.rule);

    if (!reviewerIds.length || !dueDate || !rule) {
      res.status(400).json({
        error:
          "Body must include reviewerIds[], dueDate (ISO), and rule ({type:'all'} or {type:'n_of_m', n}).",
      });
      return;
    }

    const review = createReview({
      pageId: req.params.pageId,
      requestedBy: viewer.id,
      reviewerIds,
      dueDate,
      rule,
    });

    res.json({ review, page: findPage(req.params.pageId) });
  } catch (error) {
    sendError(res, error);
  }
});

pagewellRouter.post(
  "/pages/:pageId/decide",
  pagewellWriteRateLimit,
  (req, res) => {
  try {
    const viewer = requireUser(req.userId!);
    const page = findPage(req.params.pageId);
    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
    requirePageAccess(viewer, page);
    if (!canReview(viewer, page)) {
      res.status(403).json({
        error: "You do not have permission to decide on this page.",
      });
      return;
    }
    const decision = req.body?.decision;
    if (decision !== "approved" && decision !== "changes_requested") {
      res.status(400).json({
        error: "decision must be 'approved' or 'changes_requested'.",
      });
      return;
    }
    const note =
      typeof req.body?.note === "string" ? req.body.note.trim() : undefined;
    const review = recordDecision({
      pageId: req.params.pageId,
      actorId: viewer.id,
      decision,
      note,
    });
    res.json({ review, page: findPage(req.params.pageId) });
  } catch (error) {
    sendError(res, error);
  }
},
);

pagewellRouter.post(
  "/pages/:pageId/edit",
  pagewellWriteRateLimit,
  (req, res) => {
  try {
    const viewer = requireUser(req.userId!);
    const page = findPage(req.params.pageId);
    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
    requirePageAccess(viewer, page);
    if (!canEditPage(viewer, page)) {
      res.status(403).json({
        error: "You do not have permission to edit this page.",
      });
      return;
    }
    const content =
      typeof req.body?.content === "string" ? req.body.content : "";
    if (!content.trim()) {
      res.status(400).json({ error: "content is required." });
      return;
    }
    const title =
      typeof req.body?.title === "string" ? req.body.title : undefined;
    const version = editPageContent({
      pageId: req.params.pageId,
      actorId: viewer.id,
      content,
      title,
    });
    res.json({ version, page: findPage(req.params.pageId) });
  } catch (error) {
    sendError(res, error);
  }
},
);

pagewellRouter.get("/pages/:pageId/audit", (req, res) => {
  try {
    const viewer = requireUser(req.userId!);
    const page = findPage(req.params.pageId);
    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
    requirePageAccess(viewer, page);
    const state = getState();
    const events = state.audit.filter((e) => e.pageId === req.params.pageId);
    res.json({ events, viewer });
  } catch (error) {
    sendError(res, error);
  }
});

pagewellRouter.get("/admin/audit", (req, res) => {
  const viewer = requireUser(req.userId!);
  if (!canViewAdminAudit(viewer)) {
    res.status(403).json({ error: "Admin only." });
    return;
  }
  res.json({ events: getState().audit, viewer });
});

pagewellRouter.post(
  "/pages/:pageId/digest",
  (req, res, next) => {
    try {
      const viewer = requireUser(req.userId!);
      const page = findPage(req.params.pageId);
      if (!page) {
        res.status(404).json({ error: "Page not found" });
        return;
      }
      // Access before rate limit — denied users must not burn the budget.
      requirePageAccess(viewer, page);
      if (!canGenerateDigest(viewer, page)) {
        res.status(403).json({
          error: "You do not have permission to generate a digest for this page.",
        });
        return;
      }
      next();
    } catch (error) {
      sendError(res, error);
    }
  },
  digestRateLimit,
  async (req, res) => {
    try {
      const viewer = requireUser(req.userId!);
      const page = findPage(req.params.pageId)!;
      const comments = commentsForPage(page.id);
      const usersById = Object.fromEntries(
        getState().users.map((u) => [u.id, u]),
      );

      const digest = await buildFeedbackDigest({
        pageTitle: page.title,
        viewer,
        comments,
        usersById,
      });

      res.json({
        digest,
        visibleCommentIds: comments.map((c) => c.id),
        hiddenCommentCount: 0,
        viewer,
      });
    } catch (error) {
      const status =
        error && typeof error === "object" && "status" in error
          ? Number((error as { status: number }).status) || 500
          : 500;
      const message = error instanceof Error ? error.message : "Digest failed";
      if (status === 403) {
        res.status(403).json({ error: message });
        return;
      }
      if (message.includes("ANTHROPIC_API_KEY")) {
        res.status(503).json({ error: message });
        return;
      }
      console.error("[digest]", message);
      res.status(502).json({ error: "Failed to generate digest via Claude." });
    }
  },
);

pagewellRouter.post("/pages/:pageId/digest/feedback", (req, res) => {
  try {
    const viewer = requireUser(req.userId!);
    const page = findPage(req.params.pageId);
    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
    requirePageAccess(viewer, page);
    const rating = req.body?.rating;
    if (rating !== "up" && rating !== "down") {
      res.status(400).json({ error: "rating must be 'up' or 'down'." });
      return;
    }
    const row = addDigestFeedback({
      pageId: req.params.pageId,
      userId: viewer.id,
      rating,
    });
    res.json({ feedback: row });
  } catch (error) {
    sendError(res, error);
  }
});

function workspacePayload(viewer: User) {
  const state = getState();
  const visible = pagesVisibleToUser(viewer, state.pages);
  return {
    workspace: state.workspace,
    spaces: state.spaces,
    users: state.users,
    pages: visible.map((page) => summarizePage(page, viewer)),
    hiddenPageCount: state.pages.length - visible.length,
  };
}

function summarizePage(page: Page, viewer?: User) {
  const review = activeReviewForPage(page.id);
  const space = getState().spaces.find((s) => s.id === page.spaceId);
  return {
    ...page,
    spaceName: space?.name ?? page.spaceId,
    accessLevel: viewer ? resolvePageAccess(viewer, page) : undefined,
    reviewSummary: review
      ? {
          id: review.id,
          dueDate: review.dueDate,
          rule: review.rule,
          reviewerCount: review.reviewerIds.length,
          approvedCount: Object.values(review.reviewers).filter(
            (r) => r.status === "approved",
          ).length,
        }
      : null,
  };
}

/** Banner / inbox dates: "Dec 8", optionally with "(overdue)" when past. */
function formatShortDate(
  iso: string,
  options?: { markOverdue?: boolean },
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const label = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  if (options?.markOverdue && date.getTime() < Date.now()) {
    return `${label} (overdue)`;
  }
  return label;
}

/** Approval stamp dates: "Nov 2, 2026". */
function formatApprovalDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function joinGroups(groups: string[]): string {
  if (groups.length === 0) return "";
  if (groups.length === 1) return groups[0]!;
  if (groups.length === 2) return `${groups[0]} and ${groups[1]}`;
  return `${groups.slice(0, -1).join(", ")}, and ${groups[groups.length - 1]}`;
}

function buildNextStep(
  viewer: User,
  page: Page,
  review: ReviewRequest | null,
  currentVersion: { versionNumber: number } | null,
) {
  const versionLabel = currentVersion
    ? `v${currentVersion.versionNumber}`
    : "this version";

  if (
    review &&
    canReview(viewer, page) &&
    review.reviewerIds.includes(viewer.id)
  ) {
    const mine = review.reviewers[viewer.id]?.status ?? "pending";
    if (mine === "pending" || mine === "overdue") {
      const requester = findUser(review.requestedBy);
      const due = formatShortDate(review.dueDate, { markOverdue: true });
      return {
        kind: "reviewer_pending" as const,
        message: `${requester?.name ?? "The author"} asked you to approve ${versionLabel} by ${due}.`,
        dueDate: review.dueDate,
        canDecide: true,
      };
    }
  }

  if (canRequestReview(viewer, page) && review) {
    const statuses = review.reviewerIds.map(
      (id) => review.reviewers[id]?.status ?? "pending",
    );
    const approved = statuses.filter((s) => s === "approved").length;
    const needed =
      review.rule.type === "all" ? review.reviewerIds.length : review.rule.n;
    const overdueIds = review.reviewerIds.filter(
      (id) => (review.reviewers[id]?.status ?? "pending") === "overdue",
    );
    const pendingIds = review.reviewerIds.filter((id) => {
      const status = review.reviewers[id]?.status ?? "pending";
      return status === "pending" || status === "overdue";
    });
    const overdueNames = overdueIds
      .map((id) => findUser(id)?.name?.split(" ")[0] ?? id)
      .join(", ");
    const dueLabel = formatShortDate(review.dueDate, { markOverdue: true });
    const message =
      overdueIds.length > 0
        ? `${approved} of ${needed} approved. ${overdueNames} ${overdueIds.length === 1 ? "is" : "are"} overdue.`
        : `${approved} of ${needed} approved${pendingIds.length ? `. ${pendingIds.length} still pending (due ${dueLabel}).` : "."}`;
    return {
      kind: "author_progress" as const,
      message,
      approved,
      needed,
      overdueReviewerIds: overdueIds,
      pendingReviewerIds: pendingIds,
      canNudge: pendingIds.length > 0,
      canReassign: pendingIds.length > 0,
    };
  }

  if (page.approvedVersionId && page.approvedAt) {
    const approvedVersion = versionsForPage(page.id).find(
      (v) => v.id === page.approvedVersionId,
    );
    const when = formatApprovalDate(page.approvedAt);
    // Only groups that approved *this* pinned version (not later rounds).
    const groups: string[] = [];
    const seen = new Set<string>();
    for (const event of getState().audit) {
      if (event.pageId !== page.id) continue;
      if (
        event.type !== "reviewer_approved" &&
        event.type !== "version_approved"
      ) {
        continue;
      }
      if (event.meta?.versionId !== page.approvedVersionId) continue;
      const actor = findUser(event.actorId);
      const group = actor?.group;
      if (group && !seen.has(group)) {
        seen.add(group);
        groups.push(group);
      }
    }
    const by = groups.length > 0 ? ` by ${joinGroups(groups)}` : "";
    return {
      kind: "status" as const,
      message: `Approved at v${approvedVersion?.versionNumber ?? "?"} ${by} on ${when}.`
        .replace(/\s+/g, " ")
        .trim(),
    };
  }

  if (page.status === "changes_requested") {
    return {
      kind: "status" as const,
      message: "Changes requested — awaiting an updated draft.",
    };
  }

  if (page.status === "in_review" && review) {
    return {
      kind: "status" as const,
      message: `In review — due ${formatShortDate(review.dueDate, { markOverdue: true })}.`,
    };
  }

  return {
    kind: "status" as const,
    message: page.status === "draft" ? "Draft — not in review yet." : `Status: ${page.status.replace("_", " ")}.`,
  };
}

function parseRule(raw: unknown): ApprovalRule | null {
  if (!raw || typeof raw !== "object") return null;
  const rule = raw as { type?: string; n?: number };
  if (rule.type === "all") return { type: "all" };
  if (rule.type === "n_of_m" && Number.isFinite(rule.n) && Number(rule.n) >= 1) {
    return { type: "n_of_m", n: Number(rule.n) };
  }
  return null;
}

function sendError(res: import("express").Response, error: unknown) {
  const status =
    error && typeof error === "object" && "status" in error
      ? Number((error as { status: number }).status) || 500
      : 500;
  const message = error instanceof Error ? error.message : "Request failed";
  res.status(status).json({ error: message });
}
