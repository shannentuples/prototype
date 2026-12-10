/**
 * Pagewell — Review & Approvals V1 UI.
 * Intentionally one main screen + side panels so you can navigate it live.
 */
import { useEffect, useMemo, useState } from "react";

import {
  ApiError,
  clearAccessCode,
  clearSession,
  createSession,
  decideReview,
  editPage,
  fetchAccessStatus,
  fetchAdminAudit,
  fetchPageAudit,
  fetchPageDetail,
  fetchWorkspace,
  generateDigest,
  getAccessCode,
  getApiBaseLabel,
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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editing, setEditing] = useState(false);

  // Request-review form state
  const [selectedReviewers, setSelectedReviewers] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState("2026-12-20");
  const [ruleType, setRuleType] = useState<"all" | "n_of_m">("all");
  const [ruleN, setRuleN] = useState(2);
  const [accessRequired, setAccessRequired] = useState(false);
  const [unlocked, setUnlocked] = useState(
    () => Boolean(getSessionToken()) || (!import.meta.env.PROD && !getAccessCode()),
  );
  const [accessInput, setAccessInput] = useState(() => getAccessCode());
  const [unlockUserId, setUnlockUserId] = useState("u_maya");

  const viewer = useMemo(
    () => users.find((u) => u.id === userId) ?? null,
    [users, userId],
  );

  async function loadWorkspace() {
    const data = await fetchWorkspace();
    setWorkspace(data.workspace);
    setUsers(data.users);
    setPages(data.pages);
    setUserId(data.viewer.id);
    sessionStorage.setItem(USER_KEY, data.viewer.id);
    if (!pageId && data.pages[0]) setPageId(data.pages[0].id);
  }

  function lockDemo(message: string) {
    clearSession();
    clearAccessCode();
    setUnlocked(false);
    setAccessRequired(true);
    setError(message);
  }

  function handleApiFailure(err: unknown, fallback: string) {
    if (err instanceof ApiError && err.needsAccessCode) {
      lockDemo("Enter the demo access code to continue.");
      return;
    }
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
    // Fail closed in production until we know access rules + have a session.
    if (import.meta.env.PROD) {
      setAccessRequired(true);
      if (!getSessionToken()) setUnlocked(false);
    }

    fetchAccessStatus()
      .then((status) => {
        setAccessRequired(status.accessRequired);
        if (!status.accessRequired) {
          // Local open mode: mint a session with empty access code.
          if (!getSessionToken()) {
            createSession("", userId)
              .then((boot) => {
                setWorkspace(boot.workspace);
                setUsers(boot.users);
                setPages(boot.pages);
                setUserId(boot.user.id);
                setUnlocked(true);
                if (!pageId && boot.pages[0]) setPageId(boot.pages[0].id);
              })
              .catch((err) => handleApiFailure(err, "Could not start local session"));
          } else {
            setUnlocked(true);
          }
          return;
        }
        setUnlocked(Boolean(getSessionToken()));
      })
      .catch(() => {
        setAccessRequired(true);
        if (!getSessionToken()) setUnlocked(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!unlocked) return;
    if (!getSessionToken()) return;
    loadWorkspace().catch((err) =>
      handleApiFailure(err, "Failed to load workspace"),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlocked]);

  useEffect(() => {
    if (!pageId || !unlocked || !getSessionToken()) return;
    setBusy("load");
    setError(null);
    loadDetail(pageId)
      .catch((err) => handleApiFailure(err, "Failed to load page"))
      .finally(() => setBusy(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, unlocked, userId]);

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
    setBusy("digest");
    setError(null);
    try {
      const result = await generateDigest(pageId);
      setDigest(result);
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

  async function onUnlock(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy("unlock");
    try {
      const boot = await createSession(accessInput, unlockUserId);
      setWorkspace(boot.workspace);
      setUsers(boot.users);
      setPages(boot.pages);
      setUserId(boot.user.id);
      sessionStorage.setItem(USER_KEY, boot.user.id);
      if (!pageId && boot.pages[0]) setPageId(boot.pages[0].id);
      setUnlocked(true);
    } catch (err) {
      clearSession();
      clearAccessCode();
      setUnlocked(false);
      handleApiFailure(err, "Access code rejected");
    } finally {
      setBusy(null);
    }
  }

  if (accessRequired && !unlocked) {
    return (
      <div className="shell unlock-shell">
        <form className="panel unlock-card" onSubmit={onUnlock}>
          <p className="brand">Pagewell</p>
          <h1>Demo access</h1>
          <p className="meta">
            Share this link publicly, but keep the access code private to your
            reviewers. After unlock, the server mints a signed session for the
            persona you pick — the browser cannot forge identities.
          </p>
          {error ? <p className="error">{error}</p> : null}
          <label className="field">
            Access code
            <input
              type="password"
              value={accessInput}
              onChange={(event) => setAccessInput(event.target.value)}
              autoComplete="off"
              required
            />
          </label>
          <label className="field">
            Start as
            <select
              value={unlockUserId}
              onChange={(event) => setUnlockUserId(event.target.value)}
            >
              <option value="u_maya">Maya Chen (author)</option>
              <option value="u_jordan">Jordan Blake (Legal reviewer)</option>
              <option value="u_sam">Sam Okonkwo (Security reviewer)</option>
              <option value="u_priya">Priya Nair (Ops reviewer)</option>
              <option value="u_elena">Elena Vos (HR reviewer)</option>
              <option value="u_alex">Alex Rivera (admin)</option>
              <option value="u_casey">Casey Nguyen (view-only)</option>
            </select>
          </label>
          <button type="submit" disabled={busy !== null || !accessInput.trim()}>
            Unlock demo
          </button>
        </form>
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
                    onClick={onDigest}
                    disabled={busy !== null}
                  >
                    Generate digest (Claude)
                  </button>
                </div>
                <p className="disclaimer">
                  Digest uses a <strong>real</strong> Claude call. Comments are
                  permission-filtered on the backend before the model sees them.
                  The AI never approves or recommends approval.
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
