// src/components/SafeMarkdown.tsx
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';

// ── LaTeX math → Unicode preprocessor ────────────────────────────────────────
const LATEX_MAP: [RegExp, string][] = [
  [/\$\\rightarrow\$/g, '→'], [/\$\\leftarrow\$/g, '←'], [/\$\\leftrightarrow\$/g, '↔'],
  [/\$\\Rightarrow\$/g, '⇒'], [/\$\\Leftarrow\$/g, '⇐'], [/\$\\Leftrightarrow\$/g, '⇔'],
  [/\$\\to\$/g, '→'], [/\$\\gets\$/g, '←'],
  [/\$\\leq\$/g, '≤'], [/\$\\geq\$/g, '≥'], [/\$\\neq\$/g, '≠'],
  [/\$\\approx\$/g, '≈'], [/\$\\equiv\$/g, '≡'],
  [/\$\\in\$/g, '∈'], [/\$\\notin\$/g, '∉'], [/\$\\subset\$/g, '⊂'],
  [/\$\\subseteq\$/g, '⊆'], [/\$\\supset\$/g, '⊃'],
  [/\$\\times\$/g, '×'], [/\$\\div\$/g, '÷'], [/\$\\pm\$/g, '±'],
  [/\$\\cup\$/g, '∪'], [/\$\\cap\$/g, '∩'], [/\$\\sum\$/g, '∑'], [/\$\\prod\$/g, '∏'],
  [/\$\\alpha\$/g, 'α'], [/\$\\beta\$/g, 'β'], [/\$\\gamma\$/g, 'γ'],
  [/\$\\delta\$/g, 'δ'], [/\$\\sigma\$/g, 'σ'], [/\$\\pi\$/g, 'π'],
  [/\$\\mu\$/g, 'μ'], [/\$\\lambda\$/g, 'λ'], [/\$\\theta\$/g, 'θ'], [/\$\\omega\$/g, 'ω'],
  [/\$\\infty\$/g, '∞'], [/\$\\forall\$/g, '∀'], [/\$\\exists\$/g, '∃'],
  [/\$\\therefore\$/g, '∴'], [/\$\\because\$/g, '∵'],
  [/\$\\ldots\$/g, '…'], [/\$\\cdots\$/g, '⋯'],
];

function preprocessLatex(text: string): string {
  let out = text;
  for (const [pattern, replacement] of LATEX_MAP) out = out.replace(pattern, replacement);
  out = out.replace(/\$([^$\n]{1,80})\$/g, (_m, inner: string) => inner.replace(/\\/g, ''));
  out = out.replace(/\\\(([^)]{1,80})\\\)/g, (_m, inner: string) => inner.replace(/\\/g, ''));
  return out;
}

// ── Callout block preprocessor ───────────────────────────────────────────────
// Handles TWO formats the AI may output:
//   Format A (emoji-led):    "⚠️ Common Mistake: ..."
//   Format B (tag-led):      "[CALLOUT:common-mistake] ⚠️ Common Mistake: ..."
// Both get converted into a blockquote so the blockquote renderer styles them.
const CALLOUT_PATTERNS: { pattern: RegExp; type: string }[] = [
  { pattern: /^🔍?\s*Logic\s*Check\s*:/i,           type: 'logic-check'            },
  { pattern: /^⚠️?\s*Common\s*Mistake\s*:/i,         type: 'common-mistake'         },
  { pattern: /^📝\s*Exam\s*Tip\s*:/i,                type: 'exam-tip'               },
  { pattern: /^💡\s*Hint\s*:/i,                      type: 'hint'                   },
  { pattern: /^✅\s*Correct/i,                       type: 'correct'                },
  { pattern: /^🔥/,                                  type: 'excellent'              },
  { pattern: /^Professional\s*(expression|way)/i,    type: 'professional-expression'},
];

// Map explicit [CALLOUT:type] tag names the AI may emit to canonical types
const TAG_TYPE_MAP: Record<string, string> = {
  'common-mistake':          'common-mistake',
  'logic-check':             'logic-check',
  'exam-tip':                'exam-tip',
  'hint':                    'hint',
  'correct':                 'correct',
  'excellent':               'excellent',
  'professional-expression': 'professional-expression',
};

function preprocessCallouts(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // ── Format B: line starts with [CALLOUT:type] ─────────────────────────
    const directTag = trimmed.match(/^\[CALLOUT:([^\]]+)\]\s*(.*)/s);
    if (directTag) {
      const rawType = directTag[1].trim();
      const type = TAG_TYPE_MAP[rawType] ?? rawType;
      // Strip any emoji label that follows the tag (e.g. "⚠️ Common Mistake:")
      let body = directTag[2] ?? '';
      for (const { pattern } of CALLOUT_PATTERNS) body = body.replace(pattern, '').trim();
      out.push(`> [CALLOUT:${type}] ${body}`);
      i++;
      continue;
    }

    // ── Format A: line starts with an emoji / keyword ─────────────────────
    const emojiMatch = CALLOUT_PATTERNS.find(({ pattern }) => pattern.test(trimmed));
    if (emojiMatch) {
      const block: string[] = [line];
      i++;
      // Absorb continuation lines (non-empty, not a new callout trigger)
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !CALLOUT_PATTERNS.some(({ pattern }) => pattern.test(lines[i].trim())) &&
        !lines[i].trim().match(/^\[CALLOUT:/)
      ) {
        block.push(lines[i]);
        i++;
      }
      // Strip the trigger prefix from the joined block
      let body = block.join(' ');
      for (const { pattern } of CALLOUT_PATTERNS) body = body.replace(pattern, '').trim();
      out.push(`> [CALLOUT:${emojiMatch.type}] ${body}`);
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

// ── Callout card styles ───────────────────────────────────────────────────────
// Colours match the mockup:
//   logic-check            → blue
//   common-mistake         → red
//   professional-expression → gold / amber (italic)
//   exam-tip               → violet
//   correct / excellent    → green / orange
const CALLOUT_STYLES: Record<string, {
  border: string; bg: string;
  label: string; labelColor: string;
  italic?: boolean;
}> = {
  'logic-check':             { border: 'border-blue-500/60',   bg: 'bg-blue-500/5',   label: 'LOGIC CHECK',         labelColor: 'text-blue-400'  },
  'common-mistake':          { border: 'border-red-500/60',    bg: 'bg-red-500/5',    label: '⚠ COMMON MISTAKE',    labelColor: 'text-red-400'   },
  'professional-expression': { border: 'border-yellow-500/50', bg: 'bg-yellow-500/5', label: 'PROFESSIONAL EXPRESSION', labelColor: 'text-yellow-400', italic: true },
  'exam-tip':                { border: 'border-violet-400/60', bg: 'bg-violet-400/5', label: '📝 EXAM TIP',          labelColor: 'text-violet-400'},
  'hint':                    { border: 'border-sky-400/60',    bg: 'bg-sky-400/5',    label: '💡 HINT',              labelColor: 'text-sky-400'   },
  'correct':                 { border: 'border-emerald-400/60',bg: 'bg-emerald-400/5',label: '✓ CORRECT',            labelColor: 'text-emerald-400'},
  'excellent':               { border: 'border-orange-400/60', bg: 'bg-orange-400/5', label: '🔥 EXCELLENT',         labelColor: 'text-orange-400'},
};

// ── Helper: extract plain text from React children ────────────────────────────
function extractText(node: React.ReactNode): string {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node && typeof node === 'object' && 'props' in (node as object))
    return extractText((node as React.ReactElement).props.children);
  return '';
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

    // ── Styled callout card ───────────────────────────────────────────────
    const calloutMatch = raw.match(/^\[CALLOUT:([^\]]+)\]\s*/);
    if (calloutMatch) {
      const type = calloutMatch[1];
      const style = CALLOUT_STYLES[type];
      if (style) {
        const body = raw.replace(/^\[CALLOUT:[^\]]+\]\s*/, '').trim();
        return (
          <div className={`my-4 rounded-r-lg border-l-4 ${style.border} ${style.bg} px-4 py-3`}>
            <span className={`text-[10px] font-mono font-bold tracking-widest ${style.labelColor} block mb-2`}>
              {style.label}
            </span>
            <p className={`text-sm leading-relaxed text-foreground/90 ${style.italic ? 'italic' : ''}`}>{body}</p>
          </div>
        );
      }
    }

    // ── Default blockquote → gold professional-expression style ───────────
    // Plain > blockquotes in AI output are almost always professional expressions
    return (
      <blockquote className="my-4 rounded-r-lg border-l-4 border-yellow-500/50 bg-yellow-500/5 px-4 py-3">
        <span className="text-[10px] font-mono font-bold tracking-widest text-yellow-400 block mb-2">
          PROFESSIONAL EXPRESSION
        </span>
        <p className="text-sm leading-relaxed text-foreground/90 italic">{extractText(children)}</p>
      </blockquote>
    );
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
