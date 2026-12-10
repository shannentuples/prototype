#!/usr/bin/env node
/**
 * Smoke checks for the Pagewell API (health, session, page ACL).
 *
 * Usage:
 *   node evals/run.mjs
 *   API_BASE_URL=http://localhost:4000 node evals/run.mjs
 *
 * Exit code 0 = all cases passed.
 * AI digest quality lives in evals/run-digest.mjs (`npm run evals`).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = (process.env.API_BASE_URL || "http://localhost:4000").replace(
  /\/$/,
  "",
);

const cases = JSON.parse(
  await readFile(path.join(__dirname, "cases.json"), "utf8"),
);

let passed = 0;
let failed = 0;

function printResult(id, status, detail = "") {
  const suffix = detail ? ` — ${detail}` : "";
  console.log(`${status.padEnd(7)} ${id}${suffix}`);
}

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

for (const testCase of cases) {
  try {
    if (testCase.type === "health") {
      const response = await fetch(`${API_BASE}/health`);
      const data = await response.json();
      if (response.ok && data.ok === true) {
        passed += 1;
        printResult(testCase.id, "PASS");
      } else {
        failed += 1;
        printResult(
          testCase.id,
          "FAIL",
          `status=${response.status} body=${JSON.stringify(data)}`,
        );
      }
      continue;
    }

    if (testCase.type === "session") {
      const response = await fetch(`${API_BASE}/api/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: testCase.userId }),
      });
      const data = await response.json();
      const ok =
        response.status === testCase.expectStatus &&
        typeof data.token === "string" &&
        data.token.length > 0;
      if (ok) {
        passed += 1;
        printResult(testCase.id, "PASS");
      } else {
        failed += 1;
        printResult(
          testCase.id,
          "FAIL",
          `status=${response.status} body=${JSON.stringify(data).slice(0, 240)}`,
        );
      }
      continue;
    }

    if (testCase.type === "workspace") {
      const token = await mintSession(testCase.userId);
      const response = await fetch(`${API_BASE}/api/workspace`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      const pageIds = (data.pages || []).map((p) => p.id);
      const hidden = Number(data.hiddenPageCount) || 0;
      const hasExpected = (testCase.expectPageIds || []).every((id) =>
        pageIds.includes(id),
      );
      const missingOk = (testCase.expectMissingPageIds || []).every(
        (id) => !pageIds.includes(id),
      );
      const hiddenOk =
        testCase.expectHiddenMin == null ||
        hidden >= testCase.expectHiddenMin;
      if (
        response.status === testCase.expectStatus &&
        hasExpected &&
        missingOk &&
        hiddenOk
      ) {
        passed += 1;
        printResult(testCase.id, "PASS");
      } else {
        failed += 1;
        printResult(
          testCase.id,
          "FAIL",
          `status=${response.status} pages=${pageIds.join(",")} hidden=${hidden}`,
        );
      }
      continue;
    }

    if (testCase.type === "page") {
      const token = await mintSession(testCase.userId);
      const response = await fetch(
        `${API_BASE}/api/pages/${testCase.pageId}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      const data = await response.json();
      if (response.status === testCase.expectStatus) {
        passed += 1;
        printResult(testCase.id, "PASS");
      } else {
        failed += 1;
        printResult(
          testCase.id,
          "FAIL",
          `status=${response.status} body=${JSON.stringify(data).slice(0, 240)}`,
        );
      }
      continue;
    }

    if (testCase.type === "digest-forbidden") {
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
      if (response.status === testCase.expectStatus) {
        passed += 1;
        printResult(testCase.id, "PASS");
      } else {
        failed += 1;
        printResult(
          testCase.id,
          "FAIL",
          `status=${response.status} body=${JSON.stringify(data).slice(0, 240)}`,
        );
      }
      continue;
    }

    failed += 1;
    printResult(testCase.id, "FAIL", `Unknown type: ${testCase.type}`);
  } catch (error) {
    failed += 1;
    const message = error instanceof Error ? error.message : String(error);
    printResult(testCase.id, "FAIL", message);
  }
}

console.log("");
console.log(`Summary: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
