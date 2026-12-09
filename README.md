# Interview AI Starter

Standalone foundation for a timed AI prototyping interview (separate from other portfolio apps). Stack: React + Vite on Vercel, Express + TypeScript on Railway, Claude called only from the backend.

This repo is intentionally thin. It gives you working upload → extract, prompt → Claude, health checks, evals, and deploy wiring — not product features. When the interview prompt arrives, extend these endpoints and the single frontend page.

## Problem

_(Fill in once you receive the interview prompt.)_

What user or business problem are you solving? What constraint makes this hard without AI?

## Solution

_(Fill in once you receive the interview prompt.)_

One paragraph on the end-to-end product: input → AI step(s) → output a human can trust.

## How it works (architecture)

```
┌────────────────┐        ┌────────────────────┐        ┌─────────────┐
│   Frontend     │───────▶│      Backend       │───────▶│   Claude    │
│ React + Vite   │  HTTP  │ Express + TypeScript│  API   │ (Anthropic) │
│   (Vercel)     │◀───────│     (Railway)      │◀───────│             │
└────────────────┘        └────────────────────┘        └─────────────┘
```

- **`/frontend`** — React + TypeScript SPA (Vite). File upload, prompt box, results panel. Talks only to your API (never to Anthropic directly).
- **`/backend`** — Express + TypeScript. Routes:
  - `GET /health` (and `GET /api/health`) — liveness + whether `ANTHROPIC_API_KEY` is loaded
  - `POST /api/ask` — `{ prompt }` → Claude text answer
  - `POST /api/extract-pdf` — multipart field `file` → extracted PDF text
- **Claude** — `@anthropic-ai/sdk` on the server only. Key stays in env vars.
- **`/evals`** — tiny scripted checks against the live API (`npm run evals`).

Locally, Vite proxies `/api` (and `/health`) to `http://localhost:4000`.

## AI approach and evals

_(Expand for the real prompt.)_

Current foundation approach:

1. Keep the model call behind `/api/ask` so the browser never sees the key.
2. Keep PDF parsing behind `/api/extract-pdf` so you can later add size limits, malware checks, or chunking in one place.
3. Run a small eval suite early so regressions are obvious while you iterate under time pressure.

```bash
# Backend must already be running on :4000
npm run evals
```

Cases live in `evals/cases.json`. Claude-dependent cases are skipped if the key is missing.

## Permissions / data access

- **Anthropic API key** — server-only (`ANTHROPIC_API_KEY`). Never prefix with `VITE_`.
- **Uploaded PDFs** — processed in memory on the backend for this starter; nothing is written to disk or a database yet. The UI discloses that prompts/PDFs go to your configured backend (and may reach Anthropic).
- **CORS** — backend `CLIENT_ORIGIN` allowlist (localhost + your published app origin).
- **Access token** — set `INTERVIEW_API_TOKEN` on Railway; enter the same value in the UI. Required on Railway so Ask/Extract are not open to the internet.
- **Rate limits** — per-IP limits on Ask and PDF extract.
- **Frontend config** — published builds do not hardcode a backend URL; paste it in the UI (session storage). Locally the Vite proxy works with an empty base URL.

_(Add any third-party systems the interview prompt requires.)_

## Tradeoffs

- **Simple Express monolith vs. serverless functions** — one long-lived Node service on Railway is easier to reason about for PDF + Claude during an interview.
- **In-memory PDF parse vs. object storage** — fine for demos; not durable or multi-instance safe.
- **Shared demo token vs. full user auth** — enough to keep a public UI from freely burning Claude spend; not multi-tenant isolation.
- **Single-page UI** — easy to explain; split into routes/components once the product shape is clear.

## What I'd do next

_(Rewrite for the real prompt. Starter ideas:)_

- Add authentication and per-user isolation if documents are sensitive.
- Chunk long PDF text before sending to Claude; add citations back to page numbers.
- Persist runs + eval results so you can show improvement over the session.
- Stream Claude tokens to the UI for a snappier demo.
- Replace the shared demo token with per-user auth if real documents are involved.

## How to run locally

### 1. Install

```bash
npm install
cp backend/.env.example backend/.env
# put your Anthropic key in backend/.env
```

### 2. Run both apps

```bash
npm run dev:backend   # http://localhost:4000
npm run dev:frontend  # http://localhost:5173
```

Or from the root: `npm run dev` (starts both).

### 3. Smoke test

```bash
curl http://localhost:4000/health
npm run evals
```

Open http://localhost:5173 — upload `evals/fixtures/hello.pdf`, then send a short prompt.

---

## Deploy walkthrough (GitHub → Railway → Vercel)

Do these in order. Backend first, so the frontend has a URL to call.

### A. Push to GitHub

1. Create a new empty GitHub repo (no README/license if this folder already has them).
2. From this project root:

```bash
git status
git add .
git commit -m "Interview AI starter: Vite frontend + Express backend foundation"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git   # if not already set
git push -u origin main
```

3. Confirm `frontend/`, `backend/`, `evals/`, `README.md`, and `vercel.json` are on GitHub.
4. Confirm `.env` files are **not** on GitHub (only `*.example`).

### B. Deploy backend to Railway

1. Go to [Railway](https://railway.app) → **New Project** → **Deploy from GitHub repo** → select this repo.
2. **Important:** open the service → **Settings** → set **Root Directory** to `backend` (not the repo root).  
   If Root Directory stays `/`, Railpack looks at the npm workspaces root and fails with “no start command”.
3. With Root Directory = `backend`, Railway should pick up:
   - Build: `npm install && npm run build`
   - Start: `npm start`  
   (There is also a root `railway.toml` fallback if the service is pointed at the monorepo root.)
4. Variables → add:
   - `ANTHROPIC_API_KEY` = your key
   - `INTERVIEW_API_TOKEN` = a long random string (required on Railway; paste the same value into the UI)
   - `CLIENT_ORIGIN` = include `https://prototype.apps.grok.bot` and localhost while testing
   - `ANTHROPIC_MODEL` (optional)
5. Generate a public domain (Railway → Settings → Networking → Generate Domain).
6. Copy the HTTPS URL, e.g. `https://backend-production-xxxx.up.railway.app`.
7. Verify:

```bash
curl https://YOUR-RAILWAY-URL/health
```

You should see `{"ok":true,...}`.

### C. Deploy frontend to Vercel

1. Go to [Vercel](https://vercel.com) → **Add New Project** → import the same GitHub repo.
2. Vercel should read root `vercel.json` (builds `frontend/`, publishes `frontend/dist`).
3. Deploy (optional `VITE_API_BASE_URL` — or paste the Railway URL in the UI instead).
4. Copy the Vercel URL, e.g. `https://your-app.vercel.app`.

### D. Connect CORS + token

1. Railway → Variables → set `CLIENT_ORIGIN` to every browser origin you use (localhost + Cursor/Vercel URL).
2. Redeploy Railway after env changes.
3. Open the app → **API settings** → paste Railway URL + `INTERVIEW_API_TOKEN` → Save.
4. Upload a PDF → send a prompt → confirm Results fill in.
5. If the browser blocks the request, check DevTools → Network (CORS / 401 token mismatch).

### E. Optional: git-based Railway deploys

If Railway is GitHub-connected, pushes to `main` can auto-redeploy the backend (same idea as Vercel for the frontend). If not, deploy manually from your machine with the Railway CLI when needed:

```bash
# from repo root, with Railway CLI logged in
railway up backend --path-as-root
```

---

## Repo map

```text
frontend/          Vite + React UI
backend/           Express API (Claude + PDF extract)
evals/             pass/fail checks against the API
vercel.json        Vercel build for /frontend
README.md          this file
```
