// supabase/functions/generate-study-note/index.ts
// Supports two modes:
//   mode: 'full' (default) — synthesise from ALL approved contributions
//   mode: 'incremental'    — synthesise only from newContribIds, append to existingNote
//
// Streams Gemini tokens as SSE so the browser never times out.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function slugify(t: string) {
  return t.toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').trim();
}

// ── Chapter boundary detector ─────────────────────────────────────────────────
// For large documents we split at a natural chapter boundary near the midpoint
// so each half gets its own full 8192-token output budget.
// This doubles the total output from ~6,000 words to ~12,000 words.
function findSplitPoint(content: string, target?: number): number {
  const mid = target ?? Math.floor(content.length / 2);

  // Walk forward from target looking for a clear chapter/section boundary
  const after = content.slice(mid);
  const boundary = after.search(
    /\n={20,}\n|(?:\n|^)(?:Chapter|CHAPTER)\s+\d+|\n\d+\.\s+[A-Z]/
  );
  if (boundary !== -1 && boundary < content.length * 0.35) {
    return mid + boundary;
  }

  // Fall back to the nearest double-newline paragraph break
  const paraBreak = after.indexOf('\n\n');
  return paraBreak !== -1 ? mid + paraBreak : mid;
}

// ── API key pool ──────────────────────────────────────────────────────────────
// All keys (including the original) live in GEMINI_API_KEYS as a comma-separated list.
// Set this in Supabase Edge Function secrets only — never in Vercel
// (the frontend never calls Gemini directly; that's what the edge functions are for).
// Rotation order: try every key with model 1, then every key with model 2,
// then fall back to Groq/OpenRouter — 6× the free-tier quota before Groq is touched.
function parseGeminiKeys(): string[] {
  return (Deno.env.get('GEMINI_API_KEYS') ?? '')
    .split(',').map(k => k.trim()).filter(Boolean);
}

function isRateLimit(statusOrError: number | unknown): boolean {
  if (typeof statusOrError === 'number') return statusOrError === 429;
  const msg = String((statusOrError as Error)?.message ?? '');
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota');
}

// ── Single Gemini streaming call ──────────────────────────────────────────────
async function* streamOneCall(
  keys: string[],
  system: string,
  prompt: string,
  maxTokens: number
): AsyncGenerator<string> {
  const MODELS = ['gemma-4-31b-it', 'gemini-3.1-flash-lite'];
  for (const modelId of MODELS) {
    for (const key of keys) {
      try {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:streamGenerateContent?key=${key}&alt=sse`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              system_instruction: { parts: [{ text: system }] },
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: {
                maxOutputTokens: maxTokens,
                temperature: 0.1,
                stopSequences: ['OUTPUT START:', 'STRICT RULE:', 'Strict Constraints:', 'SOURCE MATERIAL:'],
              },
            }),
          }
        );
        if (r.status === 429 || isRateLimit(r.status)) {
          console.warn(`[gen-note] ${modelId} rate-limited on key …${key.slice(-4)}, trying next key`);
          continue; // next key, same model
        }
        if (!r.ok) {
          console.error(`[gen-note] ${modelId} HTTP ${r.status} on key …${key.slice(-4)}`);
          break; // non-quota error — skip remaining keys, try next model
        }
        if (!r.body) { break; }

        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let yielded = false;
        let buffer = '';
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            for (const line of dec.decode(value, { stream: true }).split('\n')) {
              if (!line.startsWith('data: ')) continue;
              const raw = line.slice(6).trim();
              if (!raw || raw === '[DONE]') continue;
              try {
                const parts = JSON.parse(raw)?.candidates?.[0]?.content?.parts;
                if (!parts?.length) continue;
                const target = parts.find((p: Record<string, unknown>) => p.text && !p.thought)
                  ?? parts[parts.length - 1];
                const text = target?.text as string | undefined;
                if (!text) continue;

                buffer += text;
                if (buffer.includes('<thought>') && !buffer.includes('</thought>')) continue;
                const cleaned = buffer.replace(/<thought>[\s\S]*?<\/thought>/gi, '').trim();
                buffer = '';
                if (cleaned) { yield cleaned; yielded = true; }
              } catch { /* skip malformed SSE line */ }
            }
          }
          if (buffer) {
            const cleaned = buffer.replace(/<thought>[\s\S]*?<\/thought>/gi, '').trim();
            if (cleaned) { yield cleaned; yielded = true; }
          }
          if (yielded) return; // success — stop here
        } finally {
          reader.releaseLock();
        }
      } catch (e) {
        if (isRateLimit(e)) {
          console.warn(`[gen-note] ${modelId} rate-limit exception on key …${key.slice(-4)}, trying next key`);
          continue;
        }
        console.error(`[gen-note] ${modelId} threw on key …${key.slice(-4)}:`, (e as Error).message);
        break; // non-quota error — try next model
      }
    }
  }
  throw new Error('streamOneCall: all models and keys exhausted');
}
      if (!r.body) throw new Error(`${modelId} returned no stream`);

      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let yielded = false;
      // Buffer accumulates text across SSE chunks so <thought>...</thought>
      // tags that span multiple packets are caught and stripped correctly.
      let buffer = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const line of dec.decode(value, { stream: true }).split('\n')) {
            if (!line.startsWith('data: ')) continue;
            const raw = line.slice(6).trim();
            if (!raw || raw === '[DONE]') continue;
            try {
              const parts = JSON.parse(raw)?.candidates?.[0]?.content?.parts;
              if (!parts?.length) continue;
              // Filter the explicit thought property (metadata-based thinking)
              const target = parts.find((p: Record<string, unknown>) => p.text && !p.thought)
                ?? parts[parts.length - 1];
              const text = target?.text as string | undefined;
              if (!text) continue;

              buffer += text;

              // If a <thought> block is open but not yet closed, hold the buffer —
              // the closing tag may arrive in the next SSE chunk.
              if (buffer.includes('<thought>') && !buffer.includes('</thought>')) continue;

              // Strip any complete <thought>...</thought> blocks (case-insensitive,
              // handles multi-line reasoning blocks).
              const cleaned = buffer.replace(/<thought>[\s\S]*?<\/thought>/gi, '').trim();
              buffer = '';

              if (cleaned) { yield cleaned; yielded = true; }
            } catch { /* skip malformed SSE line */ }
          }
// ── Gemini streaming ──────────────────────────────────────────────────────────
async function* streamSynthesis(
  keys: string[],
  courseCode: string,
  courseTitle: string,
  courseDescription: string,
  allExtractions: string,
  isIncremental: boolean,
  hasPastQuestions: boolean,
  hasSingleStudyNote: boolean
): AsyncGenerator<string> {

  const SYSTEM = `You are a world-class academic textbook author writing for Nigerian university students at the University of Port Harcourt preparing for high-stakes exams.

STRICT OUTPUT RULE: Start your response immediately with the Course Title. Do NOT include any introductory remarks, acknowledgments, confirmations, checklists, repetitions of these instructions, or internal reasoning steps. Do NOT "think out loud." Do NOT write a plan before writing the notes.

CRITICAL PRESERVATION RULES — you MUST follow these exactly:
1. Do NOT merge, combine, or drop any chapters or major sections. Preserve every numbered chapter and section heading.
2. Recreate every table completely — do not convert a table into a bulleted list. Keep all rows and columns.
3. Copy all code blocks and scripts exactly as written — do not paraphrase or summarise them.
4. Do not omit specific tool names, parameter values, functions, or Nigerian references (NDPR, Cybercrimes Act, NCC, etc.).
5. After each major section, add an EXAM TIP highlighting the most likely exam question.
6. Plain text only — no markdown symbols (#, **, *, backticks).

HEADING FORMAT — ALL headings must be in FULL ALL-CAPS, no exceptions:

  Course/unit title  →  CYB 304 — COURSE TITLE IN CAPS
  Chapter heading    →  CHAPTER 1: CHAPTER TITLE IN CAPS
  Subchapter         →  1.1 SUBCHAPTER TITLE IN CAPS
  Special sections   →  KEY POINTS SUMMARY
                         SUPPLEMENTARY CONTENT
  Exam tips          →  EXAM TIP: tip text (body text, not a heading)

WRONG (never do this):
  Chapter 1: Introduction to Big Data      ← wrong, title case
  1.1 What is a Cybersecurity Risk?        ← wrong, title case
  ## Chapter 1                             ← wrong, markdown

RIGHT:
  CHAPTER 1: INTRODUCTION TO BIG DATA
  1.1 WHAT IS A CYBERSECURITY RISK?

This heading format is critical — the website renderer reads these exact patterns to style chapters and subchapters. Title-case headings will NOT be detected.

Your writing is thorough, clear, and exam-focused.`;

  const makeFullPrompt = (content: string, partLabel?: string) => {
    const isContinuation = partLabel && !partLabel.includes('part 1 of');
    const partNote = partLabel
      ? isContinuation
        ? `\nIMPORTANT: This is ${partLabel}. Generate ONLY the chapters in this section. Do NOT repeat content from earlier parts. Begin immediately with the next chapter heading.\n`
        : `\nIMPORTANT: This is ${partLabel}. Generate ONLY the chapters in this section. Do NOT add chapters not present below.\n`
      : '';
    return `Write comprehensive, textbook-quality study notes for "${courseCode} — ${courseTitle}" at UNIPORT, Nigeria.

Course Description: ${courseDescription || 'Not provided'}
${partNote}
SOURCE MATERIAL:
${content}

Generate the study notes now. Begin immediately with the ${isContinuation ? 'next chapter heading.' : 'course title and first chapter heading.'} Cover every topic in the provided material. A student must be able to pass their exam from these notes alone.
STRICT RULE: You are a text-generation engine. Output ONLY the final study notes. Any internal reasoning, repetition of these instructions, or preamble is a critical failure.

OUTPUT START:`;
  };

  if (isIncremental) {
    yield* streamOneCall(keys, SYSTEM, `Write a focused supplementary study note for "${courseCode} — ${courseTitle}" at UNIPORT covering ONLY the new material from these recently added contributions.

Course Description: ${courseDescription || 'Not provided'}

NEW CONTRIBUTION CONTENT:
${allExtractions}

Generate the supplementary content now. Begin immediately with the supplementary section heading. Apply the same formatting and preservation standards. Do not repeat content already covered. End with a KEY POINTS SUMMARY.`, 4096);
    return;
  }

  if (hasPastQuestions) {
    yield* streamOneCall(keys, SYSTEM, `Generate a comprehensive study guide for "${courseCode} — ${courseTitle}" at UNIPORT by explaining and providing thorough model answers for each topic these exam questions cover.

Course Description: ${courseDescription || 'Not provided'}

EXAM QUESTIONS AND MATERIAL:
${allExtractions}

Generate the study guide now. Begin immediately with the course title. For each topic: explain the concept thoroughly, provide the model answer, give a Nigerian real-world example, and add an EXAM TIP on common mistakes. End with a KEY POINTS SUMMARY.`, 8192);
    return;
  }

  // ── Full generation: up to 5-pass chunking for large documents ──────────────
  // Each pass gets 8192 output tokens (~6,000 words).
  // 5 passes = ~30,000 words — comfortably covers a 9+ chapter study guide.
  // Content is split at chapter/section boundaries so each pass starts clean.
  const MAX_PASSES = 5;
  const CHARS_PER_PASS = 24_000; // ~8192 output tokens worth of input per pass

  // Build parts: split at chapter boundaries every CHARS_PER_PASS chars
  const parts: string[] = [];
  let remaining = allExtractions;
  while (remaining.length > 0 && parts.length < MAX_PASSES - 1) {
    if (remaining.length <= CHARS_PER_PASS * 1.4) break; // fits in one more pass
    const splitAt = findSplitPoint(remaining, CHARS_PER_PASS);
    parts.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining.trim()) parts.push(remaining.trim());

  console.log(`[gen-note] ${parts.length}-pass: ${allExtractions.length} chars split into [${parts.map(p => p.length).join(', ')}]`);

  if (parts.length === 1) {
    yield* streamOneCall(keys, SYSTEM, makeFullPrompt(parts[0]), 16384);
  } else {
    for (let i = 0; i < parts.length; i++) {
      const label = `part ${i + 1} of ${parts.length}`;
      yield* streamOneCall(keys, SYSTEM, makeFullPrompt(parts[i], label), 16384);
      if (i < parts.length - 1) yield '\n\n';
    }
  }
}

// ── Gemini non-streaming (topics only) ───────────────────────────────────────
// Tries gemini-3.1-flash-lite first (fast, low cost), falls back to
// gemma-4-31b-it if flash-lite quota is exhausted. Topic extraction runs
// immediately after a full note generation which may have already burned
// flash-lite quota — the fallback keeps it working.
async function callGemini(keys: string[], prompt: string, system: string, maxTokens: number): Promise<string> {
  const MODELS = ['gemma-4-31b-it', 'gemini-3.1-flash-lite'];
  for (const modelId of MODELS) {
    for (const key of keys) {
      try {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${key}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              system_instruction: { parts: [{ text: system }] },
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: {
                maxOutputTokens: maxTokens,
                temperature: 0.1,
                stopSequences: ['OUTPUT START:', 'STRICT RULE:', 'Strict Constraints:', 'SOURCE MATERIAL:'],
              },
            }),
          }
        );
        if (r.status === 429 || isRateLimit(r.status)) {
          console.warn(`[gen-note] callGemini ${modelId} rate-limited on key …${key.slice(-4)}, trying next key`);
          continue;
        }
        if (!r.ok) {
          console.warn(`[gen-note] callGemini ${modelId} HTTP ${r.status} on key …${key.slice(-4)}`);
          break; // non-quota error — try next model
        }
        const text = (await r.json())?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        if (text) return text;
      } catch (e) {
        if (isRateLimit(e)) { console.warn(`[gen-note] callGemini ${modelId} rate-limit on key …${key.slice(-4)}`); continue; }
        console.warn(`[gen-note] callGemini ${modelId} threw:`, (e as Error).message);
        break;
      }
    }
  }
  throw new Error('callGemini: all models and keys exhausted');
}

// ── Heading extractor ─────────────────────────────────────────────────────────
// Instead of sending the first 6000 chars of a study note (which might be
// only Chapter 1 of 7), we extract all lines that look like headings.
// This gives Gemini the complete structure of the document in a fraction of
// the token budget, so topics from ALL chapters are captured.
function extractHeadings(note: string): string {
  const lines = note.split('\n');
  const headings: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.length < 3) continue;
    // Match: ALL-CAPS lines, numbered sections (1.1, 2.3), CHAPTER N, exam tips
    if (
      /^[A-Z][A-Z0-9\s\-\/:(),]{8,}$/.test(t) ||          // ALL CAPS heading
      /^\d+\.\d*\s+[A-Z]/.test(t) ||                       // 1.1 Sub-section
      /^(?:CHAPTER|Chapter)\s+\d+/i.test(t) ||             // Chapter N
      /^EXAM TIP/i.test(t)                                  // EXAM TIP
    ) {
      headings.push(t);
    }
  }
  // Return at most 4000 chars of headings — more than enough for Gemini
  return headings.join('\n').slice(0, 4000);
}

async function extractTopics(keys: string[], courseId: string, note: string, generatedAt: string, sb: ReturnType<typeof createClient>): Promise<boolean> {
  try {
    const structure = extractHeadings(note);
    // Fall back to first 4000 chars if heading extraction yields nothing
    const context = structure.trim().length > 100 ? structure : note.slice(0, 4000);
    const raw = await callGemini(keys,
      `Extract the main study topics from this course outline/structure. Return ONLY a raw JSON array with no markdown fences:\n[{"name":"Topic Name","slug":"topic-name","description":"One sentence.","order":1,"source_section":"Exact heading from outline"}]\n\nRules:\n- 5-20 topics covering ALL chapters, not just the first one\n- slug must be URL-safe (lowercase, hyphens only)\n- source_section must be the exact heading text as it appears in the outline\n- description is one exam-focused sentence\n\nOUTLINE:\n${context}`,
      'Return only a valid JSON array. No markdown, no fences, no explanation.',
      800
    );
    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) return false;
    const topics = JSON.parse(match[0]) as { name: string; slug: string; description: string; order: number; source_section: string }[];
    if (!Array.isArray(topics) || !topics.length) return false;
    const { error } = await sb.from('course_topics').upsert(
      topics.map(t => ({ course_id: courseId, name: t.name?.trim() || 'Topic', slug: t.slug?.trim() || slugify(t.name || 'topic'), description: t.description?.trim() || null, topic_order: t.order || 0, source_section: t.source_section?.trim() || null, extracted_at: generatedAt })),
      { onConflict: 'course_id,slug' }
    );
    if (error) console.error('[gen-note] extractTopics upsert error:', error.message);
    return !error;
  } catch (e) {
    console.error('[gen-note] extractTopics failed:', (e as Error).message);
    return false;
  }
}

// ── SSE helper ────────────────────────────────────────────────────────────────
const enc = new TextEncoder();
const sse = (data: unknown) => enc.encode(`data: ${JSON.stringify(data)}\n\n`);

// Separator used in incremental mode between existing and new content
const SECTION_SEPARATOR = (date: string, titles: string[]) =>
  `\n\n${'═'.repeat(72)}\nSUPPLEMENTARY CONTENT — Updated ${date}\nNew material from: ${titles.join(', ')}\n${'═'.repeat(72)}\n\n`;

// ── Main handler ──────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const ALL_KEYS = parseGeminiKeys();
    if (!ALL_KEYS.length) return new Response(JSON.stringify({ error: 'No Gemini API keys configured' }), { status: 500, headers: cors });
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // Auth: admin only
    const auth = req.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
    const { data: { user }, error: authErr } = await sb.auth.getUser(auth.replace('Bearer ', ''));
    if (authErr || !user) return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
    const { data: caller } = await sb.from('profiles').select('tier').eq('id', user.id).maybeSingle();
    if (caller?.tier !== 'admin') return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers: cors });

    const {
      courseId,
      courseTitle,
      courseCode,
      courseDescription,
      mode = 'full',
      newContribIds = [],
      existingNote = '',
      existingContribIds = [],
    } = await req.json();

    if (!courseId) return new Response(JSON.stringify({ error: 'courseId required' }), { status: 400, headers: cors });

    const isIncremental = mode === 'incremental' && newContribIds.length > 0;

    // ── Fetch contributions ───────────────────────────────────────────────────
    let query = sb.from('contributions')
      .select('id, title, raw_extractions, extraction_status, content, content_type, contribution_type')
      .eq('course_id', courseId)
      .eq('status', 'admin_approved');

    if (isIncremental) {
      query = query.in('id', newContribIds);
    }

    const { data: contribs, error: fetchErr } = await query;
    if (fetchErr) throw new Error(`Fetch failed: ${fetchErr.message}`);
    if (!contribs?.length) return new Response(JSON.stringify({ error: 'No contributions found.' }), { status: 400, headers: cors });

    // ── Study guide bypass ─────────────────────────────────────────────────
    // Any contribution with contribution_type === 'study_note' is used VERBATIM.
    // Multiple study guides (e.g. chapter-by-chapter uploads) are sorted
    // alphabetically by title and concatenated with a clear divider.
    // No AI touches this content at all.
    const studyGuides = !isIncremental
      ? contribs
          .filter(c => (c.contribution_type as string) === 'study_note')
          .sort((a, b) => ((a.title as string) ?? '').localeCompare((b.title as string) ?? ''))
      : [];

    const nonStudyGuideContribs = contribs.filter(
      c => (c.contribution_type as string) !== 'study_note'
    );

    if (studyGuides.length > 0) {
      // Concatenate all study guides verbatim, separated by a clear divider
      const directContent = studyGuides
        .map(c => ((c.content as string)?.trim() || (c.raw_extractions as string) || '').trim())
        .filter(Boolean)
        .join('\n\n' + '═'.repeat(72) + '\n\n');

      if (directContent.trim()) {
        const generatedAt = new Date().toISOString();
        const studyGuideIds = studyGuides.map(c => c.id as string);

        // If there are ALSO non-study-guide contributions, synthesise those
        // separately and append them as supplementary content.
        let finalContent = directContent;
        const nonGuideUsable = nonStudyGuideContribs.filter(c =>
          (c.extraction_status === 'complete' && c.raw_extractions) ||
          (!c.extraction_status && c.content)
        );

        if (nonGuideUsable.length > 0) {
          const supplementText = nonGuideUsable
            .map(c => `=== ${(c.title as string)} ===\n${(c.raw_extractions as string) || (c.content as string) || ''}`)
            .join('\n\n' + '='.repeat(60) + '\n\n')
            .slice(0, 60_000);

          let supplement = '';
          for await (const token of streamOneCall(KEY, `You are a world-class academic textbook author. Write a short SUPPLEMENTARY CONTENT section covering ONLY the material in the sources below that is NOT already covered by the main study guide. Use the same heading format: ALL-CAPS chapter/section headings, no markdown. End with a KEY POINTS SUMMARY.`, supplementText, 8192)) {
            supplement += token;
          }
          if (supplement.trim()) {
            const displayDate = new Date(generatedAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' });
            finalContent = directContent + '\n\n' + '═'.repeat(72) + `\nSUPPLEMENTARY CONTENT — ${displayDate}\n` + '═'.repeat(72) + '\n\n' + supplement.trim();
          }
        }

        const allIds = [...studyGuideIds, ...nonGuideUsable.map(c => c.id as string)];
        const { error: saveErr } = await sb.from('study_notes').upsert(
          { course_id: courseId, content: finalContent, generated_at: generatedAt, updated_at: generatedAt, included_contribution_ids: allIds },
          { onConflict: 'course_id' }
        );
        if (saveErr) console.error('[gen-note] save error:', saveErr.message);
        // Save first, then kick off topic extraction in the background.
        // Do NOT await — topics update asynchronously so the stream
        // returns to the client immediately instead of waiting 60-80 seconds.
        // EdgeRuntime.waitUntil keeps the function alive until extraction finishes
        // even after the HTTP response has been sent.
        const extractPromise = extractTopics(ALL_KEYS, courseId, finalContent, generatedAt, sb)
          .catch(e => console.error('[gen-note] background extractTopics failed:', (e as Error).message));
        try { (EdgeRuntime as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(extractPromise); } catch { /* not available in all runtimes */ }

        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'token', text: finalContent })}\n\n`));
            controller.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'done', generatedAt, topicsExtracted: true, warnings: studyGuides.length > 1 ? [`${studyGuides.length} study guides concatenated in title order`] : ['Used study guide directly — no AI generation'], includedContribIds: allIds })}\n\n`));
            controller.close();
          },
        });
        return new Response(stream, { headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
      }
    }

    const ready      = nonStudyGuideContribs.filter(c => c.extraction_status === 'complete' && c.raw_extractions);
    const inProgress = nonStudyGuideContribs.filter(c => c.extraction_status === 'in_progress');
    const legacy     = nonStudyGuideContribs.filter(c => !c.extraction_status && !c.raw_extractions);
    const warnings: string[] = [];
    if (inProgress.length) warnings.push(`${inProgress.length} contribution(s) still extracting: ${inProgress.map(c => c.title).join(', ')}`);
    if (legacy.length)     warnings.push(`${legacy.length} legacy contribution(s) used raw content: ${legacy.map(c => c.title).join(', ')}`);

    const usable = [
      ...ready.map(c => ({
        id: c.id as string,
        title: c.title as string,
        text: (c.raw_extractions as string) ?? '',
        type: c.contribution_type as string,
      })),
      ...legacy.map(c => ({ id: c.id as string, title: c.title as string, text: (c as Record<string, unknown>).content as string ?? '', type: c.contribution_type as string })),
      ...inProgress.map(c => ({ id: c.id as string, title: c.title as string, text: (c.raw_extractions as string) || ((c as Record<string, unknown>).content as string) || '', type: c.contribution_type as string })),
    ].filter(c => c.text?.trim());

    if (!usable.length) return new Response(JSON.stringify({ error: 'No usable content.' }), { status: 400, headers: cors });

    const hasPastQuestions = usable.some(c => c.type === 'exam_past_questions');
    const hasSingleStudyNote = false; // study guides handled above, never reach here

    const allExtractions = usable
      .map(c => `=== ${c.type?.toUpperCase()?.replace(/_/g, ' ') ?? 'CONTRIBUTION'}: ${c.title} ===\n${c.text}`)
      .join('\n\n' + '='.repeat(60) + '\n\n')
      .slice(0, isIncremental ? 40_000 : 120_000);

    // All IDs that will be in the final note
    const allIncludedIds = isIncremental
      ? [...new Set([...existingContribIds, ...usable.map(c => c.id)])]
      : usable.map(c => c.id);

    // ── Stream response ───────────────────────────────────────────────────────
    const stream = new ReadableStream({
      async start(controller) {
        try {
          let deltaNote = '';

          // For incremental: first send a header event so client can show progress
          if (isIncremental) {
            // Incremental mode: client already has existingNote — just stream the delta tokens
          }

          // Stream Gemini tokens
          for await (const token of streamSynthesis(ALL_KEYS, courseCode, courseTitle, courseDescription || '', allExtractions, isIncremental, hasPastQuestions, hasSingleStudyNote)) {
            deltaNote += token;
            controller.enqueue(sse({ type: 'token', text: token }));
          }

          if (!deltaNote.trim()) throw new Error('Gemini returned an empty note');

          const generatedAt = new Date().toISOString();
          const displayDate = new Date(generatedAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' });

          // Build the final note to save
          let finalNote: string;
          if (isIncremental && existingNote.trim()) {
            const separator = SECTION_SEPARATOR(displayDate, usable.map(c => c.title));
            finalNote = existingNote + separator + deltaNote;
          } else {
            finalNote = deltaNote;
          }

          // Save to DB with included IDs
          const { error: saveErr } = await sb.from('study_notes').upsert(
            {
              course_id: courseId,
              content: finalNote,
              generated_at: generatedAt,
              updated_at: generatedAt,
              included_contribution_ids: allIncludedIds,
            },
            { onConflict: 'course_id' }
          );
          if (saveErr) console.error('[gen-note] save error:', saveErr.message);

          // Extract topics from the full note
          const topicsExtracted = finalNote.length > 100
            ? await extractTopics(ALL_KEYS, courseId, finalNote, generatedAt, sb)
            : false;

          controller.enqueue(sse({
            type: 'done',
            generatedAt,
            topicsExtracted,
            warnings,
            includedContribIds: allIncludedIds,
            // finalNote intentionally omitted — client reconstructs it from streamed tokens // only send back for incremental (client needs full note)
          }));
        } catch (e) {
          console.error('[gen-note] stream error:', e);
          try { controller.enqueue(sse({ type: 'error', message: (e as Error).message })); } catch { /* ignore */ }
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
    });

  } catch (e) {
    console.error('[gen-note] fatal:', e);
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500, headers: cors });
  }
});
