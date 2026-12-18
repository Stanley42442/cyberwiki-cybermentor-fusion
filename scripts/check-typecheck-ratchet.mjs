// Exact diagnostic ratchet for the AI V2 files with known baseline errors.
// Line numbers may move; each diagnostic is matched by file, TS code and message.
import { readFileSync } from "node:fs";

const diagnosticsFile = process.argv[2] ?? "typecheck-diagnostics.txt";
const baseline = JSON.parse(readFileSync("scripts/typecheck-baseline.json", "utf8"));
const output = readFileSync(diagnosticsFile, "utf8");
const actual = Object.fromEntries(Object.keys(baseline).map((path) => [path, {}]));
const diagnostic = /^(.+?)\(\d+,\d+\): error (TS\d+): (.*)$/gm;

for (const match of output.matchAll(diagnostic)) {
  const path = match[1].replaceAll("\\", "/");
  const target = Object.keys(baseline).find((candidate) => path.endsWith(candidate));
  if (!target) continue;
  const key = `${match[2]}: ${match[3]}`;
  actual[target][key] = (actual[target][key] ?? 0) + 1;
}

let failed = false;
console.log("AI V2 exact type-check baseline:");
for (const [path, allowed] of Object.entries(baseline)) {
  const observed = actual[path];
  console.log(`  ${path}`);
  for (const [key, count] of Object.entries(observed)) {
    const limit = allowed[key] ?? 0;
    console.log(`    ${count}/${limit} ${key}`);
    if (count > limit) failed = true;
  }
  for (const [key, limit] of Object.entries(allowed)) {
    if (observed[key] === undefined) console.log(`    0/${limit} ${key}`);
  }
}
if (failed) {
  console.error("New AI V2 type errors detected. Full diagnostics are retained as a CI artifact.");
  process.exitCode = 1;
}
