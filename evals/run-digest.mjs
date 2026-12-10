#!/usr/bin/env node
/**
 * Score the AI feedback digest against labeled duplicate/conflict cases.
 *
 * Usage:
 *   npm run evals:digest
 *   API_BASE_URL=http://localhost:4000 npm run evals:digest
 *
 * Requires ANTHROPIC_API_KEY on the backend for cases that call Claude.
 * Access-denied cases only need the API up (no Claude call).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = (process.env.API_BASE_URL || "http://localhost:4000").replace(
  /\/$/,
  "",
);

async function mintSession(userId) {
  const response = await fetch(`${API_BASE}/api/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `session failed (${response.status})`);
  }
  return data.token;
}

async function claudeCallCount(token) {
  const response = await fetch(`${API_BASE}/api/eval/claude-calls`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `claude-calls failed (${response.status})`);
  }
  return Number(data.count) || 0;
}

const cases = JSON.parse(
  await readFile(path.join(__dirname, "digest-cases.json"), "utf8"),
);

function overlap(a, b) {
  const setB = new Set(b);
  return a.filter((id) => setB.has(id));
}

function groupHit(expectedIds, items, kind) {
  const need = Math.min(2, expectedIds.length);
  return items.some((item) => {
    if (item.kind !== kind) return false;
    return overlap(expectedIds, item.commentIds || []).length >= need;
  });
}

function conflictHit(pair, items) {
  const [a, b] = pair;
  return items.some((item) => {
    if (item.kind !== "conflict") return false;
    const ids = new Set(item.commentIds || []);
    return ids.has(a) && ids.has(b);
  });
}

async function health() {
  try {
    const response = await fetch(`${API_BASE}/health`);
    if (!response.ok) return { ok: false, hasKey: false };
    const data = await response.json();
    return { ok: true, hasKey: Boolean(data.hasAnthropicKey) };
  } catch {
    return { ok: false, hasKey: false };
  }
}

const status = await health();
if (!status.ok) {
  console.log("SKIP all — backend not reachable");
  process.exit(0);
}

let checks = 0;
let passed = 0;
let failed = 0;

for (const testCase of cases) {
  const needsClaude = !testCase.expectStatus || testCase.expectStatus === 200;
  if (needsClaude && !status.hasKey) {
    console.log(`CASE ${testCase.id}… SKIP (no ANTHROPIC_API_KEY)`);
    continue;
  }

  process.stdout.write(`CASE ${testCase.id}… `);
  try {
    const token = await mintSession(testCase.userId);
    const before = testCase.expectNoClaudeCall
      ? await claudeCallCount(token)
      : null;

    const response = await fetch(
      `${API_BASE}/api/pages/${testCase.pageId}/digest`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: "{}",
      },
    );
    const data = await response.json();
    const expectedStatus = testCase.expectStatus ?? 200;
    const caseFails = [];

    if (response.status !== expectedStatus) {
      checks += 1;
      failed += 1;
      caseFails.push(
        `status ${response.status} (want ${expectedStatus}) ${data.error || ""}`,
      );
    } else if (expectedStatus !== 200) {
      checks += 1;
      passed += 1;
    }

    if (testCase.expectNoClaudeCall) {
      checks += 1;
      const after = await claudeCallCount(token);
      if (after === before) passed += 1;
      else {
        failed += 1;
        caseFails.push(`Claude was called (${before} → ${after})`);
      }
    }

    if (expectedStatus === 200 && response.ok) {
      const items = data.digest?.items || [];
      const visible = new Set(data.visibleCommentIds || []);

      for (const group of testCase.expectDuplicateGroups || []) {
        checks += 1;
        if (groupHit(group, items, "duplicate_group")) passed += 1;
        else {
          failed += 1;
          caseFails.push(`dup missing ${group.join(",")}`);
        }
      }

      for (const pair of testCase.expectConflicts || []) {
        checks += 1;
        if (conflictHit(pair, items)) passed += 1;
        else {
          failed += 1;
          caseFails.push(`conflict missing ${pair.join(" vs ")}`);
        }
      }

      for (const id of testCase.expectHiddenIds || []) {
        checks += 1;
        if (!visible.has(id)) passed += 1;
        else {
          failed += 1;
          caseFails.push(`should hide ${id}`);
        }
      }

      for (const id of testCase.expectVisibleIds || []) {
        checks += 1;
        if (visible.has(id)) passed += 1;
        else {
          failed += 1;
          caseFails.push(`should show ${id}`);
        }
      }
    }

    if (caseFails.length === 0) console.log("PASS");
    else console.log(`FAIL — ${caseFails.join("; ")}`);
  } catch (error) {
    failed += 1;
    console.log(
      `FAIL ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

const total = passed + failed;
const rate = total === 0 ? 0 : Math.round((passed / total) * 100);
console.log("");
console.log(
  `Digest eval checks: ${passed} passed, ${failed} failed, ${checks} labeled checks`,
);
console.log(`Pass rate: ${rate}%`);
process.exit(failed === 0 ? 0 : 1);
