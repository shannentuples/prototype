#!/usr/bin/env node
/**
 * Simple eval runner for the interview starter.
 *
 * Usage:
 *   node evals/run.mjs
 *   API_BASE_URL=http://localhost:4000 node evals/run.mjs
 *
 * Exit code 0 = all applicable cases passed.
 * Cases marked requiresAnthropicKey are skipped (with a note) when the key is missing.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = (process.env.API_BASE_URL || "http://localhost:4000").replace(/\/$/, "");
const API_TOKEN = (process.env.INTERVIEW_API_TOKEN || "").trim();

function apiHeaders(json = false) {
  const headers = {};
  if (json) headers["Content-Type"] = "application/json";
  if (API_TOKEN) headers.Authorization = `Bearer ${API_TOKEN}`;
  return headers;
}

const cases = JSON.parse(
  await readFile(path.join(__dirname, "cases.json"), "utf8"),
);

let passed = 0;
let failed = 0;
let skipped = 0;

function printResult(id, status, detail = "") {
  const suffix = detail ? ` — ${detail}` : "";
  console.log(`${status.padEnd(7)} ${id}${suffix}`);
}

async function hasAnthropicKey() {
  try {
    const response = await fetch(`${API_BASE}/health`);
    if (!response.ok) return false;
    const data = await response.json();
    return Boolean(data.hasAnthropicKey);
  } catch {
    return false;
  }
}

const keyPresent = await hasAnthropicKey();

for (const testCase of cases) {
  try {
    if (testCase.requiresAnthropicKey && !keyPresent) {
      skipped += 1;
      printResult(testCase.id, "SKIP", "ANTHROPIC_API_KEY not configured on backend");
      continue;
    }

    if (testCase.type === "health") {
      const response = await fetch(`${API_BASE}/health`);
      const data = await response.json();
      if (response.ok && data.ok === true) {
        passed += 1;
        printResult(testCase.id, "PASS");
      } else {
        failed += 1;
        printResult(testCase.id, "FAIL", `status=${response.status} body=${JSON.stringify(data)}`);
      }
      continue;
    }

    if (testCase.type === "ask") {
      const response = await fetch(`${API_BASE}/api/ask`, {
        method: "POST",
        headers: apiHeaders(true),
        body: JSON.stringify({ prompt: testCase.prompt }),
      });
      const data = await response.json();
      const statusOk = response.status === testCase.expectStatus;
      const includesOk = (testCase.expectIncludes || []).every((needle) =>
        JSON.stringify(data).includes(needle),
      );

      if (statusOk && includesOk) {
        passed += 1;
        printResult(testCase.id, "PASS");
      } else {
        failed += 1;
        printResult(
          testCase.id,
          "FAIL",
          `status=${response.status} expected=${testCase.expectStatus} body=${JSON.stringify(data).slice(0, 240)}`,
        );
      }
      continue;
    }

    if (testCase.type === "extract") {
      const fixturePath = path.join(__dirname, testCase.fixture);
      const bytes = await readFile(fixturePath);
      const form = new FormData();
      form.append("file", new Blob([bytes], { type: "application/pdf" }), path.basename(fixturePath));

      const response = await fetch(`${API_BASE}/api/extract-pdf`, {
        method: "POST",
        headers: apiHeaders(false),
        body: form,
      });
      const data = await response.json();
      const statusOk = response.status === testCase.expectStatus;
      const includesOk = (testCase.expectIncludes || []).every((needle) =>
        JSON.stringify(data).includes(needle),
      );

      if (statusOk && includesOk) {
        passed += 1;
        printResult(testCase.id, "PASS");
      } else {
        failed += 1;
        printResult(
          testCase.id,
          "FAIL",
          `status=${response.status} expected=${testCase.expectStatus} body=${JSON.stringify(data).slice(0, 240)}`,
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
console.log(`Summary: ${passed} passed, ${failed} failed, ${skipped} skipped`);
process.exit(failed === 0 ? 0 : 1);
