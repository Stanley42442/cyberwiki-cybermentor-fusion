// A doubled backslash here silently empties continuations and callouts. It has happened twice.
Deno.test("tutor-v2 splits SSE streams on real line breaks", async () => {
  const source = await Deno.readTextFile(new URL("../tutor-v2/index.ts", import.meta.url));
  const doubled = source.match(/(split|endsWith)\('\\\\[nr]'\)/g);
  if (doubled) throw new Error(`literal backslash used as a line break: ${doubled.join(", ")}`);
});
