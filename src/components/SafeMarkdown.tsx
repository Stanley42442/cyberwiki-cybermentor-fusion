// src/components/SafeMarkdown.tsx
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';

// ── LaTeX math → Unicode preprocessor ────────────────────────────────────────
const LATEX_MAP: [RegExp, string][] = [
  [/\$\\rightarrow\$/g,'→'],[/\$\\leftarrow\$/g,'←'],[/\$\\leftrightarrow\$/g,'↔'],
  [/\$\\Rightarrow\$/g,'⇒'],[/\$\\Leftarrow\$/g,'⇐'],[/\$\\Leftrightarrow\$/g,'⇔'],
  [/\$\\to\$/g,'→'],[/\$\\gets\$/g,'←'],
  [/\$\\leq\$/g,'≤'],[/\$\\geq\$/g,'≥'],[/\$\\neq\$/g,'≠'],
  [/\$\\approx\$/g,'≈'],[/\$\\equiv\$/g,'≡'],
  [/\$\\in\$/g,'∈'],[/\$\\notin\$/g,'∉'],[/\$\\subset\$/g,'⊂'],
  [/\$\\subseteq\$/g,'⊆'],[/\$\\supset\$/g,'⊃'],
  [/\$\\times\$/g,'×'],[/\$\\div\$/g,'÷'],[/\$\\pm\$/g,'±'],
  [/\$\\cup\$/g,'∪'],[/\$\\cap\$/g,'∩'],[/\$\\sum\$/g,'∑'],[/\$\\prod\$/g,'∏'],
  [/\$\\alpha\$/g,'α'],[/\$\\beta\$/g,'β'],[/\$\\gamma\$/g,'γ'],
  [/\$\\delta\$/g,'δ'],[/\$\\sigma\$/g,'σ'],[/\$\\pi\$/g,'π'],
  [/\$\\mu\$/g,'μ'],[/\$\\lambda\$/g,'λ'],[/\$\\theta\$/g,'θ'],[/\$\\omega\$/g,'ω'],
  [/\$\\infty\$/g,'∞'],[/\$\\forall\$/g,'∀'],[/\$\\exists\$/g,'∃'],
  [/\$\\therefore\$/g,'∴'],[/\$\\because\$/g,'∵'],
  [/\$\\ldots\$/g,'…'],[/\$\\cdots\$/g,'⋯'],
];
function preprocessLatex(text: string): string {
  let out = text;
  for (const [p, r] of LATEX_MAP) out = out.replace(p, r);
  out = out.replace(/\$([^$\n]{1,80})\$/g, (_m, i: string) => i.replace(/\\/g, ''));
  out = out.replace(/\\\(([^)]{1,80})\\\)/g, (_m, i: string) => i.replace(/\\/g, ''));
  return out;
}

// ── Callout type map & styles ─────────────────────────────────────────────────
// Maps all tag names (from AI output) to canonical type keys
const TAG_TYPE_MAP: Record<string, string> = {
  'logic-check':             'logic-check',
  'common-mistake':          'common-mistake',
  'professional-expression': 'professional-expression',
  'exam-tip':                'exam-tip',
  'hint':                    'hint',
  'correct':                 'correct',
  'excellent':               'excellent',
};

interface CalloutStyle {
  border: string; bg: string;
  label: string; labelColor: string;
  italic?: boolean;
}
const CALLOUT_STYLES: Record<string, CalloutStyle> = {
  'logic-check':             { border:'border-blue-500/60',   bg:'bg-blue-500/5',   label:'LOGIC CHECK',              labelColor:'text-blue-400'   },
  'common-mistake':          { border:'border-red-500/60',    bg:'bg-red-500/5',    label:'⚠ COMMON MISTAKE',         labelColor:'text-red-400'    },
  'professional-expression': { border:'border-yellow-500/50', bg:'bg-yellow-500/5', label:'PROFESSIONAL EXPRESSION',  labelColor:'text-yellow-400', italic:true },
  'exam-tip':                { border:'border-violet-400/60', bg:'bg-violet-400/5', label:'📝 EXAM TIP',               labelColor:'text-violet-400' },
  'hint':                    { border:'border-sky-400/60',    bg:'bg-sky-400/5',    label:'💡 HINT',                   labelColor:'text-sky-400'    },
  'correct':                 { border:'border-emerald-400/60',bg:'bg-emerald-400/5',label:'✓ CORRECT',                 labelColor:'text-emerald-400'},
  'excellent':               { border:'border-orange-400/60', bg:'bg-orange-400/5', label:'🔥 EXCELLENT',              labelColor:'text-orange-400' },
};

// ── Render a single callout card ──────────────────────────────────────────────
function CalloutCard({ type, body }: { type: string; body: string }) {
  const style = CALLOUT_STYLES[type] ?? CALLOUT_STYLES['professional-expression'];
  // Split body on double-newlines to preserve multi-paragraph content (Logic Check)
  const paragraphs = body.split(/\n\n+/).map(p => p.trim()).filter(Boolean);
  return (
    <div className={`my-4 rounded-r-lg border-l-4 ${style.border} ${style.bg} px-4 py-3`}>
      <span className={`text-[10px] font-mono font-bold tracking-widest ${style.labelColor} block mb-2`}>
        {style.label}
      </span>
      {paragraphs.map((para, idx) => (
        <p key={idx} className={`text-sm leading-relaxed text-foreground/90 ${style.italic ? 'italic' : ''} ${idx > 0 ? 'mt-2' : ''}`}>
          {para}
        </p>
      ))}
    </div>
  );
}

// Emit a callout block, prefixing EVERY line with '>' so that multi-paragraph
// bodies (Logic Check scenarios that span several paragraphs) stay inside the
// blockquote and are not ejected as plain text by the markdown parser.
function emitCalloutBlock(type: string, body: string): string {
  const firstLine = body.split('\n')[0] ?? '';
  const restLines = body.split('\n').slice(1);
  const lines: string[] = [`> [CALLOUT:${type}] ${firstLine}`];
  for (const line of restLines) {
    // Blank lines inside the blockquote must still carry '>' to stay inside
    lines.push(line.trim() === '' ? '>' : `> ${line}`);
  }
  return lines.join('\n');
}
// Converts ALL callout signals in the raw AI text into `> [CALLOUT:type] body`
// blockquote lines that the blockquote renderer then splits and styles.
//
// Handles:
//   • [CALLOUT:type] text…          (explicit tag — any indentation)
//   • ⚠️ Common Mistake: text…      (emoji-led)
//   • **Logic Check:** text…        (bold-wrapped — AI sometimes does this)
//   • Logic Check: text…            (plain — no emoji, no bold)
//   • Professional expression: text… (plain keyword)
//   • > text…                       (markdown blockquote → professional expression)

// Strip markdown bold/italic wrappers so patterns can match the plain keyword
function stripMdWrappers(s: string): string {
  return s.replace(/^\*{1,3}(.*?)\*{1,3}$/, '$1').replace(/^_{1,3}(.*?)_{1,3}$/, '$1');
}

type PatternEntry = { pattern: RegExp; type: string };
const CALLOUT_PATTERNS: PatternEntry[] = [
  { pattern: /^🔍?\s*Logic\s*Check\s*:/i,             type: 'logic-check'            },
  { pattern: /^Logic\s*Check\s*:/i,                   type: 'logic-check'            },
  { pattern: /^⚠️?\s*Common\s*Mistake\s*:/i,           type: 'common-mistake'         },
  { pattern: /^Common\s*Mistake\s*:/i,                type: 'common-mistake'         },
  { pattern: /^📝\s*Exam\s*Tip\s*:/i,                 type: 'exam-tip'               },
  { pattern: /^Exam\s*Tip\s*:/i,                      type: 'exam-tip'               },
  { pattern: /^💡\s*Hint\s*:/i,                       type: 'hint'                   },
  { pattern: /^✅\s*Correct/i,                        type: 'correct'                },
  { pattern: /^🔥/,                                   type: 'excellent'              },
  { pattern: /^Professional\s*(expression|way)[:\s]/i,                        type: 'professional-expression'},
  { pattern: /^The professional\s*(expression|way|statement)\s*(for|is|to)/i, type: 'professional-expression'},
  { pattern: /^In a professional\s*(context|setting|environment)/i,           type: 'professional-expression'},
  { pattern: /^In a (technical meeting|board meeting|job interview|meeting)/i, type: 'professional-expression'},
  { pattern: /^Professionally[,\s]/i,                                         type: 'professional-expression'},
  { pattern: /^You would (say|express|state)\s*this\s*(professionally|in)/i,  type: 'professional-expression'},
  { pattern: /^In (your|a) (professional|technical|security)\s*(context|report|meeting|brief)/i, type: 'professional-expression'},
];

function matchCalloutPattern(line: string): PatternEntry | undefined {
  const trimmed = line.trim();
  const stripped = stripMdWrappers(trimmed);
  return (
    CALLOUT_PATTERNS.find(({ pattern }) => pattern.test(trimmed)) ??
    CALLOUT_PATTERNS.find(({ pattern }) => pattern.test(stripped))
  );
}

function stripCalloutTrigger(text: string, patterns: PatternEntry[]): string {
  let out = text;
  for (const { pattern } of patterns) out = out.replace(pattern, '').trim();
  // Strip bold wrappers that might wrap the trigger keyword
  out = out.replace(/^\*{1,3}[^*]+\*{1,3}\s*:?\s*/, '').trim();
  // Strip connector phrases left behind after the trigger keyword is removed.
  // e.g. "In a professional context" → strips → ", you would say:" → strips → body
  out = out.replace(
    /^[,\s]*(you\s+would\s+(say|express|state|describe|write|phrase)\s*(this\s*(as|professionally|in|to|is))?|this\s+(is|would\s+be)\s+(expressed|stated|said|described|phrased)\s*(as)?|is\s+to\s+say)[:\s,]*/i,
    ''
  ).trim();
  // Finally strip any leading punctuation remnants (colon, comma, dash) left over
  out = out.replace(/^[,:\-–—\s]+/, '').trim();
  return out;
}

function preprocessCallouts(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // ── Explicit [CALLOUT:type] tag (any leading whitespace) ──────────────
    const directTag = trimmed.match(/^\[CALLOUT:([^\]]+)\]\s*(.*)/s);
    if (directTag) {
      const type = TAG_TYPE_MAP[directTag[1].trim()] ?? directTag[1].trim();
      let body = (directTag[2] ?? '').trim();
      // Strip any emoji/keyword prefix that follows the tag
      body = stripCalloutTrigger(body, CALLOUT_PATTERNS);
      out.push(emitCalloutBlock(type, body));
      i++;
      continue;
    }

    // ── Emoji/keyword-led callout ─────────────────────────────────────────
    const patternEntry = matchCalloutPattern(trimmed);
    if (patternEntry) {
      const block: string[] = [line];
      i++;
      // For logic-check and scenario types, absorb through blank lines too —
      // they often span multiple paragraphs (scenario, follow-up question etc.)
      const isMultiPara = ['logic-check', 'scenario'].includes(patternEntry.type);
      let blankCount = 0;
      while (i < lines.length) {
        const nextTrimmed = lines[i].trim();
        // Stop at a new callout trigger
        if (matchCalloutPattern(nextTrimmed) || nextTrimmed.match(/^\[CALLOUT:/)) break;
        // Stop at a markdown heading
        if (/^#{1,3}\s/.test(nextTrimmed)) break;
        // For single-para callouts, stop at the first blank line
        if (!isMultiPara && nextTrimmed === '') break;
        // For multi-para callouts, allow up to 2 consecutive blanks before stopping
        if (nextTrimmed === '') {
          blankCount++;
          if (blankCount > 1) break;
          block.push(lines[i]);
        } else {
          blankCount = 0;
          block.push(lines[i]);
        }
        i++;
      }
      let body = block.join('\n').trim();
      body = stripCalloutTrigger(body, CALLOUT_PATTERNS);
      out.push(emitCalloutBlock(patternEntry.type, body));
      continue;
    }

    out.push(line);
    i++;
  }
  return out.join('\n');
}

function preprocess(text: string): string {
  return preprocessCallouts(preprocessLatex(text));
}

// ── Extract plain text from React children ────────────────────────────────────
function extractText(node: React.ReactNode): string {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node && typeof node === 'object' && 'props' in (node as object))
    return extractText((node as React.ReactElement).props.children);
  return '';
}

// ── Split a blockquote's raw text into individual callout segments ────────────
// Handles the case where ReactMarkdown merges adjacent blockquotes into one.
// e.g. "> [CALLOUT:A] body A\n> [CALLOUT:B] body B" → two separate cards.
interface Segment { type: string | null; body: string }

function splitBlockquoteSegments(raw: string): Segment[] {
  // Split on every [CALLOUT:type] marker
  const parts = raw.split(/(\[CALLOUT:[^\]]+\])/);
  const segments: Segment[] = [];
  let pendingType: string | null = null;

  for (const part of parts) {
    const tagMatch = part.match(/^\[CALLOUT:([^\]]+)\]$/);
    if (tagMatch) {
      // If there was a pending non-tag segment before, emit it
      pendingType = TAG_TYPE_MAP[tagMatch[1].trim()] ?? tagMatch[1].trim();
    } else {
      const body = part.trim();
      if (body) {
        segments.push({ type: pendingType, body });
      }
      pendingType = null;
    }
  }
  return segments;
}

// ── ReactMarkdown component map ───────────────────────────────────────────────
const components: Components = {
  h1: ({ children }) => <h1 className="text-xl font-bold text-foreground mt-5 mb-3">{children}</h1>,
  h2: ({ children }) => <h2 className="text-lg font-bold text-primary mt-5 mb-2">{children}</h2>,
  h3: ({ children }) => <h3 className="text-base font-semibold text-primary/80 mt-4 mb-2">{children}</h3>,
  p:  ({ children }) => <p className="my-2 leading-7 text-sm">{children}</p>,
  strong: ({ children }) => <strong className="text-primary font-semibold">{children}</strong>,
  em: ({ children }) => <em className="text-foreground/75 italic">{children}</em>,
  ul: ({ children }) => <ul className="my-2 space-y-1 list-disc pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 space-y-1 list-decimal pl-5">{children}</ol>,
  li: ({ children }) => <li className="text-foreground/85 text-sm leading-relaxed">{children}</li>,
  code: ({ children, className }) => {
    const isBlock = className?.startsWith('language-');
    if (isBlock) return (
      <pre className="bg-black/40 border border-border rounded-lg p-4 my-3 overflow-x-auto">
        <code className="font-mono text-sm text-primary/90 leading-relaxed">{children}</code>
      </pre>
    );
    return (
      <code className="bg-primary/10 border border-primary/20 rounded px-1.5 py-0.5 font-mono text-xs text-primary/90">
        {children}
      </code>
    );
  },
  pre: ({ children }) => <>{children}</>,

  blockquote: ({ children }) => {
    const raw = extractText(children);

    // Split into segments — handles ReactMarkdown merging adjacent blockquotes
    const segments = splitBlockquoteSegments(raw);

    if (segments.length === 0) return null;

    // Multiple segments OR single segment with an explicit CALLOUT type
    if (segments.length > 1 || segments[0].type !== null) {
      return (
        <div className="space-y-0">
          {segments.map((seg, idx) => {
            const type = seg.type ?? 'professional-expression';
            return <CalloutCard key={idx} type={type} body={seg.body} />;
          })}
        </div>
      );
    }

    // Single segment with no explicit type → plain professional expression
    return <CalloutCard type="professional-expression" body={segments[0].body} />;
  },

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
  table: ({ children }) => (
    <div className="overflow-x-auto my-3">
      <table className="w-full text-sm border-collapse border border-border">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border border-border px-3 py-2 bg-secondary font-semibold text-foreground text-left">{children}</th>,
  td: ({ children }) => <td className="border border-border px-3 py-2 text-foreground/80">{children}</td>,
};

// ── Export ────────────────────────────────────────────────────────────────────
interface Props { content: string; className?: string; }

export default function SafeMarkdown({ content, className = '' }: Props) {
  if (content.startsWith('[SESSION SUMMARY')) return null;
  return (
    <div className={`prose-sm max-w-none ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {preprocess(content)}
      </ReactMarkdown>
    </div>
  );
}
