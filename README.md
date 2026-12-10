# Pagewell Review & Approvals (V1 prototype): trusted sign-off for internal policy documents.

**Live app:** https://prototype-pagewell.vercel.app  
**GitHub:** https://github.com/shannentuples/prototype

---

## The problem

Policy reviews stall when feedback is scattered, conflicting, or hard to prove later. Teams need a clear record of who signed off on which version.

**Who it’s for:** Business-plan teams that need provable sign-off on internal policies (Legal, Security, Ops, authors).

---

## Demo script (~60 seconds)

Matches the in-app **Demo guide**:

1. As **Maya**, open *Information Security Policy* and **Generate digest**.
2. Switch to **Casey**: the restricted Security page (*Incident Response Playbook*) is hidden; digest only works on pages she can open.
3. Switch to **Sam** and **Approve this version**.
4. Switch back to **Maya**, **Edit page**, save — approval clears and the review restarts for the new version.

Persona switcher is in the header. **Reset workspace** (admin) reloads the seed if the shared demo state drifts.

---

## What’s REAL vs MOCKED

| Piece | Real / Mocked |
| --- | --- |
| Users, pages, versions, comments, reviews | **MOCKED** seed (`backend/data/seed.json`), in-memory store |
| Request review / approve / edit / audit | **REAL** Express API logic |
| Page access (View → Full) | **REAL** ACL; list/detail/digest enforce it |
| AI feedback digest | **REAL** Claude call after access check |
| Slack reminders panel | **MOCKED** strings from pending/overdue reviewers |
| Auth | **Demo sessions** — signed Bearer token per persona; per-IP rate limits |
| Database | **None** — memory only; reset reloads seed |

---

## How the AI digest works

- Groups near-duplicate comments, flags conflicts, lists unresolved items.
- **Never approves** and never recommends approval (prompt + UI disclaimer).
- Each digest item cites **source comment IDs** so reviewers can jump to the originals.
- Runs only after a **page-access check**. Users without access get **403**; Claude is not called. Digests include all comments on pages the user can open.

---

## Evaluation

Labeled cases in `evals/digest-cases.json` (~30 across all four pages) score the live digest: duplicates, conflicts, short/no-conflict threads, citation validity, and the Casey → Incident Response Playbook **403 / no Claude call** path. `npm run evals` also runs the citation-sanitizer unit test.

```bash
npm run evals          # citation unit test + digest labeled scoring (needs Claude on the API)
npm run evals:smoke    # health, session, ACL smoke checks
```

**Latest results** (local API with Claude key, **Dec 10, 2026**, America/Phoenix):

| Suite / metric | Result |
| --- | --- |
| `npm run evals` overall | **91 / 93 checks passed — 98%** |
| Conflicts caught | **13 / 13 — 100%** |
| Flagged conflicts that are real | **22 / 22 — 100%** |
| Duplicate grouping | **14 / 16 — 88%** |
| Citation validity | **29 / 29 — 100%** |
| Average cost per digest | **$0.009483** (n=29) |
| `npm run evals:smoke` | **7 / 7 passed** (prior run) |

Claude output varies; occasional misses on duplicate grouping are expected.

---

## Permissions

Sharing is **workspace / space / page** level (not per-comment):

| Level | Can do |
| --- | --- |
| **View** | Open page, read all comments, generate digest |
| **Comment** | View + add and reply to comments. |
| **Edit** | Edit content, request review |
| **Full** | Edit + admin-style control on that page |

Backend checks access **before** any Claude call. No access → **403**, no Claude call. Seed: Maya (author) has Edit on the Security space and Full on *Incident Response Playbook*; Casey has View on Company Policies only — IRP stays hidden and returns 403 for her.

---

## Cost and safety controls

- Digest endpoint: **~30 requests / hour / IP** (429 with retry guidance).
- `ANTHROPIC_API_KEY` stays **server-side only** (never shipped to the browser).
- No customer database — demo data lives in process memory / seed reset.
- Prototype does **not** fine-tune or train models on workspace content; digests are one-off Messages API calls.

---

## Out of scope for V1 (planned for V2)

- External / client sign-off  
- E-signature  
- Notification digests  
- Multi-stage workflows  
- AI version comparison  

---

## Architecture & local run

```
Browser (Vite UI on Vercel)
  └─ Bearer session (persona switcher)
       └─ Express API (Railway)
            ├─ in-memory store ← seed.json
            ├─ permissions.resolvePageAccess()
            └─ Claude (digest only; skipped on 403)
```

```bash
npm install
cp backend/.env.example backend/.env   # set ANTHROPIC_API_KEY
npm run dev                            # API :4000 + UI :5173
curl http://localhost:4000/health
```

Optional: `VITE_API_BASE_URL` overrides the API host. Production builds use the Railway URL in `frontend/src/api.ts`.

---

## Known limitations & deploy notes

**Limitations**

- No real SSO, Slack, email, or durable DB — Railway restarts wipe in-memory state (use **Reset workspace**).
- Digest quality depends on the model; JSON parse is best-effort.
- Multi-round review UX is intentionally thin.

**Deploy**

- **Frontend:** Vercel (repo root `vercel.json` builds the Vite workspace). Live: https://prototype-pagewell.vercel.app  
- **Backend:** Railway, service root `backend`. Keep `ANTHROPIC_API_KEY` set. CORS allows local Vite origins and the exact production UI `https://prototype-pagewell.vercel.app` (no `*.vercel.app` wildcard). After a backend change, deploy **latest `main`** (not “Redeploy” on an old build) until `GET /health` shows `"version":"pagewell-v1.5"`.
