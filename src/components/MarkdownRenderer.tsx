// src/components/MarkdownRenderer.tsx
// Renders markdown content with:
//   - GitHub Flavoured Markdown (tables, strikethrough, etc.)
//   - LaTeX math via KaTeX (inline $...$ and display $$...$$)
//   - Mermaid diagrams (```mermaid blocks)
//   - Timestamp links [MM:SS] for video sync
//   - Rich heading hierarchy with colors + spacing
//   - Beautiful table styling (themed for dark + light mode)

import React, { useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

interface MarkdownRendererProps {
  content: string;
  onTimestampClick?: (seconds: number) => void;
}

const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content, onTimestampClick }) => {
  const containerRef = useRef<HTMLDivElement>(null);

  const processedContent = content.replace(/\[(\d{1,2}:\d{2})\]/g, (match, time) => {
    return `<timestamp-btn data-time="${time}">${time}</timestamp-btn>`;
  });

  useEffect(() => {
    if (containerRef.current) {
      const mermaidBlocks = containerRef.current.querySelectorAll('.language-mermaid');
      if (mermaidBlocks.length > 0) {
        import('mermaid').then(({ default: mermaid }) => {
          mermaid.initialize({ startOnLoad: false, theme: 'dark' });
          mermaidBlocks.forEach(async (block, i) => {
            const id = `mermaid-${i}-${Date.now()}`;
            try {
              const { svg } = await mermaid.render(id, block.textContent || '');
              const wrapper = document.createElement('div');
              wrapper.innerHTML = svg;
              block.parentElement?.replaceWith(wrapper);
            } catch { /* ignore */ }
          });
        });
      }

      const buttons = containerRef.current.querySelectorAll('timestamp-btn');
      buttons.forEach(btn => {
        const el = btn as HTMLElement;
        el.style.cssText = 'cursor:pointer;display:inline-flex;align-items:center;padding:2px 8px;border-radius:4px;font-size:12px;font-family:JetBrains Mono,monospace;background:hsl(192 100% 50% / 0.15);color:hsl(192 100% 50%);border:1px solid hsl(192 100% 50% / 0.3);margin:0 2px;';
        el.onclick = () => {
          const time = el.getAttribute('data-time');
          if (time && onTimestampClick) {
            const parts = time.split(':');
            const seconds = parseInt(parts[0]) * 60 + parseInt(parts[1]);
            onTimestampClick(seconds);
          }
        };
      });
    }
  }, [content, onTimestampClick]);

  return (
    <div ref={containerRef} className="md-note-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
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
            const isBlock = className?.includes('language-');
            if (isBlock) {
              return <code className={`${className || ''} md-code-block`} {...props}>{children}</code>;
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
          thead({ children }) {
            return <thead className="md-thead">{children}</thead>;
          },
          tbody({ children }) {
            return <tbody className="md-tbody">{children}</tbody>;
          },
          tr({ children }) {
            return <tr className="md-tr">{children}</tr>;
          },
          th({ children }) {
            return <th className="md-th">{children}</th>;
          },
          td({ children }) {
            return <td className="md-td">{children}</td>;
          },
          blockquote({ children }) {
            return <blockquote className="md-blockquote">{children}</blockquote>;
          },
          hr() {
            return <hr className="md-hr" />;
          },
          a({ href, children }) {
            return <a href={href} target="_blank" rel="noopener noreferrer" className="md-link">{children}</a>;
          },
          strong({ children }) {
            return <strong className="md-strong">{children}</strong>;
          },
          em({ children }) {
            return <em className="md-em">{children}</em>;
          },
        }}
      >
        {processedContent}
      </ReactMarkdown>
    </div>
  );
};

export default MarkdownRenderer;
