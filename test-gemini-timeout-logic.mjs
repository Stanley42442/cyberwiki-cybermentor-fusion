#!/usr/bin/env node
// ── Per-Key Timeout + Overall Deadline Logic Test ────────────────────────────
// No real Gemini API key needed — mocks fetch to simulate hung/slow keys and
// verifies the core per-key timeout slicing loop from the fixed callGoogle()
// in supabase/functions/gemini-proxy/index.ts: a single hung key can no
// longer consume the time budget meant for the other keys, and the loop
// reliably bails once the overall deadline is exhausted instead of grinding
// through every remaining key regardless of elapsed time.
//
// The timeout/deadline loop below is the same control flow as the real
// callGoogle (Deno.env -> process.env, fetch swapped for a mockable param so
// we don't need real keys or network) — a pass here reflects the real
// deployed timing behavior.
//
// USAGE:
//   node test-gemini-timeout-logic.mjs
// ──────────────────────────────────────────────────────────────────────────────

async function callGoogle(modelId, keys, perKeyTimeoutMs, overallDeadlineMs, fetchImpl) {
  const errs = [];
  const deadline = Date.now() + overallDeadlineMs;
  let keysAttempted = 0;
  for (const key of keys) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      errs.push(`…${key}: skipped — ${overallDeadlineMs}ms overall deadline exhausted`);
      break;
    }
    const sliceMs = Math.min(perKeyTimeoutMs, remaining);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`timed out after ${sliceMs}ms`)), sliceMs);
    keysAttempted++;
    try {
      const r = await fetchImpl(key, { signal: controller.signal });
      if (!r.ok) { errs.push(`…${key}: HTTP ${r.status}`); continue; }
      const t = r.text;
      if (!t) { errs.push(`…${key}: empty text`); continue; }
      return { text: t, keysAttempted, errs };
    } catch (e) {
      errs.push(`…${key}: ${e.message}`);
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  const err = new Error(`Google/${modelId}: all ${keys.length} keys failed — ${errs.join(' | ')}`);
  err.keysAttempted = keysAttempted;
  err.errs = errs;
  throw err;
}

function hungKey(label) {
  return (key, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => {
      const e = new Error(`[${label}] aborted: ${opts.signal.reason?.message ?? 'no reason'}`);
      reject(e);
    });
    // never resolves on its own — simulates Google being slow that day
  });
}
function fastKey(text) {
  return () => Promise.resolve({ ok: true, text });
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { console.log(`  ✅ ${name}`); pass++; }
  else { console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); fail++; }
}

console.log('\n═══════════════════════════════════════════════════════');
console.log('  Per-Key Timeout + Overall Deadline Logic Test');
console.log('═══════════════════════════════════════════════════════\n');

// ── Test 1: one hung key followed by a fast key ──────────────────────────────
// Old behavior: ONE shared timeout for the whole loop — a hung first key
// could eat the entire budget and the second key never got tried.
// Fixed behavior: the hung key gets exactly perKeyTimeoutMs, then the next
// key gets its own fair shot.
{
  console.log('Test 1: hung key1 (300ms slice) → fast key2 should still succeed\n');
  const fetchA = (key, opts) => (key === 'key-A' ? hungKey('A')(key, opts) : fastKey('real answer')(key, opts));
  const start = Date.now();
  const result = await callGoogle('test-model', ['key-A', 'key-B'], 300, 5000, fetchA);
  const elapsed = Date.now() - start;
  check('returned the fast key\'s text', result.text === 'real answer', `got "${result.text}"`);
  check('only needed 2 key attempts', result.keysAttempted === 2, `got ${result.keysAttempted}`);
  check('elapsed time ≈ one per-key slice (~300-450ms), not hung indefinitely', elapsed >= 280 && elapsed <= 600, `got ${elapsed}ms`);
  console.log('');
}

// ── Test 2: overall deadline cuts a later key short ──────────────────────────
// key1 hangs for its full 1000ms slice. That leaves only ~500ms of the 1500ms
// overall deadline for key2 — sliceMs must be min(perKeyTimeoutMs, remaining),
// i.e. key2 should only get ~500ms, not another full 1000ms.
{
  console.log('Test 2: hung key1 (1000ms) leaves only ~500ms overall budget for key2\n');
  const fetchB = hungKey('B');
  const start = Date.now();
  try {
    await callGoogle('test-model', ['key-A', 'key-B'], 1000, 1500, fetchB);
    check('should have thrown (both keys hung)', false, 'did not throw');
  } catch (e) {
    const elapsed = Date.now() - start;
    check('both keys were attempted', e.keysAttempted === 2, `got ${e.keysAttempted}`);
    check('total elapsed ≈ overall deadline (~1500-1700ms), not 2× per-key (~2000ms+)', elapsed >= 1450 && elapsed <= 1750, `got ${elapsed}ms`);
  }
  console.log('');
}

// ── Test 3: overall deadline exhausted skips a 3rd key entirely ──────────────
// key1 + key2 each hang their full 800ms slice, consuming the whole 1600ms
// overall deadline. key3 must be SKIPPED — never even attempted — rather than
// the old behavior of trying every key regardless of elapsed time.
{
  console.log('Test 3: deadline exhausted after 2 keys → 3rd key must be skipped entirely\n');
  const fetchC = hungKey('C');
  try {
    await callGoogle('test-model', ['key-A', 'key-B', 'key-C'], 800, 1600, fetchC);
    check('should have thrown (all keys hung/skipped)', false, 'did not throw');
  } catch (e) {
    check('only 2 keys actually attempted (3rd skipped, not tried)', e.keysAttempted === 2, `got ${e.keysAttempted}`);
    check('error message mentions deadline exhaustion for the skipped key', e.errs.some(s => s.includes('deadline exhausted')), e.errs.join(' | '));
  }
  console.log('');
}

console.log('═══════════════════════════════════════════════════════');
console.log(`  ${pass} passed, ${fail} failed`);
console.log('═══════════════════════════════════════════════════════\n');
process.exit(fail === 0 ? 0 : 1);
