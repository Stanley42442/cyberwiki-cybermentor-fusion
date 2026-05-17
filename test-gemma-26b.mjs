#!/usr/bin/env node
// Quick test for gemma-4-26b-a4b-it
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

const KEY = merged.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
if (!KEY) { console.log('❌ GEMINI_API_KEY not found. Run from project root.'); process.exit(1); }

async function test(modelId) {
  process.stdout.write(`Testing ${modelId.padEnd(30)} ... `);
  const start = Date.now();
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${KEY}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'In one sentence, what is AES-256 encryption?' }] }],
          generationConfig: { maxOutputTokens: 100, temperature: 0.1 }
        }) }
    );
    const json = await r.json();
    const ms = Date.now() - start;
    if (!r.ok) { console.log(`❌ ${ms}ms — HTTP ${r.status}: ${json.error?.message?.slice(0, 80)}`); return; }
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) { console.log(`❌ ${ms}ms — empty response`); return; }
    console.log(`✅ ${ms}ms`);
    console.log(`   "${text.trim().slice(0, 100)}"\n`);
  } catch(e) { console.log(`❌ ${Date.now()-start}ms — ${e.message}`); }
}

console.log('\n═══════════════════════════════════════════════════════');
console.log('  Testing gemma-4-26b variants');
console.log(`  Key: ${KEY.slice(0, 12)}…`);
console.log('═══════════════════════════════════════════════════════\n');

// Try all likely name variants for this model
await test('gemma-4-26b-a4b-it');
await test('gemma-4-26b-it');
await test('gemma-4-27b-it');  // already tested (404), included for reference
await test('gemma-4-31b-it');  // known working, for comparison
