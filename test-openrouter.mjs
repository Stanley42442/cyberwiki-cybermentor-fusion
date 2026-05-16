#!/usr/bin/env node
// ── OpenRouter Free Model Finder ─────────────────────────────────────────────
// Run from project root:
//   cd ~/Documents/Projects/cyberwiki-cybermentor-fusion
//   node test-openrouter.mjs
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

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

const root = process.cwd();
const merged = {};
for (const f of [resolve(root, '.env.local'), resolve(root, '.env'), resolve(root, 'supabase/functions/.env')]) {
  Object.assign(merged, parseEnvFile(f));
}
const KEY = merged.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY;

if (!KEY) {
  console.log('❌ OPENROUTER_API_KEY not found. Run from project root.');
  process.exit(1);
}

const TEST_PROMPT = 'In one sentence, what is symmetric encryption? Be concise.';
const SYSTEM = 'You are a cybersecurity tutor. Answer clearly and briefly.';
const snippet = (t) => t?.trim().slice(0, 100).replace(/\n/g, ' ') + (t?.length > 100 ? '…' : '');

async function test(modelId) {
  process.stdout.write(`  ${modelId.padEnd(50, '.')} `);
  const start = Date.now();
  try {
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${KEY}`,
        'HTTP-Referer': 'https://uniportcyber.vercel.app',
        'X-Title': 'CyberMentor',
      },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: TEST_PROMPT }],
        max_tokens: 150,
      }),
    });
    const json = await r.json();
    const ms = Date.now() - start;
    if (!r.ok) {
      console.log(`❌  ${ms}ms — ${json.error?.message?.slice(0, 80) ?? r.status}`);
      return { modelId, ok: false, ms };
    }
    const text = json?.choices?.[0]?.message?.content;
    if (!text) {
      console.log(`❌  ${ms}ms — empty response`);
      return { modelId, ok: false, ms };
    }
    console.log(`✅  ${ms}ms`);
    console.log(`     "${snippet(text)}"\n`);
    return { modelId, ok: true, ms };
  } catch (e) {
    const ms = Date.now() - start;
    console.log(`❌  ${ms}ms — ${e.message}`);
    return { modelId, ok: false, ms };
  }
}

// Free models on OpenRouter as of mid-2026
// (free tier = :free suffix, no billing required)
const MODELS = [
  'meta-llama/llama-3.2-3b-instruct:free',
  'meta-llama/llama-3.2-1b-instruct:free',
  'meta-llama/llama-4-scout:free',
  'meta-llama/llama-4-maverick:free',
  'google/gemma-3-12b-it:free',
  'google/gemma-3-4b-it:free',
  'google/gemma-3-27b-it:free',
  'qwen/qwen-2.5-7b-instruct:free',
  'qwen/qwen3-8b:free',
  'qwen/qwen3-14b:free',
  'qwen/qwen3-30b-a3b:free',
  'deepseek/deepseek-r1:free',
  'deepseek/deepseek-v3:free',
  'deepseek/deepseek-r1-distill-llama-70b:free',
  'mistralai/mistral-7b-instruct:free',
  'mistralai/mistral-small-3.1-24b-instruct:free',
  'nousresearch/hermes-3-llama-3.1-405b:free',
  'microsoft/phi-3-mini-128k-instruct:free',
  'microsoft/phi-3-medium-128k-instruct:free',
];

console.log('\n═══════════════════════════════════════════════════════');
console.log('  OpenRouter Free Model Finder');
console.log(`  Key: ${KEY.slice(0, 12)}…`);
console.log('═══════════════════════════════════════════════════════\n');

const results = [];
for (const m of MODELS) {
  results.push(await test(m));
}

const passed = results.filter(r => r.ok).sort((a, b) => a.ms - b.ms);
const failed = results.filter(r => !r.ok);

console.log('\n═══════════════════════════════════════════════════════');
console.log(`  ${passed.length} working, ${failed.length} dead`);
console.log('═══════════════════════════════════════════════════════');

if (passed.length) {
  console.log('\n✅ Working OpenRouter models (fastest first):');
  passed.forEach(r => console.log(`   ${String(r.ms).padStart(6)}ms  ${r.modelId}`));
}
if (failed.length) {
  console.log('\n❌ Dead models (remove from config):');
  failed.forEach(r => console.log(`   ${r.modelId}`));
}
console.log('');
