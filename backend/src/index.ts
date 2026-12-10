/**
 * Express API entrypoint — Pagewell + original interview utilities.
 *
 * Deploy target: Railway (Node service).
 * Local: `npm run dev` from /backend (or `npm run dev` from repo root).
 */
import "dotenv/config";
import cors from "cors";
import express from "express";

import { createRejectCrossSiteWrites } from "./middleware/demoUser.js";
import {
  askRateLimit,
  extractRateLimit,
  requireApiToken,
} from "./middleware/protect.js";
import { askRouter } from "./routes/ask.js";
import { extractRouter } from "./routes/extract.js";
import { pagewellRouter } from "./routes/pagewell.js";
import { refreshOverdue } from "./store.js";

const app = express();

// Railway (and most hosts) sit behind a proxy — needed for accurate rate-limit IPs.
app.set("trust proxy", 1);

const port = Number(process.env.PORT ?? 4000);

const clientOrigins = (
  process.env.CLIENT_ORIGIN ??
  "http://localhost:5173,http://127.0.0.1:5173,https://prototype.apps.grok.bot"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (clientOrigins.includes(origin) || clientOrigins.includes("*")) {
        callback(null, true);
        return;
      }
      console.warn(`CORS blocked for origin: ${origin}`);
      callback(null, false);
    },
  }),
);

app.use(express.json({ limit: "2mb" }));
// Allow writes from published frontend origins (different host than Railway).
app.use(createRejectCrossSiteWrites(clientOrigins));

// Mark overdue reviewers when the process boots.
refreshOverdue();

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "pagewell-backend",
    version: "pagewell-v1.1",
    hasAnthropicKey: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
  });
});

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "pagewell-backend",
    version: "pagewell-v1.1",
    hasAnthropicKey: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
  });
});

// Pagewell product API
app.use("/api", pagewellRouter);

// Original interview utilities (optional)
app.use("/api/ask", requireApiToken, askRateLimit, askRouter);
app.use("/api/extract-pdf", requireApiToken, extractRateLimit, extractRouter);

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
