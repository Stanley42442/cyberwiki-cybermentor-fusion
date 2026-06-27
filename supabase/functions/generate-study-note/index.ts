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
function findSplitPoint(content: string, target?: number): number {
  const mid = target ?? Math.floor(content.length / 2);
  const after = content.slice(mid);
  const boundary = after.search(
    /\n={20,}\n|(?:\n|^)(?:Chapter|CHAPTER)\s+\d+|\n\d+\.\s+[A-Z]/
  );
  if (boundary !== -1 && boundary < content.length * 0.35) {
    return mid + boundary;
  }
  const paraBreak = after.indexOf('\n\n');
  return paraBreak !== -1 ? mid + paraBreak : mid;
}

// ── API key pool ──────────────────────────────────────────────────────────────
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
          continue;
        }
        if (!r.ok) {
          console.error(`[gen-note] ${modelId} HTTP ${r.status} on key …${key.slice(-4)}`);
          break;
        }
        if (!r.body) break;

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
          if (yielded) return;
        } finally {
          reader.releaseLock();
        }
      } catch (e) {
        if (isRateLimit(e)) {
          console.warn(`[gen-note] ${modelId} rate-limit exception on key …${key.slice(-4)}, trying next key`);
          continue;
        }
        console.error(`[gen-note] ${modelId} threw on key …${key.slice(-4)}:`, (e as Error).message);
        break;
      }
    }
  }
  throw new Error('streamOneCall: all models and keys exhausted');
}

// ── Gemini streaming ──────────────────────────────────────────────────────────
// ── Document content pre-processor ───────────────────────────────────────────
// Word documents store code inside single-column tables. When extracted to
// markdown, table cells lose all internal newlines — the entire code block
// becomes one flat line: | import pandas as pd df = ... |
// This function detects those cells, identifies them as code, and reconstructs
// properly fenced blocks with line breaks restored.

// ── Language detection + statement splitters ─────────────────────────────────
// Detects which language a flat code line is written in, then splits it into
// proper newline-separated statements. Covers the languages most common in
// UNIPORT cybersecurity courses: Python, Bash, SQL, JavaScript/TypeScript, C.

type CodeLang = 'python' | 'bash' | 'sql' | 'javascript' | 'c';

interface LangProfile {
  lang: CodeLang;
  markers: RegExp[];     // patterns that, if matched, score for this language
  threshold: number;     // minimum marker hits required
}

const LANG_PROFILES: LangProfile[] = [
  {
    lang: 'python',
    markers: [
      /\bimport\s/,
      /\bfrom\s+\w+\s+import\b/,
      /\bpd\.|\bnp\.|\bplt\./,
      /\b(?:sklearn|IsolationForest|MongoClient|shinyApp|DataFrame|Series|torch|tensorflow|keras|requests|flask|django)\b/,
      /\bdef\s+\w+\s*\(/,
      /\bprint\s*\(/,
      /\bwith\s+open\s*\(/,
      /\b(?:True|False|None)\b/,
      /:\s*$|:\s+#/,                              // Python block endings
    ],
    threshold: 2,
  },
  {
    lang: 'bash',
    markers: [
      /^#!\/(?:bin|usr)\/(?:bash|sh|env)\b/,
      /\b(?:echo|sudo|chmod|chown|grep|awk|sed|curl|wget|ssh|nmap|netcat|nc|iptables|ufw|apt-get|apt|yum|dnf|systemctl|service)\b/,
      /\$\{?[A-Z_][A-Z0-9_]*\}?/,              // $VAR or ${VAR}
      /\|\s*(?:grep|awk|sed|sort|uniq|xargs|tee)/,
      /&&|\|\||>>|2>&1|2>\/dev\/null/,
      /\.\//,                                     // ./script.sh
      /\b(?:chmod|chown)\s+[0-7]{3,4}/,
    ],
    threshold: 2,
  },
  {
    lang: 'sql',
    markers: [
      /\b(?:SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE)\b/i,
      /\b(?:FROM|WHERE|JOIN|LEFT JOIN|INNER JOIN|GROUP BY|ORDER BY|HAVING|LIMIT)\b/i,
      /\b(?:TABLE|DATABASE|INDEX|VIEW|TRIGGER|PROCEDURE|FUNCTION)\b/i,
      /\b(?:PRIMARY KEY|FOREIGN KEY|NOT NULL|UNIQUE|DEFAULT|AUTO_INCREMENT)\b/i,
      /;\s*(?:[A-Z]|$)/,                          // semicolon-terminated statements
    ],
    threshold: 2,
  },
  {
    lang: 'javascript',
    markers: [
      /\b(?:const|let|var)\s+\w+\s*=/,
      /\b(?:function|async function|=>)\b/,
      /\brequire\s*\(|\bimport\s+.*\bfrom\b/,
      /\b(?:console\.log|document\.getElementById|addEventListener|fetch\s*\()\b/,
      /\b(?:module\.exports|export default|export const)\b/,
      /\.then\s*\(|\.catch\s*\(|await\s/,
      /===|!==|\?\?|\?\./, // JS-specific operators
    ],
    threshold: 2,
  },
  {
    lang: 'c',
    markers: [
      /#include\s*<[a-z_]+\.h>/,
      /\bint\s+main\s*\(/,
      /\b(?:printf|scanf|malloc|free|strcpy|strcat|memset|memcpy)\s*\(/,
      /\b(?:char\s*\*|int\s*\*|void\s*\*)/,
      /->|\*\w+\s*=|&\w+/,                    // pointer ops
      /\bstruct\s+\w+/,
    ],
    threshold: 2,
  },
];

/** Detect the most likely programming language of a flat code line. */
function detectLanguage(line: string): CodeLang | null {
  let best: CodeLang | null = null;
  let bestScore = 0;
  for (const profile of LANG_PROFILES) {
    const score = profile.markers.filter(re => re.test(line)).length;
    if (score >= profile.threshold && score > bestScore) {
      best = profile.lang;
      bestScore = score;
    }
  }
  return best;
}

/** Split a flat Python code string into newline-separated statements. */
function splitPythonStatements(flat: string): string {
  const statementStarters = [
    /^import\s/,
    /^from\s/,
    /^#/,
    /^(?:if\s|elif\s|else:|for\s|while\s|try:|except[\s:]|finally:|with\s|def\s|class\s|return\s|raise\s|yield\s|pass\b|break\b|continue\b)/,
    /^(?:print|plt|display)\s*[\.(]/,
    /^[a-zA-Z_]\w*(?:\[[^\]]*\])?\s*=(?![=>])/,
  ];

  const roughLines = flat.split(/\s{2,}/);
  const result: string[] = [];

  for (const rough of roughLines) {
    const trimmed = rough.trim();
    if (!trimmed) continue;

    const subLines: string[] = [];
    let current = '';
    const tokens = trimmed.split(' ');

    for (let ti = 0; ti < tokens.length; ti++) {
      const tok = tokens[ti];
      const remaining = tokens.slice(ti).join(' ');
      let isStarter = statementStarters.some(re => re.test(remaining));

      if (isStarter) {
        if (tok === 'import') {
          const cur = current.split(/\s+/);
          const hasFrom = cur.includes('from');
          const alreadyImported = cur.includes('import');
          if (hasFrom && !alreadyImported) isStarter = false;
        }
        if (isStarter && /^[a-zA-Z_]\w*(?:\[[^\]]*\])?\s*=/.test(remaining)) {
          const parenDepth = (current.match(/\(/g) ?? []).length - (current.match(/\)/g) ?? []).length;
          if (parenDepth > 0) isStarter = false;
        }
      }

      if (isStarter && current.trim()) {
        subLines.push(current.trim());
        current = tok;
      } else {
        current += (current ? ' ' : '') + tok;
      }
    }
    if (current.trim()) subLines.push(current.trim());
    result.push(...subLines);
  }

  return result.join('\n').trim();
}

/** Split a flat Bash script into newline-separated commands. */
function splitBashStatements(flat: string): string {
  // Bash statements end at: ; && || | (pipe to next command) newline
  // Split on semicolons and logical operators that aren't inside quotes
  return flat
    .split(/(?<=\S)\s*(?:;|&&|\|\|)\s*(?=\S)/)
    .map(s => s.trim())
    .filter(Boolean)
    .join('\n');
}

/** Split flat SQL into individual statements (semicolon-terminated). */
function splitSqlStatements(flat: string): string {
  return flat
    .split(/;\s*/)
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => s + ';')
    .join('\n');
}

/** Split flat JS/TS into statements. Uses semicolons and brace boundaries. */
function splitJsStatements(flat: string): string {
  // Split on ; that are not inside strings (rough heuristic)
  const starters = /(?:^|(?<=[;{}]))\s*(?:const|let|var|function|async|if|for|while|return|class|import|export|console|\/\/)/g;
  // Simpler: split on semicolons then rejoin multi-line constructs
  return flat
    .split(/;(?=\s*(?:const|let|var|function|async|if|for|while|return|class|import|export|console|\w))/)
    .map(s => s.trim())
    .filter(Boolean)
    .map((s, i, arr) => (i < arr.length - 1 ? s + ';' : s))
    .join('\n');
}

/** Split flat C code on semicolons and brace blocks. */
function splitCStatements(flat: string): string {
  return flat
    .split(/;\s*/)
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => s + ';')
    .join('\n');
}

/** Dispatch to the correct splitter based on detected language. */
function splitStatements(flat: string, lang: CodeLang): string {
  switch (lang) {
    case 'python':     return splitPythonStatements(flat);
    case 'bash':       return splitBashStatements(flat);
    case 'sql':        return splitSqlStatements(flat);
    case 'javascript': return splitJsStatements(flat);
    case 'c':          return splitCStatements(flat);
  }
}

// ── Flat-code pass ────────────────────────────────────────────────────────────
// Handles contributions typed/pasted as plain text where the docx extractor
// never ran. Code appears as very long lines with the title concatenated
// directly onto the first statement (e.g. "Exercise 2: ...Trafficfrom sklearn…").
function preprocessFlatCodeLines(text: string): string {
  return text
    .split('\n')
    .map(line => {
      const trimmed = line.trim();
      if (trimmed.length < 80) return line;          // short lines are prose

      const lang = detectLanguage(trimmed);
      if (!lang) return line;                        // no language detected — leave as-is

      // Split prose title from code body at first code keyword boundary
      let title = '', code = trimmed;
      const TITLE_SPLIT: Record<CodeLang, RegExp> = {
        python:     /(?:import\s|from\s+\w|def\s+\w|class\s+\w)/,
        bash:       /(?:#!\/|\bsudo\b|\becho\b|\bnmap\b|\bchmod\b|\bcurl\b|\bwget\b)/,
        sql:        /\b(?:SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER)\b/i,
        javascript: /\b(?:const|let|var|function|import|require)\b/,
        c:          /(?:#include|\bint\s+main|\bvoid\b)/,
      };
      const splitRe = TITLE_SPLIT[lang];
      const codeStart = trimmed.search(splitRe);
      if (codeStart > 0) {
        title = trimmed.slice(0, codeStart).trim();
        code  = trimmed.slice(codeStart);
      }

      const reconstructed = splitStatements(code, lang);
      const titleLine = title ? `**${title}**\n` : '';
      return `${titleLine}\`\`\`${lang}\n${reconstructed}\n\`\`\``;
    })
    .join('\n');
}

function preprocessDocumentContent(content: string): string {
  // Normalise Windows line endings from Word documents
  const normalised = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Pass 1 — pipe-table code blocks (mammoth docx extraction of Word tables)
  // Uses the shared language detection + dispatch system — not Python-only.
  const tableCodePattern = /^\|[ \t]*(.+?)[ \t]*\|[ \t]*\n\|[ \t]*[-: ]+[ \t]*\|/gm;
  const pass1 = normalised.replace(tableCodePattern, (match, cellContent) => {
    const text = cellContent.trim();
    if (text.length < 20) return match;              // too short to be code

    const lang = detectLanguage(text);
    if (!lang) return match;                          // not recognised as code

    const TITLE_SPLIT: Record<CodeLang, RegExp> = {
      python:     /(?:import\s|from\s+\w|def\s+\w|class\s+\w)/,
      bash:       /(?:#!\/|\bsudo\b|\becho\b|\bnmap\b|\bchmod\b|\bcurl\b|\bwget\b)/,
      sql:        /\b(?:SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER)\b/i,
      javascript: /\b(?:const|let|var|function|import|require)\b/,
      c:          /(?:#include|\bint\s+main|\bvoid\b)/,
    };
    let title = '', code = text;
    const splitRe = TITLE_SPLIT[lang];
    const codeStart = text.search(splitRe);
    if (codeStart > 0) {
      title = text.slice(0, codeStart).trim();
      code  = text.slice(codeStart);
    }

    const reconstructed = splitStatements(code, lang);
    const titleLine = title ? `\n**${title}**\n` : '';
    return `${titleLine}\`\`\`${lang}\n${reconstructed}\n\`\`\``;
  });

  // Pass 2 — flat inline code blocks (plain-text / manual contributions)
  return preprocessFlatCodeLines(pass1);
}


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
7. Math & Equations: the website renders real LaTeX math via KaTeX, so write every formula, equation, or piece of mathematical notation wrapped in dollar signs. Inline math goes between single dollar signs: $O(n^2)$, $x_i$, $2^{32}$. A standalone formula gets its own line in double dollar signs:
   $$\\text{Value} = (-1)^{\\text{sign}} \\times (1 + \\text{Mantissa}) \\times 2^{\\text{Exponent} - \\text{Bias}}$$
   Use real LaTeX commands (\\frac, \\sum, \\sqrt, subscripts, superscripts, Greek letters), not Unicode approximations or plain-text shorthand outside dollar signs. WRONG: "O(n^2)" or "the sum of x_i from i=1 to n" as bare text. RIGHT: "$O(n^2)$" and "$\\sum_{i=1}^{n} x_i$". This is the one exception to rule 6 — dollar-sign math delimiters are not markdown decoration, they are required for the equation to render at all instead of showing as raw symbols.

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

// ── Prompt builder ─────────────────────────────────────────────────────────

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
  const MAX_PASSES = 5;
  const CHARS_PER_PASS = 24_000;

  const parts: string[] = [];
  let remaining = allExtractions;
  while (remaining.length > 0 && parts.length < MAX_PASSES - 1) {
    if (remaining.length <= CHARS_PER_PASS * 1.4) break;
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
          break;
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
function extractHeadings(note: string): string {
  const lines = note.split('\n');
  const headings: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.length < 3) continue;
    if (
      /^[A-Z][A-Z0-9\s\-\/:(),]{8,}$/.test(t) ||
      /^\d+\.\d*\s+[A-Z]/.test(t) ||
      /^(?:CHAPTER|Chapter)\s+\d+/i.test(t) ||
      /^EXAM TIP/i.test(t)
    ) {
      headings.push(t);
    }
  }
  return headings.join('\n').slice(0, 4000);
}

async function extractTopics(keys: string[], courseId: string, note: string, generatedAt: string, sb: ReturnType<typeof createClient>): Promise<boolean> {
  try {
    const structure = extractHeadings(note);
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
    // Delete-then-insert (not upsert) so stale topics from prior runs are fully
    // replaced. Upsert only fires onConflict when the slug matches exactly —
    // if the model rephrases a topic name across runs the slug changes, the old
    // row stays, and duplicates accumulate. This mirrors extract-topics/index.ts.
    const PLACEHOLDER_NAMES = new Set(['topic name', 'topic', 'untitled', '<real topic title>']);
    const PLACEHOLDER_SLUGS = new Set(['topic-name', 'topic', 'untitled', 'real-topic-slug']);
    const validTopics = topics.filter(t => {
      const n = (t.name ?? '').trim().toLowerCase();
      const s = (t.slug ?? '').trim().toLowerCase();
      return n.length > 2 && !PLACEHOLDER_NAMES.has(n) && !PLACEHOLDER_SLUGS.has(s);
    });
    if (!validTopics.length) {
      console.warn('[gen-note] extractTopics: all parsed topics were placeholder values, skipping write');
      return false;
    }
    await sb.from('course_topics').delete().eq('course_id', courseId);
    const { error } = await sb.from('course_topics').insert(
      validTopics.map(t => ({ course_id: courseId, name: t.name?.trim() || 'Topic', slug: t.slug?.trim() || slugify(t.name || 'topic'), description: t.description?.trim() || null, topic_order: t.order || 0, source_section: t.source_section?.trim() || null, extracted_at: generatedAt }))
    );
    if (error) console.error('[gen-note] extractTopics insert error:', error.message);
    return !error;
  } catch (e) {
    console.error('[gen-note] extractTopics failed:', (e as Error).message);
    return false;
  }
}

// ── Embed-and-chunk trigger ─────────────────────────────────────────────────
// Replaces the old fire-and-forget pattern (fetch().catch(console.error)) which
// silently swallowed failures with no trace anywhere a human would see it.
// This version: retries once on failure, and ALWAYS persists the outcome onto
// study_notes so a failed/never-completed embedding is visible via a normal
// query (or, eventually, an Admin Dashboard indicator) instead of only living
// in edge function logs that expire and that nobody is paged on.
async function triggerEmbedAndChunk(courseId: string, sb: ReturnType<typeof createClient>): Promise<void> {
  const callOnce = async (): Promise<{ ok: true; chunksEmbedded: number } | { ok: false; error: string }> => {
    try {
      const r = await fetch(
        `${Deno.env.get('SUPABASE_URL')}/functions/v1/embed-and-chunk`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
          },
          body: JSON.stringify({ courseId }),
        }
      );
      if (!r.ok) {
        const text = await r.text();
        return { ok: false, error: `HTTP ${r.status}: ${text.slice(0, 500)}` };
      }
      const json = await r.json() as { chunksEmbedded?: number };
      return { ok: true, chunksEmbedded: json.chunksEmbedded ?? 0 };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };

  let result = await callOnce();
  if (!result.ok) {
    console.warn('[gen-note] embed-and-chunk first attempt failed, retrying once:', result.error);
    await new Promise(res => setTimeout(res, 3000));
    result = await callOnce();
  }

  if (result.ok) {
    console.log('[gen-note] embed-and-chunk succeeded for', courseId, '—', result.chunksEmbedded, 'chunks');
    const { error } = await sb.from('study_notes').update({
      embedding_status: 'success',
      embedding_error: null,
      embedding_chunk_count: result.chunksEmbedded,
      embedding_updated_at: new Date().toISOString(),
    }).eq('course_id', courseId);
    if (error) console.error('[gen-note] failed to persist embedding success status:', error.message);
  } else {
    console.error('[gen-note] embed-and-chunk failed after retry for', courseId, '—', result.error);
    const { error } = await sb.from('study_notes').update({
      embedding_status: 'failed',
      embedding_error: result.error.slice(0, 1000),
      embedding_updated_at: new Date().toISOString(),
    }).eq('course_id', courseId);
    if (error) console.error('[gen-note] failed to persist embedding failure status:', error.message);
  }
}

// ── SSE helper ────────────────────────────────────────────────────────────────
const enc = new TextEncoder();
const sse = (data: unknown) => enc.encode(`data: ${JSON.stringify(data)}\n\n`);

const SECTION_SEPARATOR = (date: string, titles: string[]) =>
  `\n\n${'═'.repeat(72)}\nSUPPLEMENTARY CONTENT — Updated ${date}\nNew material from: ${titles.join(', ')}\n${'═'.repeat(72)}\n\n`;

// ── Main handler ──────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const ALL_KEYS = parseGeminiKeys();
    if (!ALL_KEYS.length) return new Response(JSON.stringify({ error: 'No Gemini API keys configured' }), { status: 500, headers: cors });
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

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

    const studyGuides = !isIncremental
      ? contribs
          .filter(c => (c.contribution_type as string) === 'study_note')
          .sort((a, b) => ((a.title as string) ?? '').localeCompare((b.title as string) ?? ''))
      : [];

    const nonStudyGuideContribs = contribs.filter(
      c => (c.contribution_type as string) !== 'study_note'
    );

    if (studyGuides.length > 0) {
      const directContent = studyGuides
        .map(c => {
          const rawExt = (c.raw_extractions as string)?.trim();
          const cont   = (c.content as string)?.trim();
          // Only trust raw_extractions when the extraction pipeline completed
          const useRaw = rawExt && (c.extraction_status as string) === 'complete';
          return (useRaw ? rawExt : cont) || cont || rawExt || '';
        })
        .filter(Boolean)
        .join('\n\n' + '═'.repeat(72) + '\n\n');

      if (directContent.trim()) {
        const generatedAt = new Date().toISOString();
        const studyGuideIds = studyGuides.map(c => c.id as string);

        let finalContent = preprocessDocumentContent(directContent);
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
          for await (const token of streamOneCall(ALL_KEYS, `You are a world-class academic textbook author. Write a short SUPPLEMENTARY CONTENT section covering ONLY the material in the sources below that is NOT already covered by the main study guide. Use the same heading format: ALL-CAPS chapter/section headings, no markdown. End with a KEY POINTS SUMMARY.`, supplementText, 8192)) {
            supplement += token;
          }
          if (supplement.trim()) {
            const displayDate = new Date(generatedAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' });
            finalContent = finalContent + '\n\n' + '═'.repeat(72) + `\nSUPPLEMENTARY CONTENT — ${displayDate}\n` + '═'.repeat(72) + '\n\n' + supplement.trim();
          }
        }

        const allIds = [...studyGuideIds, ...nonGuideUsable.map(c => c.id as string)];
        const { error: saveErr } = await sb.from('study_notes').upsert(
          { course_id: courseId, content: finalContent, generated_at: generatedAt, included_contribution_ids: allIds },
          { onConflict: 'course_id' }
        );
        if (saveErr) console.error('[gen-note] save error:', saveErr.message);

        const extractPromise = extractTopics(ALL_KEYS, courseId, finalContent, generatedAt, sb)
          .catch(e => console.error('[gen-note] background extractTopics failed:', (e as Error).message));
        try { (EdgeRuntime as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(extractPromise); } catch { /* not available in all runtimes */ }

        // ── Trigger embed-and-chunk in background after every note save ────────
        // Marks pending immediately so a query mid-flight reads 'pending', not a stale
        // prior status, then resolves to success/failed once triggerEmbedAndChunk finishes.
        await sb.from('study_notes').update({ embedding_status: 'pending', embedding_error: null }).eq('course_id', courseId);
        const embedPromise = triggerEmbedAndChunk(courseId, sb);
        try { (EdgeRuntime as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(embedPromise); } catch { /* not all runtimes support waitUntil */ }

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
    const hasSingleStudyNote = false;

    const allExtractions = usable
      .map(c => `=== ${c.type?.toUpperCase()?.replace(/_/g, ' ') ?? 'CONTRIBUTION'}: ${c.title} ===\n${c.text}`)
      .join('\n\n' + '='.repeat(60) + '\n\n')
      .slice(0, isIncremental ? 40_000 : 120_000);

    const allIncludedIds = isIncremental
      ? [...new Set([...existingContribIds, ...usable.map(c => c.id)])]
      : usable.map(c => c.id);

    const stream = new ReadableStream({
      async start(controller) {
        try {
          let deltaNote = '';

          for await (const token of streamSynthesis(ALL_KEYS, courseCode, courseTitle, courseDescription || '', allExtractions, isIncremental, hasPastQuestions, hasSingleStudyNote)) {
            deltaNote += token;
            controller.enqueue(sse({ type: 'token', text: token }));
          }

          if (!deltaNote.trim()) throw new Error('Gemini returned an empty note');

          const generatedAt = new Date().toISOString();
          const displayDate = new Date(generatedAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' });

          let finalNote: string;
          if (isIncremental && existingNote.trim()) {
            const separator = SECTION_SEPARATOR(displayDate, usable.map(c => c.title));
            finalNote = existingNote + separator + deltaNote;
          } else {
            finalNote = deltaNote;
          }

          const { error: saveErr } = await sb.from('study_notes').upsert(
            {
              course_id: courseId,
              content: finalNote,
              generated_at: generatedAt,
              included_contribution_ids: allIncludedIds,
            },
            { onConflict: 'course_id' }
          );
          if (saveErr) console.error('[gen-note] save error:', saveErr.message);

          const topicsExtracted = finalNote.length > 100
            ? await extractTopics(ALL_KEYS, courseId, finalNote, generatedAt, sb)
            : false;

          // Trigger chunk embedding in background (non-blocking), now with persisted status
          await sb.from('study_notes').update({ embedding_status: 'pending', embedding_error: null }).eq('course_id', courseId);
          const embedP = triggerEmbedAndChunk(courseId, sb);
          try { (EdgeRuntime as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(embedP); } catch { /* ok */ }

          controller.enqueue(sse({
            type: 'done',
            generatedAt,
            topicsExtracted,
            warnings,
            includedContribIds: allIncludedIds,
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
