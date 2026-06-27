#!/usr/bin/env node
// ── Groq max_tokens Fix Verification ─────────────────────────────────────────
// Confirms the fix actually applied to supabase/functions/gemini-proxy/index.ts:
// groqMaxTokens() now caps the OUTPUT reservation to whatever headroom is left
// under the model's TPM cap, instead of always requesting the client's full
// maxOutputTokens (8192) regardless of input size.
//
// This copies groqTpmCap()/buildGroqMessages()/groqMaxTokens()/callGroq()
// VERBATIM from the updated index.ts (Deno.env -> process.env only change) —
// so a pass here means the real deployed logic will pass too, not an
// approximation of it.
//
// USAGE:
//   cd ~/Documents/Projects/cyberwiki-cybermentor-fusion
//   node test-groq-fix-verify.mjs
//
// Optional: node test-groq-fix-verify.mjs --model=llama-3.1-8b-instant
//           node test-groq-fix-verify.mjs --model=llama-3.3-70b-versatile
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
const GROQ_API_KEY = merged.GROQ_API_KEY || process.env.GROQ_API_KEY;
if (!GROQ_API_KEY) { console.log('❌ GROQ_API_KEY not found. Run from project root (or export GROQ_API_KEY first).'); process.exit(1); }

const onlyModel = process.argv.find(a => a.startsWith('--model='))?.split('=')[1] || null;

// ── Verbatim from the FIXED gemini-proxy/index.ts ────────────────────────────
function estimateTokens(s) { return Math.ceil(s.length / 4); }

function groqTpmCap(modelId) {
  return modelId === 'llama-3.1-8b-instant' ? 6000 : 12000;
}

function buildGroqMessages(req, modelId) {
  const sys = req.system_instruction?.parts?.map(p => p.text).join('\n') ?? '';
  const sysTokens = estimateTokens(sys);
  const cap = groqTpmCap(modelId);
  const budget = Math.max(500, cap - sysTokens - 1000);
  const kept = [];
  let used = 0;
  for (let i = req.contents.length - 1; i >= 0; i--) {
    const t = estimateTokens(req.contents[i].parts.map(p => p.text).join(''));
    if (used + t > budget && kept.length > 0) break;
    kept.unshift(req.contents[i]);
    used += t;
  }
  const messages = [
    ...(sys ? [{ role: 'system', content: sys }] : []),
    ...kept.map(c => ({ role: c.role === 'model' ? 'assistant' : 'user', content: c.parts.map(p => p.text).join('') })),
  ];
  return { messages, inputTokens: sysTokens + used, sysTokens, budget, keptTurns: kept.length, totalTurns: req.contents.length };
}

function groqMaxTokens(modelId, inputTokens, requested) {
  const cap = groqTpmCap(modelId);
  const safetyMargin = 300;
  const headroom = cap - inputTokens - safetyMargin;
  return Math.max(256, Math.min(requested, headroom));
}

async function callGroq(modelId, req) {
  const { messages, inputTokens, sysTokens, budget, keptTurns, totalTurns } = buildGroqMessages(req, modelId);
  const maxTokens = groqMaxTokens(modelId, inputTokens, req.generationConfig?.maxOutputTokens ?? 8192);
  const start = Date.now();
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_API_KEY}` },
    body: JSON.stringify({
      model: modelId, messages,
      max_tokens: maxTokens,
      temperature: req.generationConfig?.temperature ?? 0.9,
    }),
  });
  const ms = Date.now() - start;
  const meta = { sysTokens, budget, keptTurns, totalTurns, inputTokens, maxTokens, ms };
  if (!r.ok) return { ok: false, status: r.status, body: (await r.text()).slice(0, 300), meta };
  const d = await r.json();
  return { ok: true, status: r.status, text: d.choices?.[0]?.message?.content?.slice(0, 80), meta };
}

// ── Build the same realistic long-session request used to first reproduce the bug ──
const REPRESENTATIVE_SYSTEM_PROMPT = `
You are a cybersecurity tutor for CSC 101 at UNIPORT, topic "Symmetric and Asymmetric Encryption".
LOGIC CHECK EVALUATION: when a student answers a Logic Check, always follow this exact sequence — never skip or reorder steps: 1. VERDICT 2. WHY 3. PROFESSIONAL LANGUAGE if needed 4. COMPLETE THE CONCEPT after the evaluation finish any explanation needed to close the concept properly before moving on.
SOCRATIC RECOVERY: if a student answers incorrectly, never just give the answer — ask a guiding question that narrows the gap, then re-ask the original question.
CALLOUT TYPES you may use, each on its own line, exact prefix required: 📚 PROFESSIONAL VOCABULARY: ... 🌍 REAL-WORLD EXAMPLE: ... 🇳🇬 NIGERIAN CONTEXT: ... 💼 Professional expression: ... ⚠️ Common Mistake: ...
CAREER CHECK INTEGRITY: only test skills and terms explicitly taught in this session. If a student's answer demonstrates correct understanding using general language even without the exact professional term, count it as correct first, then upgrade their vocabulary.
RESPONSE FORMAT: always begin your reply with the literal marker [RESPONSE_START] before any other text, with no exceptions.
`.trim().repeat(6);

const topics = [
  'What is symmetric encryption?', 'Can you give a real-world example?',
  'How is that different from asymmetric?', 'What about AES specifically?',
  'Why is key exchange a problem for symmetric encryption?',
  'How does Diffie-Hellman solve that?', 'Is that used in HTTPS?',
  'What role does a Certificate Authority play?', 'Can you summarize everything so far?',
];
const turns = [];
for (const q of topics) {
  turns.push({ role: 'user', parts: [{ text: q }] });
  turns.push({
    role: 'model',
    parts: [{ text: `[RESPONSE_START]\n${'This is a representative tutor reply covering the concept in some depth, with examples and a brief professional-vocabulary aside to mirror real response length. '.repeat(6)}` }],
  });
}

const req = {
  system_instruction: { parts: [{ text: REPRESENTATIVE_SYSTEM_PROMPT }] },
  contents: turns,
  generationConfig: { maxOutputTokens: 8192, temperature: 0.9, topP: 0.95 },
};

function report(label, r) {
  const m = r.meta;
  console.log(`  ${label}`);
  console.log(`    sysTokens=${m.sysTokens}  historyBudget=${m.budget}  keptTurns=${m.keptTurns}/${m.totalTurns}  inputTokens=${m.inputTokens}  max_tokens(sent)=${m.maxTokens}`);
  if (r.ok) {
    console.log(`    ✅ ${m.ms}ms — HTTP ${r.status} — "${r.text}…"\n`);
  } else {
    console.log(`    ❌ ${m.ms}ms — HTTP ${r.status} — ${r.body}\n`);
  }
  return r.ok;
}

console.log('\n═══════════════════════════════════════════════════════');
console.log('  Groq max_tokens Fix Verification');
console.log('═══════════════════════════════════════════════════════\n');

const results = {};

if (!onlyModel || onlyModel === 'llama-3.1-8b-instant') {
  results['llama-3.1-8b-instant'] = report(
    'llama-3.1-8b-instant (cap 6000 TPM — was structurally guaranteed to 413 before the fix)',
    await callGroq('llama-3.1-8b-instant', req)
  );
}

if (!onlyModel || onlyModel === 'llama-3.3-70b-versatile') {
  if (!onlyModel) {
    // 70B's 12,000 TPM cap is a SHARED pool for the whole Groq account, not
    // per-request — calling it right after the 8b-instant call above can
    // still 429 even with max_tokens sized correctly, because the previous
    // call already used part of this minute's shared budget. Wait out the
    // window so this test isn't a false negative.
    console.log('  (waiting 65s before the 70B call so the shared per-minute TPM pool resets — this is a capacity ceiling, not something this fix changes)\n');
    await new Promise(res => setTimeout(res, 65_000));
  }
  results['llama-3.3-70b-versatile'] = report(
    'llama-3.3-70b-versatile (cap 12000 TPM — shared account pool)',
    await callGroq('llama-3.3-70b-versatile', req)
  );
}

console.log('═══════════════════════════════════════════════════════');
const allOk = Object.values(results).every(Boolean);
if (allOk) {
  console.log('  ✅ PASS — all tested models returned HTTP 200 with the fixed max_tokens reservation.');
} else {
  console.log('  ❌ FAIL — at least one model still errored. If it\'s a 429 (not 413) on the 70B');
  console.log('     model, that\'s the known shared-pool capacity ceiling, not a regression of this fix.');
}
console.log('═══════════════════════════════════════════════════════\n');
process.exit(allOk ? 0 : 1);
