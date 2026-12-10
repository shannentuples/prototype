#!/usr/bin/env node
/**
 * Unit test: digest citation sanitizer drops items that cite unknown IDs.
 *
 * Usage: npm run test:citations
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const digestUrl = pathToFileURL(
  path.join(__dirname, "../backend/src/services/digest.ts"),
).href;

const { sanitizeDigestItems } = await import(digestUrl);

const allowed = new Set(["c_a", "c_b"]);
const { items, droppedCount } = sanitizeDigestItems(
  [
    { kind: "conflict", summary: "real", commentIds: ["c_a", "c_b"] },
    {
      kind: "duplicate_group",
      summary: "bad mixed",
      commentIds: ["c_a", "c_fake"],
    },
    { kind: "unresolved", summary: "all bad", commentIds: ["c_x"] },
    { kind: "unresolved", summary: "empty ok", commentIds: [] },
  ],
  allowed,
);

let failed = false;
if (droppedCount !== 2) {
  console.error(`FAIL droppedCount=${droppedCount} expected=2`);
  failed = true;
}
if (items.length !== 2) {
  console.error(`FAIL kept=${items.length} expected=2`, items);
  failed = true;
}
if (
  !failed &&
  (items[0].summary !== "real" || items[1].summary !== "empty ok")
) {
  console.error("FAIL unexpected kept items", items);
  failed = true;
}

if (failed) process.exit(1);
console.log("PASS citation-sanitizer — dropped 2 invalid-citation items");
