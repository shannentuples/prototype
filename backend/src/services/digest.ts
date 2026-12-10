/**
 * AI feedback digest — REAL Claude call.
 * Never approves or recommends approval. Groups duplicates, flags conflicts,
 * lists unresolved items, and cites source comment IDs.
 */
import { CLAUDE_MODEL, getAnthropicClient } from "./claude.js";
import type { Comment, User } from "../types.js";

export type DigestItem = {
  summary: string;
  kind: "duplicate_group" | "conflict" | "unresolved";
  commentIds: string[];
};

export type DigestResult = {
  model: string;
  disclaimer: string;
  items: DigestItem[];
  rawText: string;
  commentCountSent: number;
};

const DISCLAIMER =
  "AI-generated feedback digest for navigation only. It does not approve documents or recommend approval. Always read the source comments.";

export async function buildFeedbackDigest(input: {
  pageTitle: string;
  viewer: User;
  comments: Comment[];
  usersById: Record<string, User>;
}): Promise<DigestResult> {
  const { pageTitle, viewer, comments, usersById } = input;

  if (comments.length === 0) {
    return {
      model: CLAUDE_MODEL,
      disclaimer: DISCLAIMER,
      items: [],
      rawText: "No comments visible to this user.",
      commentCountSent: 0,
    };
  }

  const payload = comments.map((c) => ({
    id: c.id,
    author: usersById[c.authorId]?.name ?? c.authorId,
    group: usersById[c.authorId]?.group ?? "",
    resolved: c.resolved,
    topic: c.topic ?? null,
    body: c.body,
  }));

  const prompt = [
    `You are helping reviewers navigate feedback on an internal policy document in Pagewell.`,
    `Document title: ${pageTitle}`,
    `Viewer role: ${viewer.role} (${viewer.name}).`,
    ``,
    `CRITICAL RULES:`,
    `- NEVER approve the document.`,
    `- NEVER recommend approval or rejection.`,
    `- Only organize feedback that appears in the comment list.`,
    `- Every item MUST include the source comment id(s) exactly as given.`,
    `- Prefer grouping near-duplicate comments.`,
    `- Flag genuine conflicts (opposing requirements) separately.`,
    `- List remaining unresolved items that are not already covered.`,
    ``,
    `Return ONLY valid JSON with this shape:`,
    `{`,
    `  "items": [`,
    `    { "kind": "duplicate_group" | "conflict" | "unresolved", "summary": string, "commentIds": string[] }`,
    `  ]`,
    `}`,
    ``,
    `Comments JSON:`,
    JSON.stringify(payload, null, 2),
  ].join("\n");

  const client = getAnthropicClient();
  const response = await client.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 1600,
    messages: [{ role: "user", content: prompt }],
  });

  const rawText = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();

  const items = parseDigestItems(rawText, new Set(comments.map((c) => c.id)));

  return {
    model: CLAUDE_MODEL,
    disclaimer: DISCLAIMER,
    items,
    rawText,
    commentCountSent: comments.length,
  };
}

function parseDigestItems(
  rawText: string,
  allowedIds: Set<string>,
): DigestItem[] {
  const jsonSlice = extractJsonObject(rawText);
  if (!jsonSlice) return [];

  try {
    const parsed = JSON.parse(jsonSlice) as { items?: unknown };
    if (!Array.isArray(parsed.items)) return [];

    return parsed.items
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const row = item as Record<string, unknown>;
        const kind = row.kind;
        const summary = typeof row.summary === "string" ? row.summary.trim() : "";
        const commentIds = Array.isArray(row.commentIds)
          ? row.commentIds.filter(
              (id): id is string =>
                typeof id === "string" && allowedIds.has(id),
            )
          : [];
        if (
          !summary ||
          (kind !== "duplicate_group" &&
            kind !== "conflict" &&
            kind !== "unresolved")
        ) {
          return null;
        }
        return { kind, summary, commentIds } satisfies DigestItem;
      })
      .filter((x): x is DigestItem => Boolean(x));
  } catch {
    return [];
  }
}

function extractJsonObject(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return candidate.slice(start, end + 1);
}
