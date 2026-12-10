/**
 * Pagewell — Review & Approvals V1 UI.
 * Intentionally one main screen + side panels so you can navigate it live.
 */
import { useEffect, useMemo, useState } from "react";

import {
  clearSession,
  createSession,
  decideReview,
  editPage,
  fetchAdminAudit,
  fetchPageAudit,
  fetchPageDetail,
  fetchWorkspace,
  generateDigest,
  getApiBaseLabel,
  getDigestGateState,
  getSessionToken,
  rateDigest,
  requestReview,
  resetDemo,
  switchSession,
} from "./api";
import type {
  AuditEvent,
  DigestResponse,
  PageDetail,
  PageSummary,
  User,
  Workspace,
} from "./types";
import "./App.css";

const USER_KEY = "pagewell_user_id";

function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [userId, setUserId] = useState(
    () => sessionStorage.getItem(USER_KEY) || "u_maya",
  );
  const [pageId, setPageId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PageDetail | null>(null);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [adminAudit, setAdminAudit] = useState<AuditEvent[] | null>(null);
  const [digest, setDigest] = useState<DigestResponse | null>(null);
  const [digestGateTick, setDigestGateTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [editing, setEditing] = useState(false);

  // Request-review form state
  const [selectedReviewers, setSelectedReviewers] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState("2026-12-20");
  const [ruleType, setRuleType] = useState<"all" | "n_of_m">("all");
  const [ruleN, setRuleN] = useState(2);

  const viewer = useMemo(
    () => users.find((u) => u.id === userId) ?? null,
    [users, userId],
  );
  const digestGate = useMemo(
    () => getDigestGateState(),
    [digestGateTick],
  );

  useEffect(() => {
    if (digestGate.allowed) return;
    const timer = window.setTimeout(() => {
      setDigestGateTick((value) => value + 1);
    }, Math.min(Math.max(digestGate.retryAfterMs, 1000), 15_000));
    return () => window.clearTimeout(timer);
  }, [digestGate.allowed, digestGate.retryAfterMs]);

  async function loadWorkspace() {
    const data = await fetchWorkspace();
    setWorkspace(data.workspace);
    setUsers(data.users);
    setPages(data.pages);
    setUserId(data.viewer.id);
    sessionStorage.setItem(USER_KEY, data.viewer.id);
    if (!pageId && data.pages[0]) setPageId(data.pages[0].id);
  }

  function handleApiFailure(err: unknown, fallback: string) {
    setError(err instanceof Error ? err.message : fallback);
  }

  async function loadDetail(nextPageId = pageId) {
    if (!nextPageId) return;
    const data = await fetchPageDetail(nextPageId);
    setDetail(data);
    setUserId(data.viewer.id);
    setEditDraft(data.currentVersion?.content ?? "");
    setDigest(null);
    const pageAudit = await fetchPageAudit(nextPageId);
    setAudit(pageAudit.events);
    if (data.permissions.canViewAdminAudit) {
      const admin = await fetchAdminAudit();
      setAdminAudit(admin.events);
    } else {
      setAdminAudit(null);
    }
  }

  useEffect(() => {
    const startId = sessionStorage.getItem(USER_KEY) || "u_maya";
    const boot = getSessionToken()
      ? loadWorkspace().then(() => undefined)
      : createSession(startId).then((session) => {
          setWorkspace(session.workspace);
          setUsers(session.users);
          setPages(session.pages);
          setUserId(session.user.id);
          sessionStorage.setItem(USER_KEY, session.user.id);
          if (!pageId && session.pages[0]) setPageId(session.pages[0].id);
        });

    boot
      .then(() => setReady(true))
      .catch((err) => {
        clearSession();
        handleApiFailure(err, "Could not start demo session");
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

  async function onSwitchUser(nextId: string) {
    setBusy("switch");
    setError(null);
    try {
      const result = await switchSession(nextId);
      setUserId(result.user.id);
      sessionStorage.setItem(USER_KEY, result.user.id);
      await loadWorkspace();
      await loadDetail();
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
    const gate = getDigestGateState();
    if (!gate.allowed) {
      setError(
        `Digest cooldown active — try again in about ${Math.ceil(gate.retryAfterMs / 1000)}s (${gate.remainingThisHour} left this hour).`,
      );
      return;
    }
    setBusy("digest");
    setError(null);
    try {
      const result = await generateDigest(pageId);
      setDigest(result);
      setDigestGateTick((value) => value + 1);
    } catch (err) {
      handleApiFailure(err, "Digest failed");
    } finally {
      setBusy(null);
    }
  }

  async function onReset() {
    setBusy("reset");
    try {
      await resetDemo();
      await loadWorkspace();
      await loadDetail();
      setDigest(null);
    } catch (err) {
      handleApiFailure(err, "Reset failed");
    } finally {
      setBusy(null);
    }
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
          <p className="meta">Starting demo session…</p>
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

        <label className="user-switcher">
          <span>View as</span>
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
      </header>

      <div className="layout">
        <aside className="sidebar">
          <div className="sidebar-head">
            <h2>Pages</h2>
            {viewer?.role === "admin" ? (
              <button type="button" className="linkish" onClick={onReset}>
                Reset demo data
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
                  <span className={`status pill status-${page.status}`}>
                    {page.status.replace("_", " ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="meta">API: {getApiBaseLabel()}</p>
          {viewer ? (
            <p className="meta">
              Signed in demo identity: {viewer.title} · {viewer.role}
            </p>
          ) : null}
        </aside>

        <main className="main">
          {error ? <p className="error">{error}</p> : null}
          {busy ? <p className="meta">Working: {busy}…</p> : null}

          {!detail ? (
            <p className="meta">Select a page to begin.</p>
          ) : (
            <>
              {detail.page.changedSinceApproval ? (
                <div className="banner warn" role="status">
                  Changed since approval — prior approval applied to an older
                  version. Request a new review for this draft.
                </div>
              ) : null}

              <section className="doc-header">
                <div>
                  <h1>{detail.page.title}</h1>
                  <p className="meta">
                    Status (system-set):{" "}
                    <strong>{detail.page.status.replace("_", " ")}</strong>
                    {detail.currentVersion
                      ? ` · v${detail.currentVersion.versionNumber}`
                      : ""}
                    {detail.approvedVersion
                      ? ` · last approved v${detail.approvedVersion.versionNumber}`
                      : ""}
                  </p>
                </div>
                {detail.permissions.canEdit ? (
                  <button
                    type="button"
                    onClick={() => setEditing((value) => !value)}
                  >
                    {editing ? "Cancel edit" : "Edit page"}
                  </button>
                ) : null}
              </section>

              {editing ? (
                <form className="panel" onSubmit={onSaveEdit}>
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
                  <pre>{detail.currentVersion?.content ?? ""}</pre>
                </article>
              )}

              <div className="columns">
                <section className="panel">
                  <h2>Reviewer tracker</h2>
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
                        Due {detail.review.dueDate.slice(0, 10)}
                      </p>
                      <ul className="tracker">
                        {detail.review.reviewerIds.map((id) => {
                          const user = users.find((u) => u.id === id);
                          const row = detail.review?.reviewers[id];
                          return (
                            <li key={id}>
                              <div>
                                <strong>{user?.name ?? id}</strong>
                                <span className="meta">
                                  {" "}
                                  {user?.group ? `· ${user.group}` : ""}
                                </span>
                              </div>
                              <span
                                className={`pill status-${row?.status ?? "pending"}`}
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
                      <p className="meta">
                        Progress:{" "}
                        {
                          Object.values(detail.review.reviewers).filter(
                            (r) => r.status === "approved",
                          ).length
                        }{" "}
                        approved
                      </p>
                      {detail.permissions.canReview ? (
                        <div className="row-actions">
                          <button
                            type="button"
                            onClick={() => onDecide("approved")}
                            disabled={busy !== null}
                          >
                            Approve this version
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => onDecide("changes_requested")}
                            disabled={busy !== null}
                          >
                            Request changes
                          </button>
                        </div>
                      ) : null}
                    </>
                  )}
                </section>

                <section className="panel">
                  <h2>Request review</h2>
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
                        disabled={
                          busy !== null || selectedReviewers.length === 0
                        }
                      >
                        Send review request
                      </button>
                    </form>
                  ) : (
                    <p className="meta">
                      Only authors/admins can request review in this demo.
                    </p>
                  )}
                </section>
              </div>

              <section className="panel">
                <div className="row-between">
                  <h2>Comments visible to you</h2>
                  <p className="meta">
                    Showing {detail.comments.length} of{" "}
                    {detail.commentTotalOnPage} (permissions filtered on the
                    server)
                  </p>
                </div>
                <ul className="comments">
                  {detail.comments.map((comment) => {
                    const author = users.find((u) => u.id === comment.authorId);
                    return (
                      <li key={comment.id} id={comment.id}>
                        <p className="meta">
                          <code>{comment.id}</code> · {author?.name} ·{" "}
                          {comment.audience}
                          {comment.resolved ? " · resolved" : ""}
                        </p>
                        <p>{comment.body}</p>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section className="panel">
                <div className="row-between">
                  <h2>AI feedback digest</h2>
                  <button
                    type="button"
                    onClick={() => void onDigest()}
                    disabled={busy !== null || !digestGate.allowed}
                  >
                    {digestGate.allowed
                      ? "Generate digest (Claude)"
                      : `Digest cooling down (${Math.ceil(digestGate.retryAfterMs / 1000)}s)`}
                  </button>
                </div>
                <p className="disclaimer">
                  Digest uses a <strong>real</strong> Claude call, capped in this
                  browser to 4 per hour with a 90s cooldown. Comments are
                  permission-filtered on the backend before the model sees them.
                  The AI never approves or recommends approval.
                </p>
                <p className="meta">
                  Remaining digests this hour: {digestGate.remainingThisHour}
                </p>
                {digest ? (
                  <>
                    <p className="meta">
                      Sent {digest.digest.commentCountSent} comments · hid{" "}
                      {digest.hiddenCommentCount} from this viewer ·{" "}
                      {digest.digest.model}
                    </p>
                    <p className="disclaimer">{digest.digest.disclaimer}</p>
                    <ul className="digest-list">
                      {digest.digest.items.map((item, index) => (
                        <li key={`${item.kind}-${index}`}>
                          <span className={`pill kind-${item.kind}`}>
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
                        onClick={() => pageId && rateDigest(pageId, "up")}
                      >
                        Helpful
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => pageId && rateDigest(pageId, "down")}
                      >
                        Not helpful
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="meta">
                    Switch to Casey (view-only) and generate a digest to demo
                    permission filtering.
                  </p>
                )}
              </section>

              <div className="columns">
                <section className="panel">
                  <h2>Mock Slack reminders</h2>
                  <p className="meta">
                    MOCKED — messages that would be sent to pending/overdue
                    reviewers.
                  </p>
                  {detail.slackReminders.length === 0 ? (
                    <p className="meta">No pending/overdue reviewers.</p>
                  ) : (
                    <ul className="slack">
                      {detail.slackReminders.map((msg, index) => (
                        <li key={`${msg.toUserId}-${index}`}>
                          <p className="meta">
                            {msg.channel} · {msg.severity}
                          </p>
                          <p>{msg.text}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="panel">
                  <h2>Approval history</h2>
                  <ul className="audit">
                    {audit.map((event) => (
                      <li key={event.id}>
                        <p className="meta">
                          {event.at.slice(0, 16).replace("T", " ")} ·{" "}
                          {event.type}
                        </p>
                        <p>{event.detail}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>

              {adminAudit ? (
                <section className="panel">
                  <h2>Admin audit (all pages)</h2>
                  <ul className="audit">
                    {adminAudit.map((event) => (
                      <li key={event.id}>
                        <p className="meta">
                          {event.at.slice(0, 16).replace("T", " ")} ·{" "}
                          {event.pageId ?? "—"} · {event.type}
                        </p>
                        <p>{event.detail}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <section className="panel">
                <h2>Version history</h2>
                <ul className="versions">
                  {detail.versions.map((version) => (
                    <li key={version.id}>
                      <strong>v{version.versionNumber}</strong>
                      {version.pinnedLabel ? (
                        <span className="pill"> {version.pinnedLabel}</span>
                      ) : null}
                      <span className="meta">
                        {" "}
                        · {version.createdAt.slice(0, 10)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
