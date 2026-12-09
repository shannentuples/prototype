# Interview AI Starter

Standalone foundation for a timed AI prototyping interview (separate from other portfolio apps). Stack: React + Vite on Grok Build (`*.apps.grok.bot`), Express + TypeScript on Railway, Claude called only from the backend.

This repo is intentionally thin. It gives you working upload → extract, prompt → Claude, health checks, evals, and deploy wiring — not product features. When the interview prompt arrives, extend these endpoints and the single frontend page.

**Live demo:** https://prototype.apps.grok.bot  
**API:** Railway service (public URL baked into the production frontend).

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
│ (Grok Build)   │◀───────│     (Railway)      │◀───────│             │
└────────────────┘        └────────────────────┘        └─────────────┘
```

- **`/frontend`** — React + TypeScript SPA (Vite). File upload, prompt box, results panel. Talks only to your API (never to Anthropic directly). Published via Grok Build to `https://prototype.apps.grok.bot`.
- **`/backend`** — Express + TypeScript. Routes:
  - `GET /health` (and `GET /api/health`) — liveness + whether `ANTHROPIC_API_KEY` is loaded
  - `POST /api/ask` — `{ prompt }` → Claude text answer (PDF text is embedded in the prompt by the UI)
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
- **Uploaded PDFs** — processed in memory on the backend for this starter; nothing is written to disk or a database yet. The UI notes that prompts/PDFs go to your backend (and may reach Anthropic).
- **CORS** — backend `CLIENT_ORIGIN` allowlist (localhost + `https://prototype.apps.grok.bot`).
- **Rate limits** — per-IP limits on Ask and PDF extract.
- **Optional token** — if you set `INTERVIEW_API_TOKEN` on the server, Ask/Extract require a Bearer token (off by default for the demo).
- **Frontend config** — production builds default to your Railway URL in code (public host). Grok Build strips `.env.production`, so do not rely on env files for the published app. Locally the Vite proxy works with an empty base URL.

_(Add any third-party systems the interview prompt requires.)_

## Tradeoffs

- **Simple Express monolith vs. serverless functions** — one long-lived Node service on Railway is easier to reason about for PDF + Claude during an interview.
- **In-memory PDF parse vs. object storage** — fine for demos; not durable or multi-instance safe.
- **Rate limits vs. full user auth** — slows casual abuse of Claude spend; not multi-tenant isolation.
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

## Deploy walkthrough (GitHub → Railway → Grok Build)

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

3. Confirm `frontend/`, `backend/`, `evals/`, and `README.md` are on GitHub.
4. Confirm `.env` files are **not** on GitHub (only `*.example`).

### B. Deploy backend to Railway

1. Go to [Railway](https://railway.app) → **New Project** → **Deploy from GitHub repo** → select this repo.
2. **Important:** open the service → **Settings** → set **Root Directory** to `backend` (not the repo root).  
   If Root Directory stays `/`, Railpack looks at the npm workspaces root and fails with “no start command”.
3. With Root Directory = `backend`, Railway should pick up:
   - Build: `npm install && npm run build`
   - Start: `npm start`  
   (There is also a root `railway.toml` / `backend/Dockerfile` fallback for Node 22 + pdf2json.)
4. Variables → add:
   - `ANTHROPIC_API_KEY` = your key
   - `CLIENT_ORIGIN` = `http://localhost:5173,http://127.0.0.1:5173,https://prototype.apps.grok.bot`
   - `ANTHROPIC_MODEL` (optional)
   - `INTERVIEW_API_TOKEN` (optional — only if you want Bearer auth on Ask/Extract)
5. Generate a public domain (Railway → Settings → Networking → Generate Domain).
6. Copy the HTTPS URL, e.g. `https://your-service.up.railway.app`.
7. Align the domain **target port** with the process `PORT` (listen on `0.0.0.0`).
8. Verify:

```bash
curl https://YOUR-RAILWAY-URL/health
```

You should see `{"ok":true,...}`.

### C. Publish frontend on Grok Build

1. From the Cloud Agent / Grok Build chat for this project, publish the **`frontend`** folder (not the monorepo root).
2. Confirm the publish when prompted (or rely on Auto-Publish if it is enabled).
3. Open the live app, e.g. `https://prototype.apps.grok.bot`.
4. Production builds call Railway via the API base URL in `frontend/src/api.ts` (Grok Build does not ship `.env.production`).

### D. Connect CORS

1. Railway → Variables → ensure `CLIENT_ORIGIN` includes `https://prototype.apps.grok.bot` (and localhost for local UI).
2. Redeploy Railway after env changes.
3. Open the Grok Build URL → upload a PDF → ask a question about it → confirm Results use the document.
4. If the browser blocks the request, check DevTools → Network (usually CORS).

### E. Optional: git-based Railway deploys

If Railway is GitHub-connected, pushes to `main` can auto-redeploy the backend. If not, deploy manually from your machine with the Railway CLI when needed:

```bash
# from repo root, with Railway CLI logged in
railway up backend --path-as-root
```

---

## Repo map

```text
frontend/          Vite + React UI (published on Grok Build)
backend/           Express API on Railway (Claude + PDF extract)
evals/             pass/fail checks against the API
README.md          this file
```
