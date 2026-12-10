#!/usr/bin/env node
/**
 * Score the AI feedback digest against labeled duplicate/conflict cases.
 *
 * Usage:
 *   npm run evals
 *   API_BASE_URL=http://localhost:4000 npm run evals
 *
 * Requires ANTHROPIC_API_KEY on the backend for cases that call Claude.
 * Access-denied cases only need the API up (no Claude call).
 *
 * Reports separately:
 *   - conflicts caught (recall on labeled pairs)
 *   - flagged conflicts that are real (precision vs trueConflictPairs)
 *   - duplicate grouping
 *   - citation validity
 * Plus average estimated cost per digest call.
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

function pairKey(a, b) {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

function goldConflictKeys(testCase) {
  const pairs = [
    ...(testCase.trueConflictPairs || []),
    ...(testCase.expectConflicts || []),
  ];
  return new Set(pairs.map(([a, b]) => pairKey(a, b)));
}

function conflictItemIsReal(item, goldKeys) {
  const ids = item.commentIds || [];
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      if (goldKeys.has(pairKey(ids[i], ids[j]))) return true;
    }
  }
  return false;
}

function citationsValid(items, visibleIds) {
  const allowed = new Set(visibleIds);
  return items.every((item) =>
    (item.commentIds || []).every((id) => allowed.has(id)),
  );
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

function bucket() {
  return { passed: 0, failed: 0 };
}

function mark(bucketRef, ok) {
  if (ok) bucketRef.passed += 1;
  else bucketRef.failed += 1;
}

const status = await health();
if (!status.ok) {
  console.log("SKIP all — backend not reachable");
  process.exit(0);
}

const metrics = {
  conflictsCaught: bucket(),
  conflictPrecision: bucket(),
  duplicates: bucket(),
  citations: bucket(),
  other: bucket(),
};

const costs = [];
let checks = 0;
let passed = 0;
let failed = 0;

function recordCheck(ok, metricKey, caseFails, detail) {
  checks += 1;
  if (ok) {
    passed += 1;
    mark(metrics[metricKey], true);
  } else {
    failed += 1;
    mark(metrics[metricKey], false);
    caseFails.push(detail);
  }
}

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
      recordCheck(
        false,
        "other",
        caseFails,
        `status ${response.status} (want ${expectedStatus}) ${data.error || ""}`,
      );
    } else if (expectedStatus !== 200) {
      recordCheck(true, "other", caseFails, "");
    }

    if (testCase.expectNoClaudeCall) {
      const after = await claudeCallCount(token);
      recordCheck(
        after === before,
        "other",
        caseFails,
        `Claude was called (${before} → ${after})`,
      );
    }

    if (expectedStatus === 200 && response.ok) {
      const items = data.digest?.items || [];
      const visible = data.visibleCommentIds || [];
      const visibleSet = new Set(visible);
      const cost = data.digest?.estimatedCostUsd;
      if (typeof cost === "number" && Number.isFinite(cost)) {
        costs.push(cost);
      }

      recordCheck(
        citationsValid(items, visible),
        "citations",
        caseFails,
        "invalid citation(s) in digest items",
      );

      if (typeof testCase.expectCommentCount === "number") {
        recordCheck(
          data.digest?.commentCountSent === testCase.expectCommentCount,
          "other",
          caseFails,
          `commentCountSent=${data.digest?.commentCountSent} want ${testCase.expectCommentCount}`,
        );
      }

      for (const group of testCase.expectDuplicateGroups || []) {
        recordCheck(
          groupHit(group, items, "duplicate_group"),
          "duplicates",
          caseFails,
          `dup missing ${group.join(",")}`,
        );
      }

      for (const pair of testCase.expectConflicts || []) {
        recordCheck(
          conflictHit(pair, items),
          "conflictsCaught",
          caseFails,
          `conflict missing ${pair.join(" vs ")}`,
        );
      }

      if (testCase.expectNoConflicts) {
        const conflictItems = items.filter((item) => item.kind === "conflict");
        recordCheck(
          conflictItems.length === 0,
          "conflictPrecision",
          caseFails,
          `expected no conflicts, got ${conflictItems.length}`,
        );
      }

      if (Array.isArray(testCase.expectNoConflictsAmong)) {
        const banned = new Set(testCase.expectNoConflictsAmong);
        const bad = items.some(
          (item) =>
            item.kind === "conflict" &&
            (item.commentIds || []).some((id) => banned.has(id)) &&
            (item.commentIds || []).every((id) => banned.has(id)),
        );
        recordCheck(
          !bad,
          "conflictPrecision",
          caseFails,
          `unexpected conflict among ${testCase.expectNoConflictsAmong.join(",")}`,
        );
      }

      const goldKeys = goldConflictKeys(testCase);
      if (goldKeys.size > 0) {
        const conflictItems = items.filter((item) => item.kind === "conflict");
        for (const item of conflictItems) {
          recordCheck(
            conflictItemIsReal(item, goldKeys),
            "conflictPrecision",
            caseFails,
            `flagged conflict not in gold set: ${(item.commentIds || []).join(",")}`,
          );
        }
      }

      for (const id of testCase.expectHiddenIds || []) {
        recordCheck(
          !visibleSet.has(id),
          "other",
          caseFails,
          `should hide ${id}`,
        );
      }

      for (const id of testCase.expectVisibleIds || []) {
        recordCheck(
          visibleSet.has(id),
          "other",
          caseFails,
          `should show ${id}`,
        );
      }
    }

    if (caseFails.length === 0) console.log("PASS");
    else console.log(`FAIL — ${caseFails.join("; ")}`);
  } catch (error) {
    failed += 1;
    checks += 1;
    mark(metrics.other, false);
    console.log(
      `FAIL ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function rate(bucketRef) {
  const total = bucketRef.passed + bucketRef.failed;
  if (total === 0) return "n/a";
  return `${bucketRef.passed}/${total} (${Math.round((bucketRef.passed / total) * 100)}%)`;
}

const total = passed + failed;
const overall = total === 0 ? 0 : Math.round((passed / total) * 100);
const avgCost =
  costs.length === 0
    ? null
    : costs.reduce((sum, value) => sum + value, 0) / costs.length;

console.log("");
console.log(
  `Digest eval checks: ${passed} passed, ${failed} failed, ${checks} labeled checks`,
);
console.log(`Pass rate: ${overall}%`);
console.log(`Conflicts caught:           ${rate(metrics.conflictsCaught)}`);
console.log(`Flagged conflicts that are real: ${rate(metrics.conflictPrecision)}`);
console.log(`Duplicate grouping:         ${rate(metrics.duplicates)}`);
console.log(`Citation validity:          ${rate(metrics.citations)}`);
if (avgCost == null) {
  console.log("Average cost per digest:    n/a (no priced calls)");
} else {
  console.log(
    `Average cost per digest:    $${avgCost.toFixed(6)} (n=${costs.length})`,
  );
}

process.exit(failed === 0 ? 0 : 1);
