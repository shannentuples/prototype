/**
 * Pagewell — Review & Approvals V1 UI.
 * Docs-style layout: page list · document · sticky review sidebar.
 */
import { useEffect, useMemo, useState } from "react";
import Markdown from "react-markdown";

import {
  addComment,
  clearSession,
  createSession,
  decideReview,
  editPage,
  fetchAdminAudit,
  fetchMyReviews,
  fetchPageAudit,
  fetchPageDetail,
  fetchWorkspace,
  generateDigest,
  getSessionToken,
  nudgeReviewers,
  rateDigest,
  reassignReviewer,
  requestReview,
  resetWorkspace,
  switchSession,
} from "./api";
import type {
  AuditEvent,
  DigestResponse,
  MyReviewItem,
  PageDetail,
  PageSummary,
  User,
  Workspace,
} from "./types";
import "./App.css";

const USER_KEY = "pagewell_user_id";
const GUIDE_KEY = "pagewell_demo_guide_dismissed";

type DocTab = "comments" | "history" | "versions" | "slack";
type AppView = "page" | "my-reviews";

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Banner / My reviews: "Dec 8", plus "(overdue)" when past. */
function formatShortDate(iso: string, options?: { markOverdue?: boolean }): string {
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

/** Drop a leading ATX H1 so the page title isn’t duplicated in the body. */
function bodyMarkdown(content: string): string {
  return content.replace(/^#\s[^\n]*\n+/, "").trim() || "_No content yet._";
}

function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [hiddenPageCount, setHiddenPageCount] = useState(0);
  const [userId, setUserId] = useState(
    () => sessionStorage.getItem(USER_KEY) || "u_maya",
  );
  const [pageId, setPageId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PageDetail | null>(null);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [adminAudit, setAdminAudit] = useState<AuditEvent[] | null>(null);
  const [digest, setDigest] = useState<DigestResponse | null>(null);
  const [digestCommentCount, setDigestCommentCount] = useState<number | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [docTab, setDocTab] = useState<DocTab>("comments");
  const [appView, setAppView] = useState<AppView>("page");
  const [myReviews, setMyReviews] = useState<MyReviewItem[]>([]);
  const [commentDraft, setCommentDraft] = useState("");
  const [reassignFrom, setReassignFrom] = useState("");
  const [reassignTo, setReassignTo] = useState("");
  const [nudgeNote, setNudgeNote] = useState<string | null>(null);
  const [guideVisible, setGuideVisible] = useState(
    () => sessionStorage.getItem(GUIDE_KEY) !== "1",
  );
  const [guideExpanded, setGuideExpanded] = useState(false);

  // Request-review form state
  const [selectedReviewers, setSelectedReviewers] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState("2026-12-20");
  const [ruleType, setRuleType] = useState<"all" | "n_of_m">("all");
  const [ruleN, setRuleN] = useState(2);

  const viewer = useMemo(
    () => users.find((u) => u.id === userId) ?? null,
    [users, userId],
  );

  const reviewProgress = useMemo(() => {
    if (!detail?.review) return null;
    const reviewers = Object.values(detail.review.reviewers);
    const approved = reviewers.filter((r) => r.status === "approved").length;
    const needed =
      detail.review.rule.type === "all"
        ? detail.review.reviewerIds.length
        : detail.review.rule.n;
    const pct = needed > 0 ? Math.min(100, Math.round((approved / needed) * 100)) : 0;
    return { approved, needed, pct };
  }, [detail?.review]);

  const newCommentCount =
    digest && digestCommentCount != null && detail
      ? Math.max(0, detail.comments.length - digestCommentCount)
      : 0;

  async function loadWorkspace() {
    const data = await fetchWorkspace();
    setWorkspace(data.workspace);
    setUsers(data.users);
    setPages(data.pages);
    setHiddenPageCount(data.hiddenPageCount ?? 0);
    setUserId(data.viewer.id);
    sessionStorage.setItem(USER_KEY, data.viewer.id);
    const stillVisible = data.pages.some((page) => page.id === pageId);
    if ((!pageId || !stillVisible) && data.pages[0]) {
      setPageId(data.pages[0].id);
    }
    if (data.pages.length === 0) {
      setPageId(null);
      setDetail(null);
    }
  }

  function handleApiFailure(err: unknown, fallback: string) {
    setError(err instanceof Error ? err.message : fallback);
  }

  async function loadDetail(
    nextPageId = pageId,
    options?: { keepDigest?: boolean },
  ) {
    if (!nextPageId) return;
    const data = await fetchPageDetail(nextPageId);
    setDetail(data);
    setUserId(data.viewer.id);
    setEditDraft(data.currentVersion?.content ?? "");
    if (!options?.keepDigest) {
      setDigest(null);
      setDigestCommentCount(null);
    }
    setNudgeNote(null);
    const pageAudit = await fetchPageAudit(nextPageId);
    setAudit(pageAudit.events);
    if (data.permissions.canViewAdminAudit) {
      const admin = await fetchAdminAudit();
      setAdminAudit(admin.events);
    } else {
      setAdminAudit(null);
    }
  }

  async function loadMyReviews() {
    const data = await fetchMyReviews();
    setMyReviews(data.items);
  }

  useEffect(() => {
    const startId = sessionStorage.getItem(USER_KEY) || "u_maya";
    const boot = getSessionToken()
      ? loadWorkspace().then(() => undefined)
      : createSession(startId).then((session) => {
          setWorkspace(session.workspace);
          setUsers(session.users);
          setPages(session.pages);
          setHiddenPageCount(session.hiddenPageCount ?? 0);
          setUserId(session.user.id);
          sessionStorage.setItem(USER_KEY, session.user.id);
          if (!pageId && session.pages[0]) setPageId(session.pages[0].id);
        });

    boot
      .then(() => setReady(true))
      .catch((err) => {
        clearSession();
        handleApiFailure(err, "Could not start session");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready || !pageId || !getSessionToken()) return;
    setBusy("load");
    setError(null);
    loadDetail(pageId)
      .catch((err) => handleApiFailure(err, "Failed to load page"))
      .finally(() => setBusy(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, ready, userId]);

  const reviewers = users.filter((u) => u.role === "reviewer");
  const digestConflictCount =
    digest?.digest.items.filter((item) => item.kind === "conflict").length ?? 0;

  async function onSwitchUser(nextId: string) {
    setBusy("switch");
    setError(null);
    try {
      const result = await switchSession(nextId);
      setUserId(result.user.id);
      sessionStorage.setItem(USER_KEY, result.user.id);
      setAppView("page");
      await loadWorkspace();
      await loadDetail();
      if (result.user.role === "reviewer" || result.user.role === "admin") {
        await loadMyReviews().catch(() => undefined);
      }
    } catch (err) {
      handleApiFailure(err, "Could not switch user");
    } finally {
      setBusy(null);
    }
  }

  async function onRequestReview(event: React.FormEvent) {
    event.preventDefault();
    if (!pageId) return;
    setBusy("review");
    setError(null);
    try {
      await requestReview(pageId, {
        reviewerIds: selectedReviewers,
        dueDate: new Date(`${dueDate}T23:59:00.000Z`).toISOString(),
        rule:
          ruleType === "all"
            ? { type: "all" }
            : { type: "n_of_m", n: ruleN },
      });
      await loadWorkspace();
      await loadDetail();
    } catch (err) {
      handleApiFailure(err, "Request review failed");
    } finally {
      setBusy(null);
    }
  }

  async function onDecide(decision: "approved" | "changes_requested") {
    if (!pageId) return;
    setBusy("decide");
    setError(null);
    try {
      await decideReview(pageId, decision);
      await loadWorkspace();
      await loadDetail();
    } catch (err) {
      handleApiFailure(err, "Decision failed");
    } finally {
      setBusy(null);
    }
  }

  async function onSaveEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!pageId) return;
    setBusy("edit");
    setError(null);
    try {
      await editPage(pageId, editDraft);
      setEditing(false);
      await loadWorkspace();
      await loadDetail();
    } catch (err) {
      handleApiFailure(err, "Edit failed");
    } finally {
      setBusy(null);
    }
  }

  async function onDigest() {
    if (!pageId) return;
    setBusy("digest");
    setError(null);
    try {
      const result = await generateDigest(pageId);
      setDigest(result);
      setDigestCommentCount(result.digest.commentCountSent);
      await loadDetail(pageId, { keepDigest: true });
    } catch (err) {
      handleApiFailure(err, "Digest failed");
    } finally {
      setBusy(null);
    }
  }

  async function onAddComment(event: React.FormEvent) {
    event.preventDefault();
    if (!pageId || !commentDraft.trim()) return;
    setBusy("comment");
    setError(null);
    try {
      await addComment(pageId, commentDraft.trim());
      setCommentDraft("");
      await loadDetail(pageId, { keepDigest: true });
    } catch (err) {
      handleApiFailure(err, "Could not add comment");
    } finally {
      setBusy(null);
    }
  }

  async function onNudge(reviewerId?: string) {
    if (!pageId) return;
    setBusy("nudge");
    setError(null);
    try {
      const result = await nudgeReviewers(pageId, reviewerId);
      await loadDetail(pageId, { keepDigest: true });
      // Set after loadDetail — it clears nudgeNote on refresh.
      setNudgeNote(result.confirmation);
      setDocTab("slack");
    } catch (err) {
      handleApiFailure(err, "Nudge failed");
    } finally {
      setBusy(null);
    }
  }

  async function onReassign(event: React.FormEvent) {
    event.preventDefault();
    if (!pageId || !reassignFrom || !reassignTo) return;
    setBusy("reassign");
    setError(null);
    try {
      const result = await reassignReviewer(pageId, reassignFrom, reassignTo);
      setReassignFrom("");
      setReassignTo("");
      await loadWorkspace();
      await loadDetail(pageId, { keepDigest: true });
      setNudgeNote(result.confirmation);
      setDocTab("slack");
    } catch (err) {
      handleApiFailure(err, "Reassign failed");
    } finally {
      setBusy(null);
    }
  }

  async function openMyReviews() {
    setBusy("my-reviews");
    setError(null);
    try {
      await loadMyReviews();
      setAppView("my-reviews");
    } catch (err) {
      handleApiFailure(err, "Could not load My reviews");
    } finally {
      setBusy(null);
    }
  }

  function openPageFromReviews(nextId: string) {
    setAppView("page");
    setPageId(nextId);
  }

  async function onReset() {
    setBusy("reset");
    try {
      await resetWorkspace();
      await loadWorkspace();
      await loadDetail();
      setDigest(null);
      setDigestCommentCount(null);
    } catch (err) {
      handleApiFailure(err, "Reset failed");
    } finally {
      setBusy(null);
    }
  }

  function dismissGuide() {
    sessionStorage.setItem(GUIDE_KEY, "1");
    setGuideVisible(false);
    setGuideExpanded(false);
  }

  if (!ready) {
    return (
      <div className="shell unlock-shell">
        <p className="brand">Pagewell</p>
        {error ? (
          <>
            <p className="error">{error}</p>
            <p className="meta">
              If you just shipped the frontend, redeploy the Railway{" "}
              <strong>backend</strong> from <code>main</code> (Root Directory ={" "}
              <code>backend</code>). Health should say{" "}
              <code>pagewell-backend</code>, not <code>interview-ai-backend</code>.
            </p>
          </>
        ) : (
          <p className="meta">Signing in…</p>
        )}
      </div>
    );
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand-block">
          <p className="brand">Pagewell</p>
          <p className="workspace-line">
            {workspace
              ? `${workspace.name} · ${workspace.plan} plan`
              : "Loading workspace…"}
          </p>
        </div>

        <div className="topbar-actions">
          {guideVisible ? (
            <div className="guide-menu">
              <button
                type="button"
                className="guide-pill"
                aria-expanded={guideExpanded}
                onClick={() => setGuideExpanded((open) => !open)}
              >
                Demo guide {guideExpanded ? "▴" : "▾"}
              </button>
              {guideExpanded ? (
                <div className="guide-popover" role="note">
                  <ol>
                    <li>
                      As Maya, read the Next step banner — nudge an overdue
                      reviewer or reassign one.
                    </li>
                    <li>As Maya, generate the digest, then add a comment and refresh.</li>
                    <li>
                      Switch to Jordan and open My reviews (5+ waiting items).
                    </li>
                    <li>
                      Switch to Casey: the restricted Security page is hidden.
                    </li>
                    <li>As Sam, approve from the Next step banner; as Maya, edit and watch approvals reset.</li>
                  </ol>
                  <button
                    type="button"
                    className="linkish"
                    onClick={dismissGuide}
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {viewer?.role === "reviewer" || viewer?.role === "admin" ? (
            <button
              type="button"
              className={
                appView === "my-reviews" ? "secondary active-nav" : "secondary"
              }
              onClick={() => void openMyReviews()}
            >
              My reviews
            </button>
          ) : null}
          {appView === "my-reviews" ? (
            <button
              type="button"
              className="secondary"
              onClick={() => setAppView("page")}
            >
              Back to pages
            </button>
          ) : null}
          <label className="user-switcher">
            <span>Signed in as</span>
            <select
              value={userId}
              onChange={(event) => {
                void onSwitchUser(event.target.value);
              }}
            >
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name} ({user.role.replace("_", " ")})
                  {user.group ? ` · ${user.group}` : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {appView === "my-reviews" ? (
        <main className="main my-reviews-view">
          <h1>My reviews</h1>
          <p className="meta">
            Reviews waiting on you, sorted by due date.
          </p>
          {myReviews.length === 0 ? (
            <p className="meta">Nothing waiting on you right now.</p>
          ) : (
            <ul className="my-reviews-list">
              {myReviews.map((item) => (
                <li key={item.reviewId}>
                  <button
                    type="button"
                    className="my-review-link"
                    onClick={() => openPageFromReviews(item.pageId)}
                  >
                    <strong className="my-review-title">
                      {item.pageTitle}
                    </strong>
                    <span className="meta">
                      v{item.versionNumber} · due{" "}
                      {formatShortDate(item.dueDate, { markOverdue: true })}
                      {item.myStatus !== "overdue"
                        ? ` · ${item.myStatus.replace("_", " ")}`
                        : ""}
                      {item.changedSinceLastReview
                        ? " · page changed since you last reviewed"
                        : ""}
                    </span>
                    <span className="meta">
                      Requested by {item.requestedByName}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </main>
      ) : (
      <div className="layout">
        <aside className="sidebar pages-sidebar">
          <div className="sidebar-head">
            <h2>Pages</h2>
            {viewer?.role === "admin" ? (
              <button type="button" className="linkish" onClick={onReset}>
                Reset workspace
              </button>
            ) : null}
          </div>
          <ul className="page-list">
            {pages.map((page) => (
              <li key={page.id}>
                <button
                  type="button"
                  className={
                    page.id === pageId ? "page-link active" : "page-link"
                  }
                  onClick={() => setPageId(page.id)}
                >
                  <span className="page-title">{page.title}</span>
                  {page.spaceName ? (
                    <span className="meta">{page.spaceName}</span>
                  ) : null}
                  <span className={`status badge status-${page.status}`}>
                    {page.status.replace("_", " ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {hiddenPageCount > 0 ? (
            <p className="meta hidden-pages-note">
              Some pages are hidden because you don&apos;t have access.
            </p>
          ) : null}
          {viewer ? (
            <p className="meta">
              {viewer.title} · {viewer.role.replace("_", " ")}
            </p>
          ) : null}
        </aside>

        <main className="main">
          {error ? <p className="error">{error}</p> : null}
          {busy ? <p className="meta status-line">Working: {busy}…</p> : null}

          {!detail ? (
            <p className="meta">Select a page to begin.</p>
          ) : (
            <>
              <section className="doc-header">
                <div>
                  <h1>{detail.page.title}</h1>
                  <p className="meta">
                    {detail.currentVersion
                      ? `v${detail.currentVersion.versionNumber}`
                      : "No version"}
                    {detail.approvedVersion
                      ? ` · last approved v${detail.approvedVersion.versionNumber}`
                      : ""}
                  </p>
                </div>
                {detail.permissions.canEdit ? (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setEditing((value) => !value)}
                  >
                    {editing ? "Cancel edit" : "Edit page"}
                  </button>
                ) : null}
              </section>

              {detail.nextStep ? (
                <section className="next-step-banner" role="status">
                  <div className="next-step-copy">
                    <p className="next-step-label">Next step</p>
                    <p>{detail.nextStep.message}</p>
                    {nudgeNote ? <p className="meta">{nudgeNote}</p> : null}
                  </div>
                  {detail.nextStep.kind === "reviewer_pending" &&
                  detail.nextStep.canDecide ? (
                    <div className="row-actions">
                      <button
                        type="button"
                        onClick={() => void onDecide("approved")}
                        disabled={busy !== null}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => void onDecide("changes_requested")}
                        disabled={busy !== null}
                      >
                        Request changes
                      </button>
                    </div>
                  ) : null}
                  {detail.nextStep.kind === "author_progress" ? (
                    <div className="author-next-actions">
                      {detail.nextStep.canNudge ? (
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => void onNudge()}
                          disabled={busy !== null}
                        >
                          Nudge
                        </button>
                      ) : null}
                      {detail.nextStep.canReassign ? (
                        <form className="reassign-form" onSubmit={onReassign}>
                          <label className="field">
                            Reassign
                            <select
                              value={reassignFrom}
                              onChange={(event) =>
                                setReassignFrom(event.target.value)
                              }
                              required
                            >
                              <option value="">From…</option>
                              {(detail.nextStep.pendingReviewerIds ?? []).map(
                                (id) => {
                                  const user = users.find((u) => u.id === id);
                                  return (
                                    <option key={id} value={id}>
                                      {user?.name ?? id}
                                    </option>
                                  );
                                },
                              )}
                            </select>
                          </label>
                          <label className="field">
                            To
                            <select
                              value={reassignTo}
                              onChange={(event) =>
                                setReassignTo(event.target.value)
                              }
                              required
                            >
                              <option value="">Reviewer…</option>
                              {(detail.reassignCandidates ?? []).map(
                                (user) => (
                                  <option key={user.id} value={user.id}>
                                    {user.name}
                                    {user.group ? ` · ${user.group}` : ""}
                                  </option>
                                ),
                              )}
                            </select>
                          </label>
                          <button
                            type="submit"
                            disabled={
                              busy !== null || !reassignFrom || !reassignTo
                            }
                          >
                            Reassign
                          </button>
                        </form>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              ) : null}

              {editing ? (
                <form className="panel edit-panel" onSubmit={onSaveEdit}>
                  <h2>Edit (creates a new version)</h2>
                  <textarea
                    value={editDraft}
                    onChange={(event) => setEditDraft(event.target.value)}
                    rows={16}
                  />
                  <button type="submit" disabled={busy !== null}>
                    Save new version
                  </button>
                </form>
              ) : (
                <article className="doc-body">
                  <Markdown>
                    {bodyMarkdown(detail.currentVersion?.content ?? "")}
                  </Markdown>
                </article>
              )}

              <section className="doc-tabs panel">
                <div className="tab-bar" role="tablist" aria-label="Page details">
                  {(
                    [
                      ["comments", "Comments"],
                      ["history", "Approval history"],
                      ["versions", "Version history"],
                      ["slack", "Slack reminders"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={docTab === id}
                      className={
                        docTab === id ? "tab-btn active" : "tab-btn"
                      }
                      onClick={() => setDocTab(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="tab-panel" role="tabpanel">
                  {docTab === "comments" ? (
                    <>
                      <p className="meta">
                        {detail.comments.length} comments on this page
                      </p>
                      <ul className="comments">
                        {detail.comments.map((comment) => {
                          const author = users.find(
                            (u) => u.id === comment.authorId,
                          );
                          return (
                            <li key={comment.id} id={comment.id}>
                              <p className="meta">
                                <code>{comment.id}</code> · {author?.name}
                                {comment.resolved ? " · resolved" : ""}
                              </p>
                              <p>{comment.body}</p>
                            </li>
                          );
                        })}
                      </ul>
                      {detail.permissions.canComment ? (
                        <form className="add-comment" onSubmit={onAddComment}>
                          <label className="field">
                            Add comment
                            <textarea
                              value={commentDraft}
                              onChange={(event) =>
                                setCommentDraft(event.target.value)
                              }
                              rows={3}
                              placeholder="Write a comment…"
                              required
                            />
                          </label>
                          <button
                            type="submit"
                            disabled={busy !== null || !commentDraft.trim()}
                          >
                            Post comment
                          </button>
                        </form>
                      ) : (
                        <p className="meta">
                          Comment access is required to add comments.
                        </p>
                      )}
                    </>
                  ) : null}

                  {docTab === "history" ? (
                    <>
                      <ul className="audit">
                        {audit.map((event) => (
                          <li key={event.id}>
                            <p className="meta">
                              {formatDate(event.at)} · {event.type}
                            </p>
                            <p>{event.detail}</p>
                          </li>
                        ))}
                      </ul>
                      {adminAudit ? (
                        <div className="admin-audit-block">
                          <h3>Admin audit (all pages)</h3>
                          <ul className="audit">
                            {adminAudit.map((event) => (
                              <li key={event.id}>
                                <p className="meta">
                                  {formatDate(event.at)} ·{" "}
                                  {event.pageId ?? "—"} · {event.type}
                                </p>
                                <p>{event.detail}</p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </>
                  ) : null}

                  {docTab === "versions" ? (
                    <ul className="versions">
                      {detail.versions.map((version) => (
                        <li key={version.id}>
                          <strong>v{version.versionNumber}</strong>
                          {version.pinnedLabel ? (
                            <span className="badge"> {version.pinnedLabel}</span>
                          ) : null}
                          <span className="meta">
                            {" "}
                            · {formatDate(version.createdAt)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {docTab === "slack" ? (
                    <>
                      <p className="meta">
                        Pending and overdue reviewers get a Slack nudge on the
                        due date. Author Nudge adds messages at the top.
                      </p>
                      {detail.slackReminders.length === 0 ? (
                        <p className="meta">No pending/overdue reviewers.</p>
                      ) : (
                        <ul className="slack">
                          {detail.slackReminders.map((msg, index) => (
                            <li key={msg.id ?? `${msg.toUserId}-${index}`}>
                              <p className="meta">
                                {msg.label ??
                                  `${msg.channel} · ${msg.severity}`}
                              </p>
                              <p>{msg.text}</p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  ) : null}
                </div>
              </section>

              <p className="disclaimer data-note">
                Workspace pages, comments, and audit history load from the
                Pagewell API. Feedback digests send visible comment text to
                Claude to summarize.
              </p>
            </>
          )}
        </main>

        <aside className="sidebar review-sidebar">
          {!detail ? (
            <p className="meta">Open a page to review.</p>
          ) : (
            <>
              <div className="review-status-block">
                <h2>Review</h2>
                <span className={`status badge status-${detail.page.status}`}>
                  {detail.page.status.replace("_", " ")}
                </span>
              </div>

              {detail.page.changedSinceApproval ? (
                <div className="banner warn" role="status">
                  Changed since approval — prior approval applied to an older
                  version. Request a new review for this draft.
                </div>
              ) : null}

              <section className="review-section digest-section digest-card">
                <div className="row-between">
                  <h3>AI feedback digest</h3>
                  <button
                    type="button"
                    onClick={() => void onDigest()}
                    disabled={busy !== null}
                  >
                    Generate
                  </button>
                </div>
                <p className="disclaimer digest-disclaimer" role="note">
                  {digest?.digest.disclaimer ??
                    "AI-generated feedback digest for navigation only. It does not approve documents or recommend approval. Always read the source comments."}
                </p>
                <p className="meta">
                  Groups duplicates and conflicts across all comments on this
                  page.
                </p>
                {digest ? (
                  <>
                    {newCommentCount > 0 ? (
                      <p className="digest-stale" role="status">
                        Digest out of date: {newCommentCount} new comment
                        {newCommentCount === 1 ? "" : "s"}.{" "}
                        <button
                          type="button"
                          className="linkish"
                          onClick={() => void onDigest()}
                          disabled={busy !== null}
                        >
                          Refresh
                        </button>
                      </p>
                    ) : null}
                    <p className="meta">
                      Read {digest.digest.commentCountSent} comments ·{" "}
                      {digest.digest.model}
                    </p>
                    <p className="meta">
                      {digestConflictCount > 0
                        ? `${digestConflictCount} conflict${digestConflictCount === 1 ? "" : "s"} flagged`
                        : "No conflicts detected"}
                    </p>
                    <ul className="digest-list">
                      {digest.digest.items.map((item, index) => (
                        <li key={`${item.kind}-${index}`}>
                          <span className={`badge kind-${item.kind}`}>
                            {item.kind.replace("_", " ")}
                          </span>
                          <p>{item.summary}</p>
                          <p className="meta">
                            Sources:{" "}
                            {item.commentIds.length
                              ? item.commentIds.map((id) => (
                                  <a key={id} href={`#${id}`}>
                                    {id}{" "}
                                  </a>
                                ))
                              : "(none linked)"}
                          </p>
                        </li>
                      ))}
                    </ul>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => pageId && void rateDigest(pageId, "up")}
                      >
                        Helpful
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          pageId && void rateDigest(pageId, "down")
                        }
                      >
                        Not helpful
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="meta">
                    No digest yet. Generate one to summarize feedback.
                  </p>
                )}
              </section>

              <section className="review-section">
                <h3>Reviewer tracker</h3>
                {!detail.review ? (
                  <p className="meta">No active review on this page.</p>
                ) : (
                  <>
                    <p className="meta">
                      Rule:{" "}
                      {detail.review.rule.type === "all"
                        ? "All must approve"
                        : `${detail.review.rule.n} of ${detail.review.reviewerIds.length}`}
                      {" · "}
                      Due{" "}
                      {formatShortDate(detail.review.dueDate, {
                        markOverdue: true,
                      })}
                    </p>
                    {reviewProgress ? (
                      <div className="progress-block">
                        <div
                          className="progress-bar"
                          role="progressbar"
                          aria-valuenow={reviewProgress.pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label="Review approval progress"
                        >
                          <span
                            className="progress-fill"
                            style={{ width: `${reviewProgress.pct}%` }}
                          />
                        </div>
                        <p className="meta">
                          {reviewProgress.approved} of {reviewProgress.needed}{" "}
                          approvals ({reviewProgress.pct}%)
                        </p>
                      </div>
                    ) : null}
                    <ul className="tracker">
                      {detail.review.reviewerIds.map((id) => {
                        const user = users.find((u) => u.id === id);
                        const row = detail.review?.reviewers[id];
                        const personalDue = row?.dueDate;
                        return (
                          <li key={id}>
                            <div>
                              <strong>{user?.name ?? id}</strong>
                              <span className="meta">
                                {" "}
                                {user?.group ? `· ${user.group}` : ""}
                                {personalDue
                                  ? ` · due ${formatShortDate(personalDue, { markOverdue: true })}`
                                  : ""}
                              </span>
                            </div>
                            <span
                              className={`badge status-${row?.status ?? "pending"}`}
                            >
                              {(row?.status ?? "pending").replace("_", " ")}
                            </span>
                            {row?.note ? (
                              <p className="note">{row.note}</p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}

                {detail.permissions.canReview ? (
                  <div className="row-actions decide-actions">
                    <button
                      type="button"
                      onClick={() => void onDecide("approved")}
                      disabled={busy !== null}
                    >
                      Approve this version
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => void onDecide("changes_requested")}
                      disabled={busy !== null}
                    >
                      Request changes
                    </button>
                  </div>
                ) : null}
              </section>

              <section className="review-section">
                <h3>Request review</h3>
                {detail.permissions.canRequestReview ? (
                  <form onSubmit={onRequestReview} className="stack">
                    <fieldset>
                      <legend>Required reviewers</legend>
                      {reviewers.map((user) => (
                        <label key={user.id} className="check">
                          <input
                            type="checkbox"
                            checked={selectedReviewers.includes(user.id)}
                            onChange={(event) => {
                              setSelectedReviewers((prev) =>
                                event.target.checked
                                  ? [...prev, user.id]
                                  : prev.filter((id) => id !== user.id),
                              );
                            }}
                          />
                          {user.name} ({user.group})
                        </label>
                      ))}
                    </fieldset>
                    <label className="field">
                      Due date
                      <input
                        type="date"
                        value={dueDate}
                        onChange={(event) => setDueDate(event.target.value)}
                        required
                      />
                    </label>
                    <label className="field">
                      Approval rule
                      <select
                        value={ruleType}
                        onChange={(event) =>
                          setRuleType(event.target.value as "all" | "n_of_m")
                        }
                      >
                        <option value="all">All must approve</option>
                        <option value="n_of_m">N of M</option>
                      </select>
                    </label>
                    {ruleType === "n_of_m" ? (
                      <label className="field">
                        N
                        <input
                          type="number"
                          min={1}
                          max={Math.max(selectedReviewers.length, 1)}
                          value={ruleN}
                          onChange={(event) =>
                            setRuleN(Number(event.target.value))
                          }
                        />
                      </label>
                    ) : null}
                    <button
                      type="submit"
                      disabled={busy !== null || selectedReviewers.length === 0}
                    >
                      Send review request
                    </button>
                  </form>
                ) : (
                  <p className="meta">
                    Only authors and admins can request review.
                  </p>
                )}
              </section>
            </>
          )}
        </aside>
      </div>
      )}
    </div>
  );
}

export default App;
