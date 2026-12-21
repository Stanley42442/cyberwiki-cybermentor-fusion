// src/components/SafeMarkdown.tsx
//
// Architecture: two-phase render
//   1. segmentContent() splits the raw AI text into alternating plain-text
//      blocks and callout blocks — all at the string level, before any
//      React rendering happens. Paragraph structure is never lost.
//   2. Plain-text segments go through ReactMarkdown.
//      Callout segments are rendered directly as <CalloutCard>.
//
// This eliminates the old "render → extractText → re-render" loop
// that was stripping paragraph breaks from multi-paragraph callouts.

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import type { Components } from 'react-markdown';

// ── LaTeX math rendering ──────────────────────────────────────────────────────
// Real KaTeX rendering via remark-math + rehype-katex inside ReactMarkdown
// (wired into the `<ReactMarkdown>` call below). This replaces the previous
// approach, which stripped backslashes from $...$ content and only mapped a
// hardcoded list of ~30 symbols to Unicode — e.g. $\frac{1}{2}$ rendered as
// the literal text "frac{1}{2}" instead of a fraction. KaTeX understands the
// full LaTeX command set (\frac, \sum, \int, \sqrt, subscripts/superscripts,
// matrices, Greek letters, etc.), not just a fixed lookup table.
//
// renderKatex() below is only used for inline math INSIDE CalloutCard bodies
// (which render through renderInline(), not ReactMarkdown, since callout
// bodies are custom JSX, not markdown trees). Regular text segments get
// math via the ReactMarkdown remarkMath/rehypeKatex pipeline instead.
function renderKatex(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex.trim(), {
      displayMode,
      throwOnError: false,
      output: 'html',
      trust: false,
    });
  } catch {
    return `<code>${latex}</code>`;
  }
}

// Splits text into alternating plain-text / math segments so callout bodies
// (which use renderInline, not ReactMarkdown) can render real KaTeX too.
// Display math ($$...$$) is matched first so it isn't swallowed by the
// inline ($...$) pattern.
type MathSegment =
  | { kind: 'text'; content: string }
  | { kind: 'math'; content: string; display: boolean };

function splitMath(text: string): MathSegment[] {
  if (!text.includes('$')) return [{ kind: 'text', content: text }];

  const matches: { index: number; end: number; display: boolean; content: string }[] = [];

  const displayPattern = /\$\$([\s\S]+?)\$\$/g;
  let m: RegExpExecArray | null;
  while ((m = displayPattern.exec(text)) !== null) {
    matches.push({ index: m.index, end: m.index + m[0].length, display: true, content: m[1] });
  }

  const inlinePattern = /\$([^$\n]+?)\$/g;
  while ((m = inlinePattern.exec(text)) !== null) {
    const overlaps = matches.some(d => m!.index >= d.index && m!.index < d.end);
    if (!overlaps) matches.push({ index: m.index, end: m.index + m[0].length, display: false, content: m[1] });
  }

  matches.sort((a, b) => a.index - b.index);

  const segments: MathSegment[] = [];
  let last = 0;
  for (const match of matches) {
    if (match.index > last) segments.push({ kind: 'text', content: text.slice(last, match.index) });
    segments.push({ kind: 'math', content: match.content, display: match.display });
    last = match.end;
  }
  if (last < text.length) segments.push({ kind: 'text', content: text.slice(last) });

  return segments;
}

// ── Callout type catalogue ────────────────────────────────────────────────────
const TAG_TYPE_MAP: Record<string, string> = {
  // ── Course tutor ────────────────────────────────────────
  'logic-check':             'logic-check',
  'common-mistake':          'common-mistake',
  'professional-expression': 'professional-expression',
  'professional-vocabulary': 'professional-vocabulary',
  'real-world-example':      'real-world-example',
  'nigerian-context':        'nigerian-context',
  'exam-tip':                'exam-tip',
  'hint':                    'hint',
  'correct':                 'correct',
  'excellent':               'excellent',
  'in-simple-terms':         'in-simple-terms',
  'tutor-feedback':          'tutor-feedback',
  // ── Career tutor ────────────────────────────────────────
  'career-check':            'career-check',
  'rookie-mistake':          'rookie-mistake',
  'interview-intel':         'interview-intel',
  'portfolio-angle':         'portfolio-angle',
};

interface CalloutStyle {
  border: string; bg: string;
  label: string; labelColor: string;
  italic?: boolean;
}
const CALLOUT_STYLES: Record<string, CalloutStyle> = {
  'logic-check':             { border:'border-blue-500/60',    bg:'bg-blue-500/5',    label:'🧠 LOGIC CHECK',           labelColor:'text-blue-400'    },
  'common-mistake':          { border:'border-red-500/60',     bg:'bg-red-500/5',     label:'⚠ COMMON MISTAKE',        labelColor:'text-red-400'     },
  'professional-expression': { border:'border-yellow-500/50',  bg:'bg-yellow-500/5',  label:'💼 PROFESSIONAL EXPRESSION', labelColor:'text-yellow-400',  italic:true },
  'professional-vocabulary': { border:'border-indigo-400/60',  bg:'bg-indigo-400/5',  label:'📚 PROFESSIONAL VOCABULARY', labelColor:'text-indigo-400'  },
  'real-world-example':      { border:'border-teal-400/60',    bg:'bg-teal-400/5',    label:'🌍 REAL-WORLD EXAMPLE',      labelColor:'text-teal-400'    },
  'nigerian-context':        { border:'border-pink-400/60',    bg:'bg-pink-400/5',    label:'🇳🇬 NIGERIAN CONTEXT',       labelColor:'text-pink-400'     },
  'exam-tip':                { border:'border-violet-400/60',  bg:'bg-violet-400/5',  label:'📝 EXAM TIP',              labelColor:'text-violet-400'  },
  'hint':                    { border:'border-sky-400/60',     bg:'bg-sky-400/5',     label:'💡 HINT',                  labelColor:'text-sky-400'     },
  'correct':                 { border:'border-emerald-400/60', bg:'bg-emerald-400/5', label:'✓ CORRECT',                labelColor:'text-emerald-400' },
  'excellent':               { border:'border-orange-400/60',  bg:'bg-orange-400/5',  label:'🔥 EXCELLENT',             labelColor:'text-orange-400'  },
  'in-simple-terms':         { border:'border-amber-400/60',   bg:'bg-amber-400/5',   label:'💬 IN SIMPLE TERMS',       labelColor:'text-amber-400'   },
  'tutor-feedback':          { border:'border-primary/50',     bg:'bg-primary/5',     label:'📋 FEEDBACK',              labelColor:'text-primary'     },
  'tutor-feedback:correct':  { border:'border-emerald-400/60', bg:'bg-emerald-400/5', label:'✓ CORRECT',                labelColor:'text-emerald-400' },
  'tutor-feedback:partial':  { border:'border-amber-400/60',   bg:'bg-amber-400/5',   label:'◑ PARTIALLY CORRECT',      labelColor:'text-amber-400'   },
  'tutor-feedback:incorrect':{ border:'border-red-400/60',     bg:'bg-red-400/5',     label:'✗ INCORRECT',              labelColor:'text-red-400'     },
  // ── Career tutor callout styles ───────────────────────────────────────────
  // career-check: same visual weight as logic-check (both are Socratic checks)
  'career-check':            { border:'border-blue-500/60',    bg:'bg-blue-500/5',    label:'🏆 CAREER CHECK',          labelColor:'text-blue-400'    },
  // rookie-mistake: same red as common-mistake — both flag errors
  'rookie-mistake':          { border:'border-red-500/60',     bg:'bg-red-500/5',     label:'🚫 ROOKIE MISTAKE',        labelColor:'text-red-400'     },
  // interview-intel: violet to distinguish it — unique to career tutor
  'interview-intel':         { border:'border-violet-500/60',  bg:'bg-violet-500/5',  label:'🎯 INTERVIEW INTEL',       labelColor:'text-violet-400'  },
  // portfolio-angle: emerald — growth / achievement framing
  'portfolio-angle':         { border:'border-emerald-500/50', bg:'bg-emerald-500/5', label:'📁 PORTFOLIO ANGLE',       labelColor:'text-emerald-400' },
};

// ── Inline markdown renderer ──────────────────────────────────────────────────
// Used inside CalloutCard bodies so **bold**, *italic*, and $math$ render
// correctly without spinning up a full ReactMarkdown instance per paragraph.
function renderBoldItalic(text: string): React.ReactNode {
  const boldParts = text.split(/(\*\*[^*]+\*\*)/);
  return (
    <>
      {boldParts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**')) {
          return <strong key={i} className="text-primary font-semibold">{part.slice(2, -2)}</strong>;
        }
        const italicParts = part.split(/(\*[^*]+\*)/);
        return (
          <React.Fragment key={i}>
            {italicParts.map((ip, j) =>
              ip.startsWith('*') && ip.endsWith('*')
                ? <em key={j}>{ip.slice(1, -1)}</em>
                : ip
            )}
          </React.Fragment>
        );
      })}
    </>
  );
}

function renderInline(text: string): React.ReactNode {
  const mathSegments = splitMath(text);
  return (
    <>
      {mathSegments.map((seg, i) => {
        if (seg.kind === 'math') {
          return (
            <span
              key={i}
              className={seg.display ? 'block my-2 overflow-x-auto' : 'inline'}
              dangerouslySetInnerHTML={{ __html: renderKatex(seg.content, seg.display) }}
            />
          );
        }
        return <React.Fragment key={i}>{renderBoldItalic(seg.content)}</React.Fragment>;
      })}
    </>
  );
}

// ── CalloutCard ───────────────────────────────────────────────────────────────
function CalloutCard({ type, body }: { type: string; body: string }) {
  const style = CALLOUT_STYLES[type] ?? CALLOUT_STYLES['professional-expression'];
  // Some models collapse vocabulary bullets into one paragraph. Split inline
  // "- **Term** — definition" entries so each term remains independently readable.
  const normalizedBody = type === 'professional-vocabulary'
    ? body.replace(/\s+-\s+(?=\*\*)/g, '\n- ')
    : body;
  const paragraphs = normalizedBody.split(/\n\n+/).map(p => p.trim()).filter(Boolean);
  return (
    <div className={`my-4 rounded-r-lg border-l-4 ${style.border} ${style.bg} px-4 py-3`}>
      <span className={`text-[10px] font-mono font-bold tracking-widest ${style.labelColor} block mb-2`}>
        {style.label}
      </span>
      {paragraphs.map((para, idx) => {
        // If every line in this block is a bullet ("- "/"• "/"* ") or numbered
        // ("1. ") item, render a real list so each term/point lands on its own
        // line — a single-newline-separated run of "- Term — def" lines was
        // previously collapsing into one run-on sentence, since browsers
        // ignore bare \n inside a <p> with normal white-space handling.
        const lines = para.split('\n').map(l => l.trim()).filter(Boolean);
        const isBulleted = lines.length > 1 && lines.every(l => /^[-•*]\s+/.test(l));
        const isNumbered = lines.length > 1 && lines.every(l => /^\d+[.)]\s+/.test(l));
        if (isBulleted || isNumbered) {
          const ListTag = isNumbered ? 'ol' : 'ul';
          const listClass = isNumbered ? 'list-decimal' : 'list-disc';
          return (
            <ListTag key={idx} className={`${listClass} pl-5 space-y-1.5 ${idx > 0 ? 'mt-2' : ''}`}>
              {lines.map((line, li) => (
                <li key={li} className={`text-sm leading-relaxed text-foreground/90 ${style.italic ? 'italic' : ''}`}>
                  {renderInline(line.replace(/^([-•*]|\d+[.)])\s+/, ''))}
                </li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={idx} className={`text-sm leading-relaxed text-foreground/90 ${style.italic ? 'italic' : ''} ${idx > 0 ? 'mt-2' : ''}`}>
            {renderInline(para)}
          </p>
        );
      })}
    </div>
  );
}

// ── Pattern matching ──────────────────────────────────────────────────────────
type PatternEntry = { pattern: RegExp; type: string };

const CALLOUT_PATTERNS: PatternEntry[] = [
  // ── Course tutor ─────────────────────────────────────────────────────────
  // Accept headings, bold labels and an emoji. A colon is optional only when the label ends its line,
  // so a sentence that merely starts with "Logic checks..." is not styled as a callout.
  { pattern: /^(?:#{1,6}\s*)?(?:🔍\s*)?(?:\*\*|__)?Logic\s*Check(?:\s*:|(?=(?:\*\*|__)?[ \t]*(?:\r?\n|$)))(?:\*\*|__)?\s*/i, type: 'logic-check' },
  { pattern: /^⚠️?\s*Common\s*Mistake\s*:/i,                                                      type: 'common-mistake'         },
  { pattern: /^Common\s*Mistake\s*:/i,                                                            type: 'common-mistake'         },
  { pattern: /^📝\s*Exam\s*Tip\s*:/i,                                                             type: 'exam-tip'               },
  { pattern: /^Exam\s*Tip\s*:/i,                                                                  type: 'exam-tip'               },
  { pattern: /^💡\s*Hint\s*:/i,                                                                   type: 'hint'                   },
  { pattern: /^Hint\s*:/i,                                                                        type: 'hint'                   },
  { pattern: /^✅\s*Correct/i,                                                                    type: 'correct'                },
  { pattern: /^🔥/,                                                                                type: 'excellent'              },
  { pattern: /^💼\s*Professional\s*(expression|way)[:\s]/iu,                                      type: 'professional-expression'},
  { pattern: /^Professional\s*(expression|way)[:\s]/i,                                           type: 'professional-expression'},
  { pattern: /^The professional\s*(expression|way|statement)\s*(for|is|to)/i,                    type: 'professional-expression'},
  { pattern: /^In a professional\s*(context|setting|environment)/i,                               type: 'professional-expression'},
  { pattern: /^In a (technical meeting|board meeting|job interview|meeting)/i,                    type: 'professional-expression'},
  { pattern: /^Professionally[,\s]/i,                                                             type: 'professional-expression'},
  { pattern: /^You would (say|express|state)\s*this\s*(professionally|in)/i,                     type: 'professional-expression'},
  { pattern: /^In (your|a) (professional|technical|security)\s*(context|report|meeting|brief)/i, type: 'professional-expression'},
  { pattern: /^📚?\s*Professional\s*Vocabulary\s*:/i,                                              type: 'professional-vocabulary'},
  { pattern: /^Professional\s*Vocabulary\s*:/i,                                                   type: 'professional-vocabulary'},
  { pattern: /^🌍?\s*Real-?World\s*Example\s*:/i,                                                  type: 'real-world-example'     },
  { pattern: /^Real-?World\s*Example\s*:/i,                                                       type: 'real-world-example'     },
  { pattern: /^🇳🇬?\s*Nigerian\s*Context\s*:/i,                                                    type: 'nigerian-context'        },
  { pattern: /^Nigerian\s*Context\s*:/i,                                                          type: 'nigerian-context'        },
  // ── In Simple Terms ───────────────────────────────────────────────────────
  { pattern: /^In\s+Simple\s+Terms\s*:/i,                                                        type: 'in-simple-terms'  },
  { pattern: /^💬?\s*In\s+Simple\s+Terms\s*:/i,                                                  type: 'in-simple-terms'  },
  // ── Tutor feedback (verdict-first logic/career check responses) ───────────
  { pattern: /^Correct\.\s/i,                                                                    type: 'tutor-feedback'   },
  { pattern: /^Correct!\s/i,                                                                     type: 'tutor-feedback'   },
  { pattern: /^Correct\s*—/i,                                                                    type: 'tutor-feedback'   },
  { pattern: /^Correct\s*[–—]/i,                                                                 type: 'tutor-feedback'   },
  { pattern: /^Partially\s+correct/i,                                                            type: 'tutor-feedback'   },
  { pattern: /^That['']s\s+(not\s+quite|incorrect|wrong)/i,                                     type: 'tutor-feedback'   },
  { pattern: /^Not\s+quite\s+(right|correct)/i,                                                  type: 'tutor-feedback'   },
  { pattern: /^Not\s+quite\.\s/i,                                                                type: 'tutor-feedback'   },
  { pattern: /^Incorrect\.\s/i,                                                                  type: 'tutor-feedback'   },
  { pattern: /^Incorrect\s*[–—]/i,                                                               type: 'tutor-feedback'   },
  { pattern: /^Close[,!.]\s/i,                                                                   type: 'tutor-feedback'   },
  { pattern: /^Almost[,!.]\s/i,                                                                  type: 'tutor-feedback'   },
  { pattern: /^Well\s+done[,!.]/i,                                                               type: 'tutor-feedback'   },
  { pattern: /^Exactly[,!.]\s/i,                                                                 type: 'tutor-feedback'   },
  { pattern: /^You['']ve\s+(got\s+it|identified|nailed|correctly)/i,                            type: 'tutor-feedback'   },
  { pattern: /^You\s+(are\s+correct|got\s+it\s+right|identified\s+the\s+right)/i,               type: 'tutor-feedback'   },
  // ── Career tutor patterns ─────────────────────────────────────────────────
  { pattern: /^Career\s*Check\s*:/i,                                                             type: 'career-check'     },
  { pattern: /^🎯?\s*Interview\s*Intel\s*:/i,                                                   type: 'interview-intel'  },
  { pattern: /^Interview\s*Intel\s*:/i,                                                          type: 'interview-intel'  },
  { pattern: /^🚫?\s*Rookie\s*Mistake\s*:/i,                                                    type: 'rookie-mistake'   },
  { pattern: /^Rookie\s*Mistake\s*:/i,                                                           type: 'rookie-mistake'   },
  { pattern: /^📁?\s*Portfolio\s*(Angle|Journal|Note)\s*:/i,                                    type: 'portfolio-angle'  },
  { pattern: /^Portfolio\s*(Angle|Journal|Note)\s*:/i,                                           type: 'portfolio-angle'  },
];

function stripMdWrappers(s: string): string {
  return s.replace(/^\*{1,3}(.*?)\*{1,3}$/, '$1').replace(/^_{1,3}(.*?)_{1,3}$/, '$1');
}

function matchCalloutPattern(line: string): PatternEntry | undefined {
  const trimmed = line.trim();

  // Build a small set of progressively-normalised variants to try in order.
  // This handles the common ways the model decorates callout labels:
  //   "### Logic Check:"        — heading prefix
  //   "**Logic Check**:"        — bold with colon outside the closing **
  //   "**Logic Check:**"        — bold with colon inside  (handled by stripMdWrappers)
  //   "### **Logic Check:**"    — heading + bold
  //   "**Hint:**" / "Hint:"     — hint with or without emoji

  // Strip heading prefix (## / ### / ####)
  const noHeading = trimmed.replace(/^#{1,4}\s+/, '');

  // Strip trailing-colon-after-bold: "**Foo**:" → "Foo:"
  // This is different from "**Foo:**" (colon inside) which stripMdWrappers already handles.
  function stripBoldTrailingColon(s: string): string {
    return s.replace(/^\*{1,3}(.*?)\*{1,3}(\s*:)/, '$1$2');
  }

  const variants = [
    trimmed,
    stripMdWrappers(trimmed),
    noHeading,
    stripMdWrappers(noHeading),
    stripBoldTrailingColon(trimmed),
    stripBoldTrailingColon(noHeading),
    stripMdWrappers(stripBoldTrailingColon(noHeading)),
  ];

  for (const v of variants) {
    const m = CALLOUT_PATTERNS.find(({ pattern }) => pattern.test(v));
    if (m) return m;
  }
  return undefined;
}

// Strip the callout trigger keyword from the beginning of the captured body,
// plus any connector phrase ("you would say:", ", this is expressed as:", etc.)
// and any leading punctuation. Does NOT strip italic-wrapped bodies.
function stripCalloutTrigger(text: string): string {
  let out = text;

  // Remove pattern triggers — these are short keyword phrases, not the body
  for (const { pattern } of CALLOUT_PATTERNS) out = out.replace(pattern, '').trim();

  // Remove bold or italic wrappers ONLY if they are short trigger-like phrases
  // (< 50 chars). This prevents stripping an italic-wrapped full quote body.
  out = out.replace(/^\*{1,3}([^*]{1,50})\*{1,3}\s*:?\s*(?=\S)/, '').trim();

  // Remove connector phrases left after trigger keyword removal
  out = out.replace(
    /^[,\s]*(you\s+would\s+(say|express|state|describe|write|phrase)\s*(this\s*(as|professionally|in|to|is))?|this\s+(is|would\s+be)\s+(expressed|stated|said|described|phrased)\s*(as)?|is\s+to\s+say)[:\s,]*/i,
    ''
  ).trim();

  // Remove remaining leading punctuation remnants
  out = out.replace(/^[,:\-–—\s]+/, '').trim();

  return out;
}

// ── Segment types ─────────────────────────────────────────────────────────────
type TextSegment    = { kind: 'text';    content: string };
type CalloutSegment = { kind: 'callout'; calloutType: string; body: string };
type Segment        = TextSegment | CalloutSegment;

// ── segmentContent ────────────────────────────────────────────────────────────
// Walks raw text line-by-line, emitting TextSegment / CalloutSegment objects.
// Never touches React — paragraph structure is fully preserved.
function segmentContent(text: string): Segment[] {
  const lines  = text.split('\n');
  const result: Segment[] = [];
  let textBuf: string[] = [];
  let i = 0;

  const flushText = () => {
    const content = textBuf.join('\n').trim();
    if (content) result.push({ kind: 'text', content });
    textBuf = [];
  };

  const pushCallout = (calloutType: string, body: string) => {
    flushText();
    // For tutor-feedback, resolve the verdict from the RAW body before stripping,
    // and encode it as a subtype so CalloutCard can pick the right colour/label.
    let finalType = calloutType;
    if (calloutType === 'tutor-feedback') {
      const first = body.trim().slice(0, 80).toLowerCase();
      if (/^correct[.!\s—–]|^exactly[.!\s]|^well done|^you'?ve got it|^you are correct|^you got it right/.test(first)) {
        finalType = 'tutor-feedback:correct';
      } else if (/^partially correct|^close[,!.\s]|^almost[,!.\s]/.test(first)) {
        finalType = 'tutor-feedback:partial';
      } else if (/^incorrect|^not quite|^that'?s not quite|^that'?s incorrect|^that'?s wrong/.test(first)) {
        finalType = 'tutor-feedback:incorrect';
      }
    }
    result.push({ kind: 'callout', calloutType: finalType, body: stripCalloutTrigger(body) });
  };

  while (i < lines.length) {
    const raw     = lines[i];
    const trimmed = raw.trim();

    // 1. Explicit [CALLOUT:type] tag
    const directTag = trimmed.match(/^\[CALLOUT:([^\]]+)\]\s*(.*)/s);
    if (directTag) {
      const type = TAG_TYPE_MAP[directTag[1].trim()] ?? directTag[1].trim();
      pushCallout(type, (directTag[2] ?? '').trim());
      i++;
      continue;
    }

    // 2. Markdown blockquote > [CALLOUT:type] (preprocessor output)
    const bqTag = trimmed.match(/^>\s*\[CALLOUT:([^\]]+)\]\s*(.*)/s);
    if (bqTag) {
      const type = TAG_TYPE_MAP[bqTag[1].trim()] ?? bqTag[1].trim();
      const bodyLines: string[] = [(bqTag[2] ?? '').trim()];
      i++;
      while (i < lines.length) {
        const nt = lines[i].trim();
        if (!nt.startsWith('>') || nt.match(/^>\s*\[CALLOUT:/)) break;
        bodyLines.push(nt.replace(/^>\s?/, ''));
        i++;
      }
      pushCallout(type, bodyLines.join('\n').trim());
      continue;
    }

    // 3. Plain markdown blockquote > (professional expression fallback)
    if (trimmed.startsWith('>') && !trimmed.match(/^>\s*\[CALLOUT:/)) {
      const bodyLines: string[] = [trimmed.replace(/^>\s?/, '')];
      i++;
      while (i < lines.length) {
        const nt = lines[i].trim();
        if (!nt.startsWith('>') || nt.match(/^>\s*\[CALLOUT:/)) break;
        bodyLines.push(nt.replace(/^>\s?/, ''));
        i++;
      }
      const fullBody = bodyLines.join('\n').trim();
      const matched  = matchCalloutPattern(fullBody);
      pushCallout(matched?.type ?? 'professional-expression', fullBody);
      continue;
    }

    // 4. Emoji / keyword-led callout
    const patternEntry = matchCalloutPattern(trimmed);
    if (patternEntry) {
      const blockLines: string[] = [raw];
      i++;
      const isMultiPara = ['logic-check', 'scenario', 'career-check', 'interview-intel', 'common-mistake', 'rookie-mistake', 'hint', 'exam-tip', 'professional-expression', 'professional-vocabulary', 'real-world-example', 'nigerian-context', 'in-simple-terms', 'tutor-feedback', 'tutor-feedback:correct', 'tutor-feedback:partial', 'tutor-feedback:incorrect'].includes(patternEntry.type);
      let blankRun = 0;
      while (i < lines.length) {
        const nt = lines[i].trim();
        if (matchCalloutPattern(nt) || nt.match(/^\[CALLOUT:/)) break;
        if (/^#{1,4}\s/.test(nt)) break;
        if (!isMultiPara && nt === '') break;
        if (nt === '') {
          blankRun++;
          if (blankRun > 1) break;
          blockLines.push(lines[i]);
        } else {
          blankRun = 0;
          blockLines.push(lines[i]);
        }
        i++;
      }
      pushCallout(patternEntry.type, blockLines.join('\n').trim());
      continue;
    }

    // 5. Regular text
    textBuf.push(raw);
    i++;
  }

  flushText();
  return result;
}

// ── Syntax highlighter ───────────────────────────────────────────────────────
// Lightweight token-based highlighter. No external dependency.
// Handles Python, JS/TS, SQL, Bash, and falls back gracefully for anything else.

const KEYWORDS: Record<string, Set<string>> = {
  python: new Set([
    'def','class','import','from','return','if','elif','else','for','while',
    'in','not','and','or','True','False','None','try','except','finally',
    'with','as','yield','lambda','pass','break','continue','raise','del',
    'global','nonlocal','assert','is','print',
  ]),
  javascript: new Set([
    'const','let','var','function','return','if','else','for','while','do',
    'class','import','export','default','new','this','typeof','instanceof',
    'async','await','try','catch','finally','throw','null','undefined',
    'true','false','switch','case','break','continue','of','in',
  ]),
  typescript: new Set([
    'const','let','var','function','return','if','else','for','while','do',
    'class','import','export','default','new','this','typeof','instanceof',
    'async','await','try','catch','finally','throw','null','undefined',
    'true','false','switch','case','break','continue','of','in',
    'interface','type','enum','extends','implements','abstract',
    'readonly','public','private','protected','declare','namespace',
  ]),
  sql: new Set([
    'SELECT','FROM','WHERE','JOIN','LEFT','RIGHT','INNER','OUTER','CROSS',
    'ON','GROUP','ORDER','BY','HAVING','INSERT','INTO','UPDATE','DELETE',
    'CREATE','TABLE','INDEX','DROP','ALTER','ADD','COLUMN','AS','AND',
    'OR','NOT','IN','IS','NULL','LIKE','LIMIT','OFFSET','DISTINCT',
    'COUNT','SUM','AVG','MAX','MIN','SET','VALUES','PRIMARY','KEY',
    'FOREIGN','REFERENCES','UNIQUE','DEFAULT',
  ]),
  bash: new Set([
    'if','then','else','elif','fi','for','while','do','done','case','esac',
    'function','return','exit','echo','export','source','cd','ls','mkdir',
    'rm','cp','mv','cat','grep','sed','awk','chmod','sudo','curl','git',
  ]),
};
KEYWORDS['jsx']  = KEYWORDS['javascript'];
KEYWORDS['tsx']  = KEYWORDS['typescript'];
KEYWORDS['sh']   = KEYWORDS['bash'];
KEYWORDS['shell']= KEYWORDS['bash'];

// Token types and their colours (dark-theme optimised)
type TokType = 'comment'|'string'|'keyword'|'number'|'function'|'plain';
const TOK_STYLE: Record<TokType, string> = {
  comment:  '#6db36d',   // muted green  — clearly secondary, easy to read
  string:   '#d4a96a',   // warm amber   — warm contrast against navy
  keyword:  '#5cc8e0',   // soft cyan    — near primary, distinctive
  number:   '#e07070',   // soft red     — stands out without screaming
  function: '#c792ea',   // soft purple  — decorative, not overused
  plain:    '#b8c8d8',   // light slate  — readable default
};

// Tokenise a single line into [tokenType, text] pairs
function tokeniseLine(line: string, lang: string): Array<[TokType, string]> {
  const kws = KEYWORDS[lang] ?? new Set<string>();
  const tokens: Array<[TokType, string]> = [];

  // Detect full-line or end-of-line comment prefixes per language
  const commentStart =
    (lang === 'python' || lang === 'bash' || lang === 'sh' || lang === 'shell') ? '#'
    : (lang === 'sql')                                                            ? '--'
    : (lang === 'javascript' || lang === 'typescript' || lang === 'jsx' || lang === 'tsx') ? '//'
    : null;

  let i = 0;
  while (i < line.length) {
    // 1. Comment: rest of line
    if (commentStart && line.startsWith(commentStart, i)) {
      tokens.push(['comment', line.slice(i)]);
      break;
    }

    // 2. String literal: single or double quoted (no multiline)
    if (line[i] === '"' || line[i] === "'") {
      const q = line[i];
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') { j += 2; continue; }
        if (line[j] === q)    { j++;    break;     }
        j++;
      }
      tokens.push(['string', line.slice(i, j)]);
      i = j;
      continue;
    }

    // 3. Number
    if (/[0-9]/.test(line[i]) && (i === 0 || /\W/.test(line[i - 1]))) {
      let j = i;
      while (j < line.length && /[0-9._xXa-fA-F]/.test(line[j])) j++;
      tokens.push(['number', line.slice(i, j)]);
      i = j;
      continue;
    }

    // 4. Word — check if keyword or function call
    if (/[a-zA-Z_$]/.test(line[i])) {
      let j = i;
      while (j < line.length && /[\w$]/.test(line[j])) j++;
      const word = line.slice(i, j);
      // Keyword match (SQL: case-insensitive)
      const isKw = kws.has(word) || (lang === 'sql' && kws.has(word.toUpperCase()));
      // Function call: word immediately followed by (
      const isFn = !isKw && line[j] === '(';
      tokens.push([isKw ? 'keyword' : isFn ? 'function' : 'plain', word]);
      i = j;
      continue;
    }

    // 5. Plain character
    const last = tokens[tokens.length - 1];
    if (last && last[0] === 'plain') {
      last[1] += line[i];
    } else {
      tokens.push(['plain', line[i]]);
    }
    i++;
  }

  return tokens;
}

function HighlightedCode({ code, lang }: { code: string; lang: string }) {
  const lines = code.replace(/\n$/, '').split('\n');
  return (
    <>
      {lines.map((line, li) => (
        <span key={li} style={{ display: 'block' }}>
          {tokeniseLine(line, lang).map(([type, text], ti) => (
            <span key={ti} style={{ color: TOK_STYLE[type] }}>{text}</span>
          ))}
          {li < lines.length - 1 ? '\n' : null}
        </span>
      ))}
    </>
  );
}

// ── ReactMarkdown component styles ───────────────────────────────────────────
const mdComponents: Components = {
  h1:     ({ children }) => <h1 className="text-xl font-bold text-foreground mt-5 mb-3">{children}</h1>,
  h2:     ({ children }) => <h2 className="text-lg font-bold text-primary mt-5 mb-2">{children}</h2>,
  h3:     ({ children }) => <h3 className="text-base font-semibold text-primary/80 mt-4 mb-2">{children}</h3>,
  p:      ({ children }) => <p className="my-2 leading-7 text-sm">{children}</p>,
  strong: ({ children }) => <strong className="text-primary font-semibold">{children}</strong>,
  em:     ({ children }) => <em className="text-foreground/75 italic">{children}</em>,
  ul:     ({ children }) => <ul className="my-2 space-y-1 list-disc pl-5">{children}</ul>,
  ol:     ({ children }) => <ol className="my-2 space-y-1 list-decimal pl-5">{children}</ol>,
  li:     ({ children }) => <li className="text-foreground/85 text-sm leading-relaxed">{children}</li>,
  code: ({ children, className }) => {
    const raw = String(children ?? '');
    const hasLang   = className?.startsWith('language-');
    // Treat as a display block if it has a language tag OR if the content
    // spans multiple lines (i.e. the AI used ``` without a language specifier).
    // This prevents unlanguaged fenced blocks from hitting the inline renderer
    // and rendering as a blue-tinted wall of monospace prose.
    const isBlock   = hasLang || raw.includes('\n');
    if (isBlock) {
      const lang = hasLang
        ? (className ?? '').replace('language-', '').toLowerCase()
        : '';
      return (
        <pre className="bg-black/40 border border-border rounded-lg p-4 my-3 overflow-x-auto">
          <code className="font-mono text-sm leading-relaxed">
            {lang
              ? <HighlightedCode code={raw} lang={lang} />
              : <span style={{ color: TOK_STYLE.plain }}>{raw}</span>}
          </code>
        </pre>
      );
    }
    return (
      <code className="bg-primary/10 border border-primary/20 rounded px-1.5 py-0.5 font-mono text-xs text-primary/90">
        {children}
      </code>
    );
  },
  pre:        ({ children }) => <>{children}</>,
  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-yellow-500/50 bg-yellow-500/5 pl-4 py-2 my-3 italic text-foreground/80 text-sm">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="border-border my-4" />,
  a: ({ href, children }) => (
    <a
      href={href?.startsWith('http') ? href : undefined}
      target="_blank" rel="noopener noreferrer"
      className="text-primary underline hover:text-primary/80 transition-colors"
    >
      {children}
    </a>
  ),
  table:  ({ children }) => (
    <div className="overflow-x-auto my-3">
      <table className="w-full text-sm border-collapse border border-border">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border border-border px-3 py-2 bg-secondary font-semibold text-foreground text-left">{children}</th>,
  td: ({ children }) => <td className="border border-border px-3 py-2 text-foreground/80">{children}</td>,
};

// ── Export ────────────────────────────────────────────────────────────────────
interface Props { content: string; className?: string; forceCalloutType?: string }

export default function SafeMarkdown({ content, className = '', forceCalloutType }: Props) {
  if (content.startsWith('[SESSION SUMMARY')) return null;
  if (forceCalloutType) return <div className={`prose-sm max-w-none ${className}`}><CalloutCard type={forceCalloutType} body={content} /></div>;

  const segments = segmentContent(content);

  return (
    <div className={`prose-sm max-w-none ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'callout') {
          return <CalloutCard key={idx} type={seg.calloutType} body={seg.body} />;
        }
        return (
          <ReactMarkdown
            key={idx}
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[rehypeKatex]}
            components={mdComponents}
          >
            {seg.content}
          </ReactMarkdown>
        );
      })}
    </div>
  );
}
