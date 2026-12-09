/**
 * POST /api/ask
 * Body: { "prompt": "...", "context"?: "...", "filename"?: "..." }
 * Optional PDF/document text is prepended so Claude can answer with that context.
 * Calls Claude on the server and returns { answer, model }.
 */
import { Router } from "express";

import { askClaude } from "../services/claude.js";

export const askRouter = Router();

const MAX_PROMPT = 20_000;
const MAX_CONTEXT = 100_000;

function buildMessage(prompt: string, context: string, filename: string): string {
  if (!context) return prompt;

  const label = filename || "document";
  return [
    `Use the following document as primary context when answering.`,
    `Document name: ${label}`,
    ``,
    `--- BEGIN DOCUMENT ---`,
    context,
    `--- END DOCUMENT ---`,
    ``,
    `Question:`,
    prompt,
  ].join("\n");
}

askRouter.post("/", async (req, res) => {
  try {
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const context =
      typeof req.body?.context === "string" ? req.body.context.trim() : "";
    const filename =
      typeof req.body?.filename === "string" ? req.body.filename.trim() : "";

    if (!prompt) {
      res.status(400).json({ error: 'Request body must include a non-empty "prompt" string.' });
      return;
    }

    // Soft guards so a runaway client cannot burn the whole API budget.
    if (prompt.length > MAX_PROMPT) {
      res.status(400).json({ error: `Prompt is too long (max ${MAX_PROMPT.toLocaleString()} characters).` });
      return;
    }
    if (context.length > MAX_CONTEXT) {
      res.status(400).json({
        error: `Document context is too long (max ${MAX_CONTEXT.toLocaleString()} characters). Try a shorter PDF.`,
      });
      return;
    }

    const result = await askClaude(buildMessage(prompt, context, filename));
    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[ask]", message);

    // Missing key is a configuration problem (503), not a bad request.
    if (message.includes("ANTHROPIC_API_KEY")) {
      res.status(503).json({ error: message });
      return;
    }

    res.status(502).json({
      error: "Failed to get a response from Claude. Check server logs for details.",
    });
  }
});
