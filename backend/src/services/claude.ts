/**
 * Claude (Anthropic) helper — Claude Sonnet 5.5.
 *
 * Migration notes (4.5 → 5.5):
 * - Model id: `claude-sonnet-5-5`.
 * - Thinking is on by default (adaptive). Use `thinking: { type: "between_tools" }`
 *   for lowest thinking without up-front reasoning; `{ type: "disabled" }` is a 400.
 * - Do not send sampling params (temperature / top_p / top_k) — rejected on 5.5.
 * - Do not prefill assistant messages or force tool_choice any/tool.
 * - `max_tokens` covers thinking + text; raise it vs 4.5-era values.
 * - Read response `content` by block `type`, never assume content[0] is text
 *   (thinking blocks may appear first). Join every `text` block.
 *
 * Interview talking point: the API key never leaves the backend.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Message, MessageParam } from "@anthropic-ai/sdk/resources/messages";

export const CLAUDE_MODEL =
  process.env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-5-5";

/** Counts real Messages API calls (for evals asserting 403 paths skip Claude). */
let claudeCallCount = 0;

export function getClaudeCallCount(): number {
  return claudeCallCount;
}

export function resetClaudeCallCount(): void {
  claudeCallCount = 0;
}

export function getAnthropicClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Copy backend/.env.example to backend/.env and add your key.",
    );
  }
  return new Anthropic({ apiKey });
}

/** Collect text from every text content block (skip thinking / tool / etc.). */
export function textFromContentBlocks(
  content: Message["content"] | undefined,
): string {
  if (!content?.length) return "";
  return content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

/** Log the full Messages API payload so we can inspect what Claude returned. */
export function logClaudeRawResponse(label: string, response: Message): void {
  try {
    console.log(
      `[claude:${label}] raw response`,
      JSON.stringify(
        {
          id: response.id,
          model: response.model,
          role: response.role,
          stop_reason: response.stop_reason,
          stop_sequence: response.stop_sequence,
          usage: response.usage,
          content: response.content,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    console.log(`[claude:${label}] raw response (unserializable)`, response);
    console.warn(`[claude:${label}] stringify failed`, error);
  }
}

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
};

/** Sonnet 5.5 list prices: $2 / M input tokens, $10 / M output tokens. */
export function estimateSonnet55CostUsd(
  inputTokens: number,
  outputTokens: number,
): number {
  return (inputTokens * 2 + outputTokens * 10) / 1_000_000;
}

export function usageFromMessage(response: Message): TokenUsage {
  const usage = response.usage as {
    input_tokens?: number;
    output_tokens?: number;
  };
  return {
    inputTokens: Number(usage?.input_tokens) || 0,
    outputTokens: Number(usage?.output_tokens) || 0,
  };
}

export type ClaudeTextResult = {
  answer: string;
  model: string;
  stopReason: string | null;
  response: Message;
  usage: TokenUsage;
};

/**
 * Single-turn Messages call tuned for Sonnet 5.5 (no up-front thinking burn).
 */
export async function createClaudeTextMessage(input: {
  label: string;
  prompt: string;
  maxTokens?: number;
  system?: string;
}): Promise<ClaudeTextResult> {
  const client = getAnthropicClient();
  const messages: MessageParam[] = [
    { role: "user", content: input.prompt },
  ];

  claudeCallCount += 1;
  const response = await client.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: input.maxTokens ?? 4096,
    // Sonnet 5.5: lowest thinking without adaptive up-front spend.
    thinking: { type: "between_tools" },
    output_config: { effort: "medium" },
    ...(input.system ? { system: input.system } : {}),
    messages,
  });

  logClaudeRawResponse(input.label, response);

  const answer = textFromContentBlocks(response.content);
  if (!answer) {
    console.warn(
      `[claude:${input.label}] no text blocks in content (stop_reason=${response.stop_reason})`,
      response.content.map((block) => block.type),
    );
  }

  const usage = usageFromMessage(response);

  return {
    answer: answer || "(Claude returned an empty response.)",
    model: response.model || CLAUDE_MODEL,
    stopReason: response.stop_reason,
    response,
    usage,
  };
}

/**
 * Send a single user prompt to Claude and return the text reply.
 */
export async function askClaude(prompt: string): Promise<{
  answer: string;
  model: string;
}> {
  const result = await createClaudeTextMessage({
    label: "ask",
    prompt,
    maxTokens: 4096,
  });
  return {
    model: result.model,
    answer: result.answer,
  };
}
