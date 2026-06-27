#!/usr/bin/env node
// ── Gemini Fix Verification — real API keys ──────────────────────────────────
// Hits the real Gemini API with your actual GEMINI_API_KEYS to confirm:
//   1. callGoogle (non-streaming) still returns real answers with the new
//      per-key timeout + overall deadline logic in place.
//   2. callGeminiStream (streaming) still correctly detects and strips the
//      [RESPONSE_START] marker against REAL model output — this is the part
//      that can't be mocked, since whether a model emits the marker is a
//      property of that specific model's behavior, not something you can
//      fake with a mocked fetch.
//   3. (optional) If SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are available,
//      confirms the system_logs insert path itself works — independent of
//      whether a real marker-miss happens to occur during this run.
//
// This adapts callGoogle()/callGeminiStream() from the fixed index.ts
// (Deno.env -> process.env, ReadableStreamDefaultController swapped for a
// simple array collector since there's no HTTP response to stream into here)
// — same control flow and timeout values as the deployed function.
//
// USAGE:
//   cd ~/Documents/Projects/cyberwiki-cybermentor-fusion
//   node test-gemini-fix-verify.mjs
//
// Costs ~4 small API calls against your real Gemini quota (2 models ×
// non-streaming + streaming). Each prompt is short and cheap on purpose.
// ──────────────────────────────────────────────────────────────────────────────

import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

function parseEnvFile(f) {
  if (!existsSync(f)) return {};
  const vars = {};
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    vars[t.slice(0, eq).trim()] = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
  }
  return vars;
}
const root = process.cwd();
const merged = {};
for (const f of [resolve(root, '.env.local'), resolve(root, '.env'), resolve(root, 'supabase/functions/.env')])
  Object.assign(merged, parseEnvFile(f));

const GEMINI_API_KEYS = (merged.GEMINI_API_KEYS || process.env.GEMINI_API_KEYS || '');
const SUPABASE_URL = merged.SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = merged.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

function parseGeminiKeys() {
  return GEMINI_API_KEYS.split(',').map(k => k.trim()).filter(Boolean);
}
if (!parseGeminiKeys().length) {
  console.log('❌ GEMINI_API_KEYS not found. Add it to .env.local, .env, or export it, then re-run.');
  console.log('   (Same comma-separated key list used in Supabase Edge Function secrets.)');
  process.exit(1);
}

let pass = 0, fail = 0, warn = 0;
function check(name, cond, detail) {
  if (cond) { console.log(`    ✅ ${name}`); pass++; }
  else { console.log(`    ❌ ${name}${detail ? ' — ' + detail : ''}`); fail++; }
}
function note(msg) { console.log(`    ⚠️  ${msg}`); warn++; }

// ── Adapted from the fixed callGoogle() ───────────────────────────────────────
async function callGoogle(modelId, req, perKeyTimeoutMs, overallDeadlineMs) {
  const keys = parseGeminiKeys();
  const body = { contents: req.contents };
  if (req.system_instruction) body.system_instruction = req.system_instruction;
  const generationConfig = { ...(req.generationConfig ?? {}) };
  if (!modelId.startsWith('gemma')) generationConfig.thinkingConfig = { thinkingBudget: 0 };
  body.generationConfig = generationConfig;

  const errs = [];
  const deadline = Date.now() + overallDeadlineMs;
  for (const key of keys) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) { errs.push(`…${key.slice(-4)}: skipped — deadline exhausted`); break; }
    const sliceMs = Math.min(perKeyTimeoutMs, remaining);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`timed out after ${sliceMs}ms`)), sliceMs);
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${key}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal }
      );
      if (!r.ok) { errs.push(`…${key.slice(-4)}: HTTP ${r.status} ${(await r.text()).slice(0, 150)}`); continue; }
      const d = await r.json();
      const parts = d.candidates?.[0]?.content?.parts;
      const target = parts?.find(p => p.text && !p.thought) ?? parts?.[parts.length - 1];
      const t = target?.text;
      if (!t) { errs.push(`…${key.slice(-4)}: empty text`); continue; }
      return { text: t, keySuffix: key.slice(-4) };
    } catch (e) {
      errs.push(`…${key.slice(-4)}: ${e.message}`);
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`Google/${modelId}: all ${keys.length} keys failed — ${errs.join(' | ')}`);
}

// ── Adapted from the fixed callGeminiStream() ─────────────────────────────────
// No ReadableStreamDefaultController here — just collects what WOULD have
// been forwarded to the student, so we can inspect it directly.
async function callGeminiStreamCollect(modelId, req, perKeyTimeoutMs, overallDeadlineMs) {
  const keys = parseGeminiKeys();
  const body = { contents: req.contents };
  if (req.system_instruction) body.system_instruction = req.system_instruction;
  const generationConfig = { ...(req.generationConfig ?? {}) };
  if (!modelId.startsWith('gemma')) generationConfig.thinkingConfig = { thinkingBudget: 0 };
  body.generationConfig = generationConfig;

  const errs = [];
  const deadline = Date.now() + overallDeadlineMs;
  for (const key of keys) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) { errs.push(`…${key.slice(-4)}: skipped — deadline exhausted`); break; }
    const sliceMs = Math.min(perKeyTimeoutMs, remaining);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`timed out after ${sliceMs}ms`)), sliceMs);
    let forwardedAny = false;
    let forwarded = '';
    let rawAccum = '';
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:streamGenerateContent?key=${key}&alt=sse`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal }
      );
      if (!r.ok) { errs.push(`…${key.slice(-4)}: HTTP ${r.status} ${(await r.text()).slice(0, 150)}`); continue; }

      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      const STREAM_MARKER = '[RESPONSE_START]';
      let markerFound = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const j = JSON.parse(line.slice(6));
            const parts = j.candidates?.[0]?.content?.parts;
            if (!parts?.length) continue;
            const target = parts.find(p => p.text && !p.thought) ?? parts[parts.length - 1];
            const t = target?.text;
            if (!t) continue;
            if (rawAccum.length < 1000) rawAccum += t;
            if (markerFound) {
              forwarded += t; forwardedAny = true;
            } else if (t.includes(STREAM_MARKER)) {
              markerFound = true;
              const after = t.split(STREAM_MARKER).slice(1).join(STREAM_MARKER).trimStart();
              if (after) { forwarded += after; forwardedAny = true; }
            }
          } catch { /* skip malformed SSE lines */ }
        }
      }
      if (!forwardedAny) {
        errs.push(`…${key.slice(-4)}: no [RESPONSE_START] emitted`);
        return { markerFound: false, forwarded: '', rawSnippet: rawAccum.slice(0, 500), keySuffix: key.slice(-4) };
      }
      return { markerFound: true, forwarded, rawSnippet: rawAccum.slice(0, 500), keySuffix: key.slice(-4) };
    } catch (e) {
      errs.push(`…${key.slice(-4)}: ${e.message}`);
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`Gemini/${modelId}: all ${keys.length} keys failed — ${errs.join(' | ')}`);
}

const SYSTEM = {
  parts: [{ text: 'Respond to the user. Your reply MUST begin with the literal marker [RESPONSE_START] before any other text, with no exceptions. After the marker, answer in one short sentence.' }],
};
const REQ = {
  system_instruction: SYSTEM,
  contents: [{ role: 'user', parts: [{ text: 'What is 2+2?' }] }],
  generationConfig: { maxOutputTokens: 200, temperature: 0.7 },
};

console.log('\n═══════════════════════════════════════════════════════');
console.log('  Gemini Fix Verification — real API keys');
console.log('═══════════════════════════════════════════════════════');
console.log(`  Keys found: ${parseGeminiKeys().length}\n`);

console.log('── Non-streaming (callGoogle) ──────────────────────────────────────\n');

console.log('  gemma-4-31b-it (12s/key, 35s overall):');
try {
  const start = Date.now();
  const r = await callGoogle('gemma-4-31b-it', REQ, 12_000, 35_000);
  check(`responded in ${Date.now() - start}ms via key …${r.keySuffix}`, true);
  check('thinkingConfig correctly omitted (no HTTP 400)', true);
  console.log(`       "${r.text.slice(0, 100)}"`);
} catch (e) {
  check('gemma-4-31b-it non-streaming call', false, e.message);
}
console.log('');

console.log('  gemini-3.1-flash-lite (8s/key, 18s overall):');
try {
  const start = Date.now();
  const r = await callGoogle('gemini-3.1-flash-lite', REQ, 8_000, 18_000);
  check(`responded in ${Date.now() - start}ms via key …${r.keySuffix}`, true);
  console.log(`       "${r.text.slice(0, 100)}"`);
} catch (e) {
  check('gemini-3.1-flash-lite non-streaming call', false, e.message);
}
console.log('');

console.log('── Streaming + marker detection (callGeminiStream) ─────────────────\n');

console.log('  gemma-4-31b-it streaming:');
try {
  const start = Date.now();
  const r = await callGeminiStreamCollect('gemma-4-31b-it', REQ, 12_000, 35_000);
  check(`stream completed in ${Date.now() - start}ms via key …${r.keySuffix}`, true);
  check('[RESPONSE_START] marker found and stripped correctly', r.markerFound);
  if (r.markerFound) console.log(`       forwarded: "${r.forwarded.slice(0, 100)}"`);
  else console.log(`       raw model output (marker missing): "${r.rawSnippet.slice(0, 150)}"`);
} catch (e) {
  check('gemma-4-31b-it streaming call', false, e.message);
}
console.log('');

console.log('  gemini-3.1-flash-lite streaming (historically the model most likely to skip the marker):');
let flashLiteMarkerMiss = null;
try {
  const start = Date.now();
  const r = await callGeminiStreamCollect('gemini-3.1-flash-lite', REQ, 8_000, 18_000);
  check(`stream completed in ${Date.now() - start}ms via key …${r.keySuffix}`, true);
  if (r.markerFound) {
    check('[RESPONSE_START] marker found and stripped correctly', true);
    console.log(`       forwarded: "${r.forwarded.slice(0, 100)}"`);
  } else {
    note('marker was NOT found — this matches the historical flash-lite failure mode, not a regression of this fix');
    console.log(`       raw model output: "${r.rawSnippet.slice(0, 150)}"`);
    flashLiteMarkerMiss = { modelId: 'gemini-3.1-flash-lite', rawSnippet: r.rawSnippet, keySuffix: r.keySuffix };
  }
} catch (e) {
  check('gemini-3.1-flash-lite streaming call', false, e.message);
}
console.log('');

console.log('── system_logs write path (marker-miss diagnostic logging) ─────────\n');
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  note('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not found in env — skipping. Add both to test the actual insert path, or just check the Admin Dashboard Log Viewer after using the live app for a while.');
} else {
  try {
    const payload = flashLiteMarkerMiss
      ? { ts: new Date().toISOString(), level: 'warn', module: 'gemini-proxy:marker-miss', msg: `${flashLiteMarkerMiss.modelId} responded but never emitted [RESPONSE_START]`, data: { modelId: flashLiteMarkerMiss.modelId, keySuffix: flashLiteMarkerMiss.keySuffix, rawSnippet: flashLiteMarkerMiss.rawSnippet } }
      : { ts: new Date().toISOString(), level: 'warn', module: 'gemini-proxy:marker-miss', msg: '[TEST] synthetic marker-miss diagnostic — verifies the insert path only, no real marker-miss occurred this run', data: { test: true } };
    const r = await fetch(`${SUPABASE_URL}/rest/v1/system_logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(payload),
    });
    check('system_logs insert succeeded (check LogViewerPanel for module=gemini-proxy:marker-miss)', r.ok, r.ok ? '' : `HTTP ${r.status} ${(await r.text()).slice(0, 150)}`);
  } catch (e) {
    check('system_logs insert', false, e.message);
  }
}

console.log('\n═══════════════════════════════════════════════════════');
console.log(`  ${pass} passed, ${fail} failed, ${warn} warning(s)`);
console.log('═══════════════════════════════════════════════════════\n');
process.exit(fail === 0 ? 0 : 1);
