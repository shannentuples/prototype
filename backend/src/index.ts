/**
 * Express API entrypoint.
 *
 * Deploy target: Railway (Node service).
 * Local: `npm run dev` from /backend (or `npm run dev` from repo root).
 */
import "dotenv/config";
import cors from "cors";
import express from "express";

import { ensurePdfDomPolyfills } from "./polyfills.js";
import { askRouter } from "./routes/ask.js";
import { extractRouter } from "./routes/extract.js";

// pdf-parse / pdfjs may expect browser globals; polyfill before routes load them.
ensurePdfDomPolyfills();

const app = express();

// Railway injects PORT. Locally we default to 4000.
const port = Number(process.env.PORT ?? 4000);

// Comma-separated list so you can allow localhost + your Vercel URL.
// Include both localhost and 127.0.0.1 locally — browsers treat them as different origins.
// Example: CLIENT_ORIGIN=http://localhost:5173,https://your-app.vercel.app
const clientOrigins = (
  process.env.CLIENT_ORIGIN ??
  "http://localhost:5173,http://127.0.0.1:5173"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Non-browser clients (curl, Railway health checks, evals) often omit Origin.
      if (!origin) {
        callback(null, true);
        return;
      }
      if (clientOrigins.includes(origin) || clientOrigins.includes("*")) {
        callback(null, true);
        return;
      }
      // Deny without throwing — throwing here can crash the request hard on some hosts.
      console.warn(`CORS blocked for origin: ${origin}`);
      callback(null, false);
    },
  }),
);

app.use(express.json({ limit: "1mb" }));

// Simple liveness check — useful for Railway and for evals.
app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "interview-ai-backend",
    hasAnthropicKey: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
  });
});

// Same health route under /api so the Vite proxy (/api → backend) can hit it.
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "interview-ai-backend",
    hasAnthropicKey: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
  });
});

app.use("/api/ask", askRouter);
app.use("/api/extract-pdf", extractRouter);

// Bind 0.0.0.0 so Railway's proxy can reach the process (not just localhost).
// The public domain's "target port" in Railway must match this same PORT value.
app.listen(port, "0.0.0.0", () => {
  console.log(`Backend listening on 0.0.0.0:${port}`);
  console.log(`Set Railway domain target port to: ${port}`);
  console.log(`CORS allowing: ${clientOrigins.join(", ")}`);
});

process.on("uncaughtException", (err) => {
  console.error("uncaughtException", err);
});
process.on("unhandledRejection", (err) => {
  console.error("unhandledRejection", err);
});
