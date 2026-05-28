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
// Detects AI output patterns and wraps them in blockquotes with a CALLOUT marker
// so the blockquote renderer can style them as cards.
const CALLOUT_PATTERNS: { pattern: RegExp; type: string }[] = [
  { pattern: /^🔍?\s*Logic Check\s*:/i,     type: 'logic-check'    },
  { pattern: /^⚠️\s*Common Mistake\s*:/i,    type: 'common-mistake' },
  { pattern: /^📝\s*Exam Tip\s*:/i,          type: 'exam-tip'       },
  { pattern: /^💡\s*Hint\s*:/i,              type: 'hint'           },
  { pattern: /^✅\s*Correct/i,               type: 'correct'        },
  { pattern: /^🔥/,                          type: 'excellent'      },
];

function preprocessCallouts(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const match = CALLOUT_PATTERNS.find(({ pattern }) => pattern.test(line.trim()));
    if (match) {
      const block: string[] = [line];
      i++;
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !CALLOUT_PATTERNS.some(({ pattern }) => pattern.test(lines[i].trim()))
      ) {
        block.push(lines[i]);
        i++;
      }
      out.push(`> [CALLOUT:${match.type}] ${block.join(' ')}`);
    } else {
      out.push(line);
      i++;
    }
  }
  return out.join('\n');
}

function preprocess(text: string): string {
  return preprocessCallouts(preprocessLatex(text));
}

// ── Callout card styles ───────────────────────────────────────────────────────
const CALLOUT_STYLES: Record<string, { border: string; bg: string; label: string; labelColor: string }> = {
  'logic-check':    { border: 'border-cyan-400/60',    bg: 'bg-cyan-400/5',    label: '🔍 Logic Check',    labelColor: 'text-cyan-400'    },
  'common-mistake': { border: 'border-amber-400/60',   bg: 'bg-amber-400/5',   label: '⚠️ Common Mistake', labelColor: 'text-amber-400'   },
  'exam-tip':       { border: 'border-violet-400/60',  bg: 'bg-violet-400/5',  label: '📝 Exam Tip',        labelColor: 'text-violet-400'  },
  'hint':           { border: 'border-sky-400/60',     bg: 'bg-sky-400/5',     label: '💡 Hint',            labelColor: 'text-sky-400'     },
  'correct':        { border: 'border-emerald-400/60', bg: 'bg-emerald-400/5', label: '✅ Correct',          labelColor: 'text-emerald-400' },
  'excellent':      { border: 'border-orange-400/60',  bg: 'bg-orange-400/5',  label: '🔥',                 labelColor: 'text-orange-400'  },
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
    const calloutMatch = raw.match(/^\[CALLOUT:([^\]]+)\]\s*/);
    if (calloutMatch) {
      const type = calloutMatch[1];
      const style = CALLOUT_STYLES[type];
      if (style) {
        let body = raw.replace(/^\[CALLOUT:[^\]]+\]\s*/, '');
        for (const { pattern } of CALLOUT_PATTERNS) body = body.replace(pattern, '').trim();
        return (
          <div className={`my-3 rounded-lg border-l-4 ${style.border} ${style.bg} px-4 py-3`}>
            <span className={`text-xs font-bold uppercase tracking-wide ${style.labelColor} block mb-1`}>
              {style.label}
            </span>
            <p className="text-sm leading-relaxed text-foreground/90">{body}</p>
          </div>
        );
      }
    }
    return (
      <blockquote className="border-l-2 border-primary/40 pl-4 my-3 text-muted-foreground italic text-sm">
        {children}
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
