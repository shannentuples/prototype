#!/usr/bin/env node
/**
 * Score the AI feedback digest against labeled duplicate/conflict cases.
 *
 * Usage:
 *   npm run evals:digest
 *   API_BASE_URL=http://localhost:4000 npm run evals:digest
 *
 * Requires ANTHROPIC_API_KEY on the backend (real Claude call).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = (process.env.API_BASE_URL || "http://localhost:4000").replace(
  /\/$/,
  "",
);
const ACCESS = (process.env.PAGEWELL_ACCESS_CODE || "").trim();

async function mintSession(userId) {
  const response = await fetch(`${API_BASE}/api/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accessCode: ACCESS || undefined, userId }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `session failed (${response.status})`);
  }
  return data.token;
}

const cases = JSON.parse(
  await readFile(path.join(__dirname, "digest-cases.json"), "utf8"),
);

function overlap(a, b) {
  const setB = new Set(b);
  return a.filter((id) => setB.has(id));
}

function groupHit(expectedIds, items, kind) {
  // Pass if any item of this kind shares at least 2 ids with the expected set
  // (or 1 if expected set size is 1).
  const need = Math.min(2, expectedIds.length);
  return items.some((item) => {
    if (item.kind !== kind) return false;
    return overlap(expectedIds, item.commentIds || []).length >= need;
  });
}

function conflictHit(pair, items) {
  // Pass if a conflict item includes at least one id from each side of the pair.
  const [a, b] = pair;
  return items.some((item) => {
    if (item.kind !== "conflict") return false;
    const ids = new Set(item.commentIds || []);
    return ids.has(a) && ids.has(b);
  });
}

async function healthHasKey() {
  try {
    const response = await fetch(`${API_BASE}/health`);
    if (!response.ok) return false;
    const data = await response.json();
    return Boolean(data.hasAnthropicKey);
  } catch {
    return false;
  }
}

const keyPresent = await healthHasKey();
if (!keyPresent) {
  console.log("SKIP all — backend missing ANTHROPIC_API_KEY or not reachable");
  process.exit(0);
}

let checks = 0;
let passed = 0;
let failed = 0;

for (const testCase of cases) {
  process.stdout.write(`CASE ${testCase.id}… `);
  try {
    const token = await mintSession(testCase.userId);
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
    if (!response.ok) {
      failed += 1;
      console.log(`FAIL (${response.status}) ${data.error || ""}`);
      continue;
    }

    const items = data.digest?.items || [];
    const visible = new Set(data.visibleCommentIds || []);
    const caseFails = [];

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
