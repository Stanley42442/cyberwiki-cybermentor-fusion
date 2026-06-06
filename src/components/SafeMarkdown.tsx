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

// ── Callout type catalogue ────────────────────────────────────────────────────
const TAG_TYPE_MAP: Record<string, string> = {
  // ── Course tutor ────────────────────────────────────────
  'logic-check':             'logic-check',
  'common-mistake':          'common-mistake',
  'professional-expression': 'professional-expression',
  'exam-tip':                'exam-tip',
  'hint':                    'hint',
  'correct':                 'correct',
  'excellent':               'excellent',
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
  'logic-check':             { border:'border-blue-500/60',    bg:'bg-blue-500/5',    label:'LOGIC CHECK',             labelColor:'text-blue-400'    },
  'common-mistake':          { border:'border-red-500/60',     bg:'bg-red-500/5',     label:'⚠ COMMON MISTAKE',        labelColor:'text-red-400'     },
  'professional-expression': { border:'border-yellow-500/50',  bg:'bg-yellow-500/5',  label:'PROFESSIONAL EXPRESSION', labelColor:'text-yellow-400',  italic:true },
  'exam-tip':                { border:'border-violet-400/60',  bg:'bg-violet-400/5',  label:'📝 EXAM TIP',              labelColor:'text-violet-400'  },
  'hint':                    { border:'border-sky-400/60',     bg:'bg-sky-400/5',     label:'💡 HINT',                  labelColor:'text-sky-400'     },
  'correct':                 { border:'border-emerald-400/60', bg:'bg-emerald-400/5', label:'✓ CORRECT',                labelColor:'text-emerald-400' },
  'excellent':               { border:'border-orange-400/60',  bg:'bg-orange-400/5',  label:'🔥 EXCELLENT',             labelColor:'text-orange-400'  },
  // ── Career tutor callout styles ───────────────────────────────────────────
  // career-check: same visual weight as logic-check (both are Socratic checks)
  'career-check':            { border:'border-blue-500/60',    bg:'bg-blue-500/5',    label:'CAREER CHECK',             labelColor:'text-blue-400'    },
  // rookie-mistake: same red as common-mistake — both flag errors
  'rookie-mistake':          { border:'border-red-500/60',     bg:'bg-red-500/5',     label:'🚫 ROOKIE MISTAKE',        labelColor:'text-red-400'     },
  // interview-intel: violet to distinguish it — unique to career tutor
  'interview-intel':         { border:'border-violet-500/60',  bg:'bg-violet-500/5',  label:'🎯 INTERVIEW INTEL',       labelColor:'text-violet-400'  },
  // portfolio-angle: emerald — growth / achievement framing
  'portfolio-angle':         { border:'border-emerald-500/50', bg:'bg-emerald-500/5', label:'📁 PORTFOLIO ANGLE',       labelColor:'text-emerald-400' },
};

// ── Inline markdown renderer ──────────────────────────────────────────────────
// Used inside CalloutCard bodies so **bold** and *italic* render correctly
// without spinning up a full ReactMarkdown instance per paragraph.
function renderInline(text: string): React.ReactNode {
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

// ── CalloutCard ───────────────────────────────────────────────────────────────
function CalloutCard({ type, body }: { type: string; body: string }) {
  const style = CALLOUT_STYLES[type] ?? CALLOUT_STYLES['professional-expression'];
  const paragraphs = body.split(/\n\n+/).map(p => p.trim()).filter(Boolean);
  return (
    <div className={`my-4 rounded-r-lg border-l-4 ${style.border} ${style.bg} px-4 py-3`}>
      <span className={`text-[10px] font-mono font-bold tracking-widest ${style.labelColor} block mb-2`}>
        {style.label}
      </span>
      {paragraphs.map((para, idx) => (
        <p key={idx} className={`text-sm leading-relaxed text-foreground/90 ${style.italic ? 'italic' : ''} ${idx > 0 ? 'mt-2' : ''}`}>
          {renderInline(para)}
        </p>
      ))}
    </div>
  );
}

// ── Pattern matching ──────────────────────────────────────────────────────────
type PatternEntry = { pattern: RegExp; type: string };

const CALLOUT_PATTERNS: PatternEntry[] = [
  { pattern: /^🔍?\s*Logic\s*Check\s*:/i,                                                         type: 'logic-check'            },
  { pattern: /^Logic\s*Check\s*:/i,                                                               type: 'logic-check'            },
  { pattern: /^⚠️?\s*Common\s*Mistake\s*:/i,                                                      type: 'common-mistake'         },
  { pattern: /^Common\s*Mistake\s*:/i,                                                            type: 'common-mistake'         },
  { pattern: /^📝\s*Exam\s*Tip\s*:/i,                                                             type: 'exam-tip'               },
  { pattern: /^Exam\s*Tip\s*:/i,                                                                  type: 'exam-tip'               },
  { pattern: /^💡\s*Hint\s*:/i,                                                                   type: 'hint'                   },
  { pattern: /^✅\s*Correct/i,                                                                    type: 'correct'                },
  { pattern: /^🔥/,                                                                                type: 'excellent'              },
  { pattern: /^Professional\s*(expression|way)[:\s]/i,                                            type: 'professional-expression'},
  { pattern: /^The professional\s*(expression|way|statement)\s*(for|is|to)/i,                    type: 'professional-expression'},
  { pattern: /^In a professional\s*(context|setting|environment)/i,                               type: 'professional-expression'},
  { pattern: /^In a (technical meeting|board meeting|job interview|meeting)/i,                    type: 'professional-expression'},
  { pattern: /^Professionally[,\s]/i,                                                             type: 'professional-expression'},
  { pattern: /^You would (say|express|state)\s*this\s*(professionally|in)/i,                     type: 'professional-expression'},
  { pattern: /^In (your|a) (professional|technical|security)\s*(context|report|meeting|brief)/i, type: 'professional-expression'},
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
  const stripped = stripMdWrappers(trimmed);
  return (
    CALLOUT_PATTERNS.find(({ pattern }) => pattern.test(trimmed)) ??
    CALLOUT_PATTERNS.find(({ pattern }) => pattern.test(stripped))
  );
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
    result.push({ kind: 'callout', calloutType, body: stripCalloutTrigger(body) });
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
      const isMultiPara = ['logic-check', 'scenario', 'career-check', 'interview-intel'].includes(patternEntry.type);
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
interface Props { content: string; className?: string }

export default function SafeMarkdown({ content, className = '' }: Props) {
  if (content.startsWith('[SESSION SUMMARY')) return null;

  const segments = segmentContent(preprocessLatex(content));

  return (
    <div className={`prose-sm max-w-none ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'callout') {
          return <CalloutCard key={idx} type={seg.calloutType} body={seg.body} />;
        }
        return (
          <ReactMarkdown key={idx} remarkPlugins={[remarkGfm]} components={mdComponents}>
            {seg.content}
          </ReactMarkdown>
        );
      })}
    </div>
  );
}
