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
  canEditPage,
  canRequestReview,
  canReview,
  canViewAdminAudit,
  filterCommentsForUser,
} from "../permissions.js";
import { buildFeedbackDigest } from "../services/digest.js";
import {
  activeReviewForPage,
  addDigestFeedback,
  commentsForPage,
  createReview,
  editPageContent,
  findPage,
  getState,
  mockSlackReminders,
  recordDecision,
  refreshOverdue,
  requireUser,
  resetStore,
  versionsForPage,
} from "../store.js";
import type { ApprovalRule } from "../types.js";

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
    const state = getState();
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user,
      workspace: state.workspace,
      users: state.users,
      pages: state.pages.map(summarizePage),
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

pagewellRouter.get("/workspace", (_req, res) => {
  refreshOverdue();
  const state = getState();
  res.json({
    workspace: state.workspace,
    users: state.users,
    pages: state.pages.map(summarizePage),
    viewer: requireUser(_req.userId!),
  });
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
  const state = getState();
  res.json({
    pages: state.pages.map(summarizePage),
    viewer: requireUser(req.userId!),
  });
});

pagewellRouter.get("/pages/:pageId", (req, res) => {
  refreshOverdue();
  const viewer = requireUser(req.userId!);
  const page = findPage(req.params.pageId);
  if (!page) {
    res.status(404).json({ error: "Page not found" });
    return;
  }

  const versions = versionsForPage(page.id);
  const current = versions.find((v) => v.id === page.currentVersionId) ?? null;
  const approved =
    versions.find((v) => v.id === page.approvedVersionId) ?? null;
  const review = activeReviewForPage(page.id) ?? null;
  const visibleComments = filterCommentsForUser(
    viewer,
    commentsForPage(page.id),
  );

  res.json({
    viewer,
    page,
    currentVersion: current,
    approvedVersion: approved,
    versions,
    review,
    comments: visibleComments,
    commentTotalOnPage: commentsForPage(page.id).length,
    permissions: {
      canEdit: canEditPage(viewer),
      canRequestReview: canRequestReview(viewer),
      canReview:
        canReview(viewer) &&
        Boolean(review?.reviewerIds.includes(viewer.id)),
      canViewAdminAudit: canViewAdminAudit(viewer),
    },
    slackReminders: mockSlackReminders(page.id),
  });
});

pagewellRouter.post(
  "/pages/:pageId/request-review",
  pagewellWriteRateLimit,
  (req, res) => {
  try {
    const viewer = requireUser(req.userId!);
    if (!canRequestReview(viewer)) {
      res.status(403).json({ error: "Only authors/admins can request review." });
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
    if (!canReview(viewer)) {
      res.status(403).json({ error: "Only reviewers/admins can decide." });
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
    if (!canEditPage(viewer)) {
      res.status(403).json({ error: "Only authors/admins can edit pages." });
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
  const viewer = requireUser(req.userId!);
  const state = getState();
  const events = state.audit.filter((e) => e.pageId === req.params.pageId);
  res.json({ events, viewer });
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
  digestRateLimit,
  async (req, res) => {
    try {
      const viewer = requireUser(req.userId!);
      const page = findPage(req.params.pageId);
      if (!page) {
        res.status(404).json({ error: "Page not found" });
        return;
      }

      // Permissions: only comments this user may see are sent to Claude.
      const visible = filterCommentsForUser(viewer, commentsForPage(page.id));
      const usersById = Object.fromEntries(
        getState().users.map((u) => [u.id, u]),
      );

      const digest = await buildFeedbackDigest({
        pageTitle: page.title,
        viewer,
        comments: visible,
        usersById,
      });

      res.json({
        digest,
        visibleCommentIds: visible.map((c) => c.id),
        hiddenCommentCount: commentsForPage(page.id).length - visible.length,
        viewer,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Digest failed";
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
  const viewer = requireUser(req.userId!);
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
});

function summarizePage(page: ReturnType<typeof findPage>) {
  if (!page) return null;
  const review = activeReviewForPage(page.id);
  return {
    ...page,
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
