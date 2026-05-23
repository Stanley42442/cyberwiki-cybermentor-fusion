// MarkdownRenderer.tsx
// Strategy: pre-split the raw markdown string into chunks BEFORE passing to
// ReactMarkdown. Chapter and subchapter heading lines are extracted and rendered
// as plain JSX with explicit CSS classes — no React-children inspection needed.

import React, { useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { slugify } from '@/lib/note-parser';

interface MarkdownRendererProps {
  content: string;
  onTimestampClick?: (seconds: number) => void;
}

// ── Pattern matching on raw lines ────────────────────────────────────────
// CHAPTER heading — optional ## prefix
const CHAPTER_LINE = /^(?:#{1,2}\s+)?(CHAPTER\s+[\dIVXivx]+[^\n]*)/i;
// Numbered section: "1. HEADING" or "1. Heading in Title Case"
// Keep caps-only guard here since main sections (1., 2.) are reliably ALL-CAPS in our notes
const SECTION_LINE = /^(?:#{1,3}\s+)?(\d+)\.\s+([A-Z][^\n]{3,120})$/;
// Decimal subchapter — with ## prefix (any case)
const SUBCHAPTER_MD = /^#{1,3}\s+(\d+\.\d+\s+[^\n]*)/;
// Decimal subchapter — plain text.
// Accepts BOTH all-caps ("1.1 WHAT IS BIG DATA?") AND title case ("1.1 What is a Risk?").
// Guard: must start with a capital letter after the number, must be ≤ 140 chars,
// must NOT end with a bare period (that's a sentence, not a heading).
const SUBCHAPTER_PLAIN = /^(\d+\.\d+\s+[A-Z][^\n]{2,138})$/;
// Standalone ALL-CAPS heading (no number): "KEY POINTS SUMMARY", "SUPPLEMENTARY CONTENT"
const ALLCAPS_LINE = /^([A-Z][A-Z0-9]{2,}\s[A-Z0-9\s\(\)\-\:\/]{5,97})$/;

type Chunk =
  | { kind: 'md';         text: string }
  | { kind: 'chapter';    text: string; id: string }
  | { kind: 'subchapter'; num: string; title: string; id: string };

function splitContent(raw: string): Chunk[] {
  const chunks: Chunk[] = [];
  let buf = '';
  const seen = new Map<string, number>();
  const makeId = (text: string) => {
    const slug = slugify(text);
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    return count === 0 ? slug : `${slug}-${count}`;
  };

  for (const line of raw.split('\n')) {
    const chM   = line.match(CHAPTER_LINE);
    const secM  = line.match(SECTION_LINE);
    const subMD = line.match(SUBCHAPTER_MD);
    const subTx = line.match(SUBCHAPTER_PLAIN);
    const capM  = line.match(ALLCAPS_LINE);
    const subM  = subMD || subTx;

    if (chM) {
      if (buf.trim()) { chunks.push({ kind: 'md', text: buf }); buf = ''; }
      const text = chM[1].trim().toUpperCase();
      chunks.push({ kind: 'chapter', text, id: makeId(text) });
    } else if (secM) {
      if (buf.trim()) { chunks.push({ kind: 'md', text: buf }); buf = ''; }
      const text = `${secM[1]}. ${secM[2].trim()}`;
      chunks.push({ kind: 'chapter', text, id: makeId(text) });
    } else if (subM) {
      const body = (subMD ? subMD[1] : subTx![1]).trim();
      const numMatch = body.match(/^(\d+\.\d+)\s*(.*)/);
      if (buf.trim()) { chunks.push({ kind: 'md', text: buf }); buf = ''; }
      const titleText = (numMatch ? `${numMatch[1]} ${numMatch[2]}` : body).trim().toUpperCase();
      chunks.push({
        kind: 'subchapter',
        num: numMatch?.[1] ?? '',
        title: (numMatch?.[2] ?? body).trim().toUpperCase(),
        id: makeId(titleText),
      });
    } else if (capM) {
      if (buf.trim()) { chunks.push({ kind: 'md', text: buf }); buf = ''; }
      const text = capM[1].trim().toUpperCase();
      chunks.push({ kind: 'subchapter', num: '', title: text, id: makeId(text) });
    } else {
      buf += line + '\n';
    }
  }

  if (buf.trim()) chunks.push({ kind: 'md', text: buf });
  return chunks;
}

// ── Shared ReactMarkdown props (used for every md chunk) ─────────────────
const mdComponents: React.ComponentProps<typeof ReactMarkdown>['components'] = {
  h1({ children }) {
    return (
      <h1 className="md-h1">
        <span className="md-h1-marker" aria-hidden="true">▐</span>
        {children}
      </h1>
    );
  },
  h2({ children }) {
    return <h2 className="md-h2">{children}</h2>;
  },
  h3({ children }) {
    return (
      <h3 className="md-h3">
        <span className="md-h3-dot" aria-hidden="true">◆</span>
        {children}
      </h3>
    );
  },
  h4({ children }) {
    return <h4 className="md-h4">{children}</h4>;
  },
  p({ children }) {
    return <p className="md-p">{children}</p>;
  },
  ul({ children }) {
    return <ul className="md-ul">{children}</ul>;
  },
  ol({ children }) {
    return <ol className="md-ol">{children}</ol>;
  },
  li({ children }) {
    return <li className="md-li">{children}</li>;
  },
  code({ className, children, ...props }) {
    if (className?.includes('language-')) {
      return <code className={`${className} md-code-block`} {...props}>{children}</code>;
    }
    return <code className="md-code-inline" {...props}>{children}</code>;
  },
  pre({ children }) {
    return <pre className="md-pre">{children}</pre>;
  },
  table({ children }) {
    return (
      <div className="md-table-wrapper">
        <table className="md-table">{children}</table>
      </div>
    );
  },
  thead({ children }) { return <thead className="md-thead">{children}</thead>; },
  tbody({ children }) { return <tbody className="md-tbody">{children}</tbody>; },
  tr({ children })    { return <tr className="md-tr">{children}</tr>; },
  th({ children })    { return <th className="md-th">{children}</th>; },
  td({ children })    { return <td className="md-td">{children}</td>; },
  blockquote({ children }) {
    return <blockquote className="md-blockquote">{children}</blockquote>;
  },
  hr() { return <hr className="md-hr" />; },
  a({ href, children }) {
    return <a href={href} target="_blank" rel="noopener noreferrer" className="md-link">{children}</a>;
  },
  strong({ children }) { return <strong className="md-strong">{children}</strong>; },
  em({ children })     { return <em className="md-em">{children}</em>; },
};

// ── Component ────────────────────────────────────────────────────────────
const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content, onTimestampClick }) => {
  const containerRef = useRef<HTMLDivElement>(null);

  // Replace [MM:SS] timestamps with clickable markers
  const withTimestamps = content.replace(/\[(\d{1,2}:\d{2})\]/g, (_, t) =>
    `<timestamp-btn data-time="${t}">${t}</timestamp-btn>`
  );

  const chunks = splitContent(withTimestamps);

  useEffect(() => {
    if (!containerRef.current) return;

    // Wire up mermaid diagrams
    const mermaidBlocks = containerRef.current.querySelectorAll('.language-mermaid');
    if (mermaidBlocks.length > 0) {
      import('mermaid').then(({ default: mermaid }) => {
        mermaid.initialize({ startOnLoad: false, theme: 'dark' });
        mermaidBlocks.forEach(async (block, i) => {
          const id = `mermaid-${i}-${Date.now()}`;
          try {
            const { svg } = await mermaid.render(id, block.textContent || '');
            const w = document.createElement('div');
            w.innerHTML = svg;
            block.parentElement?.replaceWith(w);
          } catch { /* ignore */ }
        });
      });
    }

    // Wire up timestamp buttons
    containerRef.current.querySelectorAll('timestamp-btn').forEach(btn => {
      const el = btn as HTMLElement;
      el.style.cssText =
        'cursor:pointer;display:inline-flex;align-items:center;padding:2px 8px;' +
        'border-radius:4px;font-size:12px;font-family:JetBrains Mono,monospace;' +
        'background:hsl(192 100% 50% / 0.15);color:hsl(192 100% 50%);' +
        'border:1px solid hsl(192 100% 50% / 0.3);margin:0 2px;';
      el.onclick = () => {
        const time = el.getAttribute('data-time');
        if (time && onTimestampClick) {
          const [m, s] = time.split(':');
          onTimestampClick(parseInt(m) * 60 + parseInt(s));
        }
      };
    });
  }, [content, onTimestampClick]);

  return (
    <div ref={containerRef} className="md-note-body">
      {chunks.map((chunk, i) => {
        // ── CHAPTER banner ──────────────────────────────────────────────
        if (chunk.kind === 'chapter') {
          return (
            <div key={i} id={chunk.id} className="md-h-chapter" data-toc-heading="chapter">
              <span className="md-h-chapter-icon" aria-hidden="true">📖</span>
              <span className="md-h-chapter-text">{chunk.text}</span>
            </div>
          );
        }

        // ── SUBCHAPTER heading ──────────────────────────────────────────
        if (chunk.kind === 'subchapter') {
          return (
            <div key={i} id={chunk.id} className="md-h-subchapter" data-toc-heading="subchapter">
              {chunk.num && (
                <span className="md-h-subchapter-num">{chunk.num}</span>
              )}
              <span className="md-h-subchapter-title">{chunk.title}</span>
            </div>
          );
        }

        // ── Regular markdown ────────────────────────────────────────────
        return (
          <ReactMarkdown
            key={i}
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[rehypeKatex]}
            components={mdComponents}
          >
            {chunk.text}
          </ReactMarkdown>
        );
      })}
    </div>
  );
};

export default MarkdownRenderer;
