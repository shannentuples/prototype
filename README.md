# Pagewell — Review & Approvals (V1)

Take-home style prototype on top of the interview starter: **React + Vite** frontend (**Vercel**), **Express + TypeScript** backend (**Railway**), **Claude** for an AI feedback digest.

**Product (fictional):** Pagewell — docs/wiki SaaS.  
**Feature:** Review & Approvals for internal policy documents (policy sign-off).  
**Workspace seed:** Brightline Insurance (Business plan).

**API:** Railway (`frontend/src/api.ts` points production at your Railway host).

---

## What is REAL vs MOCKED

| Piece | Real / Mocked |
| --- | --- |
| Users, pages, versions, comments, reviews | **MOCKED** JSON seed (`backend/data/seed.json`), in-memory store |
| Request review / approve / edit / audit | **REAL** app logic on the Express API (not a hard-coded UI fake) |
| Permissions | **REAL** workspace / space / page access (View → Full); no per-comment ACLs |
| AI feedback digest | **REAL** Claude API call (`POST /api/pages/:id/digest`) after page-access check |
| Slack reminders panel | **MOCKED** strings generated from pending/overdue reviewers |
| Auth | **Demo sessions**: server mints a signed Bearer token per persona (user switcher); abuse control is **per-IP rate limits** |
| Database | **None** — process memory; `POST /api/workspace/reset` (and `/api/demo/reset`) reloads seed |

---

## Demo script (step by step)

1. Open the app (local `http://127.0.0.1:5173` or your Vercel URL).
2. Confirm header brand **Pagewell** and workspace **Brightline Insurance**.
3. **Signed in as → Maya Chen (author).** Open *Information Security Policy v3*.
4. Note the **Changed since approval** banner (v3 edited after v2 was approved).
5. Scroll **Reviewer tracker** — mixed pending / approved / changes requested; due date may show **overdue**.
6. Open **Request review**, pick Legal + Security + Ops, due date, rule **All must approve**, submit.
7. Switch to **Jordan Blake (Legal reviewer)** → **Request changes** or **Approve this version**.
8. Switch back to Maya → **Edit page**, change retention wording, save → review clears, banner/status update (system-set status).
9. Open **AI feedback digest** → **Generate digest**. Confirm duplicate groups + conflicts cite comment IDs.
10. Switch to **Casey Nguyen (view-only)** — Incident Response Playbook is hidden; digests only run on pages she can open; she still sees every comment on those pages.
11. Switch to **Alex Rivera (admin)** → see **Admin audit (all pages)**.
12. Check **Slack reminders** on a page with pending/overdue reviewers.
13. Optional: **Reset workspace** in the sidebar to reload the seed.

---

## How to run locally

```bash
npm install
cp backend/.env.example backend/.env   # set ANTHROPIC_API_KEY
npm run dev                            # backend :4000 + frontend :5173
```

```bash
curl http://localhost:4000/health
npm run evals          # legacy health/ask/extract smoke tests
npm run evals:digest   # AI digest labeled scoring (needs Claude key)
```

---

## Architecture

```
Browser (Pagewell UI on Vercel)
   │  Bearer session (persona switcher)
   ▼
Express on Railway (/api/…)  ──► in-memory store (from seed.json)
   │
   ├─ permissions.resolvePageAccess()  (workspace / space / page)
   └─ Claude (digest only; never auto-approves; skipped on 403)
```

### Key backend files

- `backend/data/seed.json` — Brightline dummy workspace, spaces, ACL grants
- `backend/src/store.ts` — mutations, status recompute, Slack mock lines
- `backend/src/permissions.ts` — page-level access (View / Comment / Edit / Full)
- `backend/src/services/digest.ts` — Claude prompt + JSON parse
- `backend/src/routes/pagewell.ts` — REST API

### Key frontend files

- `frontend/src/App.tsx` — full clickable flows
- `frontend/src/api.ts` — API client + Railway production base URL

### Useful API routes

- `GET /api/workspace` — workspace, users, pages
- `GET /api/pages/:id` — page detail for current user
- `POST /api/pages/:id/request-review`
- `POST /api/pages/:id/decide` — `{ decision: "approved" | "changes_requested" }`
- `POST /api/pages/:id/edit` — new version; restarts review
- `POST /api/pages/:id/digest` — Claude digest for an accessible page (all comments)
- `GET /api/admin/audit` — admin only
- `POST /api/workspace/reset` — admin only

Page **status is never set by the client**; `recomputePageStatus()` owns it.

---

## Permissions

Pagewell sharing is **workspace / space / page** level — not per comment:

| Level | Meaning in this prototype |
| --- | --- |
| **View** | Open the page, read all comments, generate digest |
| **Comment** | View + (reserved for future comment writes) |
| **Edit** | Edit page content, request review |
| **Full access** | Edit + admin-style control on that page |

Anyone who can open a page sees **every** comment on it. Digests never filter comments by role once access is granted; if the user cannot open the page, list/detail/digest return **403** and Claude is not called.

Seed highlights:

- **Company Policies** space — Casey has **View** on those pages.
- **Security** space — Incident Response Playbook; only Security (Sam), IT admin (Alex), and the page author (Sam) can open it. Casey cannot.

View-only users can read + digest accessible pages, but cannot approve, request changes, or request review.

---

## How the AI digest is evaluated

Labeled cases live in `evals/digest-cases.json` (duplicates, conflicts, permission visibility).

```bash
npm run evals:digest
```

The scorer calls the live digest endpoint and checks whether returned items cite the expected comment IDs (and whether view-only hiding works). It prints a **pass rate**.

Claude output is non-deterministic — expect occasional misses; the cases document the intended signal.

---

## Known limitations

- No real auth, Slack, email, or database.
- In-memory state resets when the Railway process sleeps/restarts (use **Reset workspace** / seed reload).
- Digest quality depends on the model; JSON parsing is best-effort.
- Approving “pins” the version under review; multi-round review UX is intentionally thin for V1.
- PDF extract / generic `/api/ask` utilities remain from the starter but are not the Pagewell product surface.

---

## Deploy notes

### Frontend — Vercel

1. Push `main` to GitHub (`shannentuples/prototype`).
2. [vercel.com/new](https://vercel.com/new) → Import that repo.
3. Leave **Root Directory** empty (repo root). The root `vercel.json` builds the Vite app from the workspace.
4. Deploy. Copy the production URL (e.g. `https://something.vercel.app`).
5. Optional: set a custom domain in Vercel → Project → Settings → Domains.

Production builds already call Railway via `frontend/src/api.ts` (no Vercel env vars required).

### Backend — Railway

1. Service Root Directory: `backend`
2. Redeploy latest `main` so `/health` reports `pagewell-backend` / `pagewell-v1.3` (CORS allows `*.vercel.app`).
3. Keep `ANTHROPIC_API_KEY` set.
4. Optional: set `CLIENT_ORIGIN` to your exact Vercel URL; not required for `*.vercel.app` hosts after v1.3.
