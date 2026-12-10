/**
 * AI feedback digest — REAL Claude call.
 * Never approves or recommends approval. Groups duplicates, flags conflicts,
 * lists unresolved items, and cites source comment IDs.
 */
import {
  CLAUDE_MODEL,
  createClaudeTextMessage,
  estimateSonnet55CostUsd,
  type TokenUsage,
} from "./claude.js";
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
  /** Items dropped because they cited a comment ID not on the page. */
  droppedInvalidCitations: number;
  usage: TokenUsage | null;
  estimatedCostUsd: number | null;
};

const DISCLAIMER =
  "AI-generated feedback digest for navigation only. It does not approve documents or recommend approval. Always read the source comments.";

type RawDigestItem = {
  summary: string;
  kind: DigestItem["kind"];
  commentIds: string[];
};

/**
 * Drop any digest item that cites a comment ID not in `allowedIds`.
 * Valid items keep only (already-valid) citation IDs.
 */
export function sanitizeDigestItems(
  items: RawDigestItem[],
  allowedIds: Set<string>,
): { items: DigestItem[]; droppedCount: number } {
  let droppedCount = 0;
  const kept: DigestItem[] = [];

  for (const item of items) {
    const hasInvalid = item.commentIds.some((id) => !allowedIds.has(id));
    if (hasInvalid) {
      droppedCount += 1;
      continue;
    }
    kept.push({
      kind: item.kind,
      summary: item.summary,
      commentIds: [...item.commentIds],
    });
  }

  return { items: kept, droppedCount };
}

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
      droppedInvalidCitations: 0,
      usage: null,
      estimatedCostUsd: null,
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

  const result = await createClaudeTextMessage({
    label: "digest",
    prompt,
    // max_tokens includes any thinking + text on Sonnet 5.5
    maxTokens: 4096,
  });

  const rawText =
    result.answer === "(Claude returned an empty response.)"
      ? ""
      : result.answer;

  const allowedIds = new Set(comments.map((c) => c.id));
  const parsed = parseDigestItemsRaw(rawText);
  const { items, droppedCount } = sanitizeDigestItems(parsed, allowedIds);
  if (droppedCount > 0) {
    console.log(
      `[digest:citations] dropped ${droppedCount} item(s) with invalid comment ID citations`,
    );
  }

  const usage = result.usage;
  const estimatedCostUsd = usage
    ? estimateSonnet55CostUsd(usage.inputTokens, usage.outputTokens)
    : null;

  if (usage && estimatedCostUsd != null) {
    console.log(
      `[digest:cost] inputTokens=${usage.inputTokens} outputTokens=${usage.outputTokens} estimatedCostUsd=${estimatedCostUsd.toFixed(6)}`,
    );
  }

  return {
    model: result.model || CLAUDE_MODEL,
    disclaimer: DISCLAIMER,
    items,
    rawText,
    commentCountSent: comments.length,
    droppedInvalidCitations: droppedCount,
    usage,
    estimatedCostUsd,
  };
}

/** Parse model JSON without filtering citations (sanitizer runs next). */
export function parseDigestItemsRaw(rawText: string): RawDigestItem[] {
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
          ? row.commentIds.filter((id): id is string => typeof id === "string")
          : [];
        if (
          !summary ||
          (kind !== "duplicate_group" &&
            kind !== "conflict" &&
            kind !== "unresolved")
        ) {
          return null;
        }
        return { kind, summary, commentIds } satisfies RawDigestItem;
      })
      .filter((x): x is RawDigestItem => Boolean(x));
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
