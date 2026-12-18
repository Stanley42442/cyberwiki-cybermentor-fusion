// Count-based ratchet for the three AI V2 files with known baseline diagnostics.
// The complete tsc output is retained as a CI artifact for exact follow-up comparison.
import { readFileSync } from "node:fs";

const file = process.argv[2] ?? "typecheck-diagnostics.txt";
const output = readFileSync(file, "utf8");
const targets = {
  "src/lib/lessonFlow.ts": 0,
  "src/lib/sse.ts": 0,
  "src/pages/CourseTutorPage.tsx": 6,
};
const counts = Object.fromEntries(Object.keys(targets).map((path) => [path, 0]));
const diagnostic = /^(.+?)\(\d+,\d+\): error TS\d+:/gm;
for (const match of output.matchAll(diagnostic)) {
  const path = match[1].replaceAll("\\", "/");
  for (const target of Object.keys(targets)) {
    if (path.endsWith(target)) counts[target]++;
  }
}
console.log("AI V2 type-check baseline comparison:");
for (const [path, count] of Object.entries(counts)) {
  console.log(`  ${path}: ${count}/${targets[path]} known errors`);
}
const regressions = Object.entries(counts).filter(([path, count]) => count > targets[path]);
if (regressions.length) {
  console.error("New type errors detected in protected AI V2 files.");
  process.exitCode = 1;
}
