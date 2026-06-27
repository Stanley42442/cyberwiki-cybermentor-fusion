#!/usr/bin/env node
// ── Groq Token-Budget Reproduction Test ──────────────────────────────────────
// Goal: confirm or kill the theory that the Groq fallback 413s because
// buildGroqMessages() trims the INPUT (system + history) to fit the TPM cap,
// but never reduces the OUTPUT reservation (max_tokens), so the real request
// sent to Groq is (trimmed input) + 8192 — far over the cap regardless of
// how well the input was trimmed.
//
// This copies buildGroqMessages()/estimateTokens()/callGroq() verbatim from
// supabase/functions/gemini-proxy/index.ts (just Deno.env -> process.env)
// so we're testing the REAL logic, not an approximation.
//
// USAGE — run from inside the project folder:
//   cd ~/Documents/Projects/cyberwiki-cybermentor-fusion
//   node test-groq-budget.mjs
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
if (!GROQ_API_KEY) { console.log('❌ GROQ_API_KEY not found. Run from project root.'); process.exit(1); }

// ── Verbatim from gemini-proxy/index.ts ──────────────────────────────────────
function estimateTokens(s) { return Math.ceil(s.length / 4); }

function buildGroqMessages(req, modelId) {
  const sys = req.system_instruction?.parts?.map(p => p.text).join('\n') ?? '';
  const sysTokens = estimateTokens(sys);
  const cap = modelId === 'llama-3.1-8b-instant' ? 6000 : 12000;
  const budget = Math.max(500, cap - sysTokens - 1000);
  const kept = [];
  let used = 0;
  for (let i = req.contents.length - 1; i >= 0; i--) {
    const t = estimateTokens(req.contents[i].parts.map(p => p.text).join(''));
    if (used + t > budget && kept.length > 0) break;
    kept.unshift(req.contents[i]);
    used += t;
  }
  return {
    messages: [
      ...(sys ? [{ role: 'system', content: sys }] : []),
      ...kept.map(c => ({ role: c.role === 'model' ? 'assistant' : 'user', content: c.parts.map(p => p.text).join('') })),
    ],
    sysTokens, budget, keptTurns: kept.length, totalTurns: req.contents.length,
  };
}

async function callGroq(modelId, req, maxTokensOverride) {
  const { messages, sysTokens, budget, keptTurns, totalTurns } = buildGroqMessages(req, modelId);
  const inputTokensApprox = messages.reduce((a, m) => a + estimateTokens(m.content), 0);
  const max_tokens = maxTokensOverride ?? (req.generationConfig?.maxOutputTokens ?? 8192);
  const start = Date.now();
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_API_KEY}` },
    body: JSON.stringify({
      model: modelId, messages,
      max_tokens,
      temperature: req.generationConfig?.temperature ?? 0.9,
    }),
  });
  const ms = Date.now() - start;
  const meta = { sysTokens, budget, keptTurns, totalTurns, inputTokensApprox, max_tokens, ms };
  if (!r.ok) return { ok: false, status: r.status, body: (await r.text()).slice(0, 300), meta };
  const d = await r.json();
  return { ok: true, status: r.status, text: d.choices?.[0]?.message?.content?.slice(0, 80), meta };
}

// ── Build a realistic long-session request ───────────────────────────────────
// System prompt: padded to a size representative of buildPrompt()'s real output
// (Logic Check rules, Socratic Recovery, callout-type instructions, etc).
const REPRESENTATIVE_SYSTEM_PROMPT = `
You are a cybersecurity tutor for CSC 101 at UNIPORT, topic "Symmetric and Asymmetric Encryption".
LOGIC CHECK EVALUATION: when a student answers a Logic Check, always follow this exact sequence — never skip or reorder steps: 1. VERDICT 2. WHY 3. PROFESSIONAL LANGUAGE if needed 4. COMPLETE THE CONCEPT after the evaluation finish any explanation needed to close the concept properly before moving on.
SOCRATIC RECOVERY: if a student answers incorrectly, never just give the answer — ask a guiding question that narrows the gap, then re-ask the original question.
CALLOUT TYPES you may use, each on its own line, exact prefix required: 📚 PROFESSIONAL VOCABULARY: ... 🌍 REAL-WORLD EXAMPLE: ... 🇳🇬 NIGERIAN CONTEXT: ... 💼 Professional expression: ... ⚠️ Common Mistake: ...
CAREER CHECK INTEGRITY: only test skills and terms explicitly taught in this session. If a student's answer demonstrates correct understanding using general language even without the exact professional term, count it as correct first, then upgrade their vocabulary.
RESPONSE FORMAT: always begin your reply with the literal marker [RESPONSE_START] before any other text, with no exceptions.
`.trim().repeat(6); // repeat to approximate the real prompt's measured size

const sysTokensRepr = estimateTokens(REPRESENTATIVE_SYSTEM_PROMPT);

// Conversation history: 9 turns, growing — mimics "message 6-7" of a real session.
const turns = [];
const topics = [
  'What is symmetric encryption?', 'Can you give a real-world example?',
  'How is that different from asymmetric?', 'What about AES specifically?',
  'Why is key exchange a problem for symmetric encryption?',
  'How does Diffie-Hellman solve that?', 'Is that used in HTTPS?',
  'What role does a Certificate Authority play?', 'Can you summarize everything so far?',
];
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

console.log('\n═══════════════════════════════════════════════════════');
console.log('  Groq Token-Budget Reproduction Test');
console.log('═══════════════════════════════════════════════════════\n');
console.log(`  Representative system prompt: ~${sysTokensRepr} tokens`);
console.log(`  Conversation turns built: ${turns.length} (${topics.length} exchanges)\n`);

function report(label, r) {
  const m = r.meta;
  console.log(`  ${label}`);
  console.log(`    sysTokens=${m.sysTokens}  historyBudget=${m.budget}  keptTurns=${m.keptTurns}/${m.totalTurns}  approxInputTokens=${m.inputTokensApprox}  max_tokens(requested)=${m.max_tokens}`);
  if (r.ok) {
    console.log(`    ✅ ${m.ms}ms — HTTP ${r.status} — "${r.text}…"\n`);
  } else {
    console.log(`    ❌ ${m.ms}ms — HTTP ${r.status} — ${r.body}\n`);
  }
}

console.log('── Step 1: CURRENT behavior (max_tokens = 8192, unmodified) ──────────\n');
report('llama-3.3-70b-versatile (cap 12000 TPM)', await callGroq('llama-3.3-70b-versatile', req));
report('llama-3.1-8b-instant   (cap 6000 TPM)', await callGroq('llama-3.1-8b-instant', req));

console.log('── Step 2: PROPOSED FIX (max_tokens reserved WITHIN the cap) ──────────\n');
// Fix: reserve completion tokens from whatever headroom is actually left,
// instead of always asking for the full 8192 regardless of input size.
function fixedMaxTokens(modelId, sysTokens, inputApprox) {
  const cap = modelId === 'llama-3.1-8b-instant' ? 6000 : 12000;
  const headroom = cap - inputApprox - 200; // 200-token safety margin
  return Math.max(256, Math.min(8192, headroom));
}
const probe70 = buildGroqMessages(req, 'llama-3.3-70b-versatile');
const probe8b = buildGroqMessages(req, 'llama-3.1-8b-instant');
const approxInput70 = probe70.messages.reduce((a, m) => a + estimateTokens(m.content), 0);
const approxInput8b = probe8b.messages.reduce((a, m) => a + estimateTokens(m.content), 0);

report('llama-3.3-70b-versatile (fixed max_tokens)', await callGroq('llama-3.3-70b-versatile', req, fixedMaxTokens('llama-3.3-70b-versatile', probe70.sysTokens, approxInput70)));
report('llama-3.1-8b-instant   (fixed max_tokens)', await callGroq('llama-3.1-8b-instant', req, fixedMaxTokens('llama-3.1-8b-instant', probe8b.sysTokens, approxInput8b)));

console.log('═══════════════════════════════════════════════════════');
console.log('  If Step 1 shows HTTP 413 and Step 2 shows HTTP 200 for the same');
console.log('  model, that confirms: max_tokens reservation (not input trimming)');
console.log('  is the real cause of the persistent Groq fallback failures.');
console.log('═══════════════════════════════════════════════════════\n');
