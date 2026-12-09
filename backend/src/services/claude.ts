/**
 * Claude (Anthropic) helper.
 *
 * Interview talking point: the API key never leaves the backend.
 * The frontend only talks to our Express routes; those routes call Claude.
 */
import Anthropic from "@anthropic-ai/sdk";

// Default model — override with ANTHROPIC_MODEL in .env if needed.
export const CLAUDE_MODEL =
  process.env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-5-5";

export function getAnthropicClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    // Fail loudly so misconfigured deploys are obvious in logs / responses.
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Copy backend/.env.example to backend/.env and add your key.",
    );
  }
  return new Anthropic({ apiKey });
}

/**
 * Send a single user prompt to Claude and return the text reply.
 * Kept intentionally small — expand this when the interview prompt arrives.
 */
export async function askClaude(prompt: string): Promise<{
  answer: string;
  model: string;
}> {
  const client = getAnthropicClient();

  const response = await client.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 1024,
    messages: [{ role: "user", content: prompt }],
  });

  // Claude returns an array of content blocks; we only use text blocks here.
  const answer = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();

  return {
    model: CLAUDE_MODEL,
    answer: answer || "(Claude returned an empty response.)",
  };
}
