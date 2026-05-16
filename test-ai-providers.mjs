#!/usr/bin/env node
// ── AI Provider & Model Test Script ──────────────────────────────────────────
// Reads API keys from your existing project .env files automatically.
// No need to copy or change any keys.
//
// USAGE — run from inside the project folder:
//   cd ~/Documents/Projects/cyberwiki-cybermentor-fusion
//   node test-ai-providers.mjs
//
// Key lookup order (first file found wins for each key):
//   1. supabase/functions/.env
//   2. .env
//   3. .env.local
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

// ── Load env files ────────────────────────────────────────────────────────────
function parseEnvFile(filePath) {
  if (!existsSync(filePath)) return {};
  const vars = {};
  for (const line of readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    vars[key] = val;
  }
  return vars;
}

const projectRoot = process.cwd();
const merged = {};
// Later entries overwrite earlier — so supabase/functions/.env wins
for (const f of [
  resolve(projectRoot, '.env.local'),
  resolve(projectRoot, '.env'),
  resolve(projectRoot, 'supabase/functions/.env'),
]) {
  Object.assign(merged, parseEnvFile(f));
}

const GEMINI_API_KEY     = merged.GEMINI_API_KEY     || process.env.GEMINI_API_KEY;
const GROQ_API_KEY       = merged.GROQ_API_KEY       || process.env.GROQ_API_KEY;
const OPENROUTER_API_KEY = merged.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY;

// ── Check keys exist ──────────────────────────────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════');
console.log('  CyberMentor — AI Provider & Model Test');
console.log('═══════════════════════════════════════════════════════\n');

console.log('── Key detection ───────────────────────────────────────');
const keyStatus = (name, val) =>
  `  ${name.padEnd(22)} ${val ? `✅ found (${val.slice(0, 8)}…)` : '❌ NOT FOUND'}`;
console.log(keyStatus('GEMINI_API_KEY',     GEMINI_API_KEY));
console.log(keyStatus('GROQ_API_KEY',       GROQ_API_KEY));
console.log(keyStatus('OPENROUTER_API_KEY', OPENROUTER_API_KEY));

if (!GEMINI_API_KEY && !GROQ_API_KEY && !OPENROUTER_API_KEY) {
  console.log('\n❌ No keys found. Make sure you run this from the project root:');
  console.log('   cd ~/Documents/Projects/cyberwiki-cybermentor-fusion');
  console.log('   node test-ai-providers.mjs\n');
  process.exit(1);
}
console.log('');

// ── Test helpers ──────────────────────────────────────────────────────────────
const TEST_PROMPT = 'In one sentence, what is symmetric encryption? Be concise.';
const SYSTEM      = 'You are a cybersecurity tutor. Answer clearly and briefly.';
const snippet     = (t) => t?.trim().slice(0, 120).replace(/\n/g, ' ') + (t?.length > 120 ? '…' : '');

async function run(label, fn) {
  process.stdout.write(`  ${label.padEnd(46, '.')} `);
  const start = Date.now();
  try {
    const text = await fn();
    const ms = Date.now() - start;
    console.log(`✅  ${ms}ms`);
    console.log(`     "${snippet(text)}"\n`);
    return { label, ok: true, ms };
  } catch (e) {
    const ms = Date.now() - start;
    console.log(`❌  ${ms}ms`);
    console.log(`     ${e.message}\n`);
    return { label, ok: false, ms, error: e.message };
  }
}

// ── Provider callers ──────────────────────────────────────────────────────────
async function callGoogle(modelId) {
  if (!GEMINI_API_KEY) throw new Error('GEMINI_API_KEY not found in any .env file');
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: TEST_PROMPT }] }],
        generationConfig: { maxOutputTokens: 256, temperature: 0.7 },
      }),
    }
  );
  const json = await r.json();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${json.error?.message ?? JSON.stringify(json)}`);
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Empty response — quota exhausted or model name invalid');
  return text;
}

async function callGroq(modelId) {
  if (!GROQ_API_KEY) throw new Error('GROQ_API_KEY not found in any .env file');
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${GROQ_API_KEY}` },
    body: JSON.stringify({
      model: modelId,
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: TEST_PROMPT }],
      max_tokens: 256,
      temperature: 0.7,
    }),
  });
  const json = await r.json();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${json.error?.message ?? JSON.stringify(json)}`);
  const text = json?.choices?.[0]?.message?.content;
  if (!text) throw new Error('Empty response');
  return text;
}

async function callOpenRouter(modelId) {
  if (!OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY not found in any .env file');
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
      'HTTP-Referer': 'https://uniportcyber.vercel.app',
      'X-Title': 'CyberMentor',
    },
    body: JSON.stringify({
      model: modelId,
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: TEST_PROMPT }],
      max_tokens: 256,
    }),
  });
  const json = await r.json();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${json.error?.message ?? JSON.stringify(json)}`);
  const text = json?.choices?.[0]?.message?.content;
  if (!text) throw new Error('Empty response or model unavailable');
  return text;
}

// ── Run all tests ─────────────────────────────────────────────────────────────
const results = [];

console.log('── GOOGLE (Gemini API) ─────────────────────────────────');
results.push(
  await run('gemma-4-31b-it        [PRIMARY — 1500/day]', () => callGoogle('gemma-4-31b-it')),
  await run('gemma-4-27b-it        [1500/day]',            () => callGoogle('gemma-4-27b-it')),
  await run('gemini-3.1-flash-lite [NEW — 500/day]',       () => callGoogle('gemini-3.1-flash-lite')),
  await run('gemini-2.0-flash      [1500/day]',            () => callGoogle('gemini-2.0-flash')),
  await run('gemini-flash-latest   [OLD — 20/day]',        () => callGoogle('gemini-flash-latest')),
);

console.log('── GROQ ────────────────────────────────────────────────');
results.push(
  await run('llama-3.3-70b-versatile [current fallback]', () => callGroq('llama-3.3-70b-versatile')),
  await run('llama-3.1-8b-instant    [fast]',             () => callGroq('llama-3.1-8b-instant')),
  await run('gemma2-9b-it            [gemma on Groq]',    () => callGroq('gemma2-9b-it')),
);

console.log('── OPENROUTER ──────────────────────────────────────────');
results.push(
  await run('meta-llama/llama-3.1-8b-instruct:free [current]', () => callOpenRouter('meta-llama/llama-3.1-8b-instruct:free')),
  await run('google/gemma-3-27b-it:free',                       () => callOpenRouter('google/gemma-3-27b-it:free')),
  await run('mistralai/mistral-7b-instruct:free',               () => callOpenRouter('mistralai/mistral-7b-instruct:free')),
);

// ── Summary ───────────────────────────────────────────────────────────────────
const passed = results.filter(r => r.ok);
const failed = results.filter(r => !r.ok);

console.log('═══════════════════════════════════════════════════════');
console.log(`  RESULTS: ${passed.length}/${results.length} passed`);
console.log('═══════════════════════════════════════════════════════');

if (passed.length) {
  console.log('\n✅ Working (fastest first):');
  passed.sort((a, b) => a.ms - b.ms).forEach(r =>
    console.log(`   ${String(r.ms).padStart(7)}ms  ${r.label}`)
  );
}
if (failed.length) {
  console.log('\n❌ Failed:');
  failed.forEach(r => console.log(`   ${r.label}\n              → ${r.error}`));
}
console.log('\nPaste the results back so we can set the final fallback order.\n');
