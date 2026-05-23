// src/components/StudyNoteTOC.tsx
//
// Renders as a fixed-height side panel that NEVER moves.
// The parent (StudyNotePage) gives us a ref to the scrollable content div;
// we observe headings inside that div and highlight the active one.
// No sticky positioning — the panel itself is in a flex row with overflow:hidden
// so it is physically incapable of scrolling with the page.

import { useEffect, useState, useRef, useCallback, RefObject } from 'react';
import { parseTocItems, type TocItem } from '@/lib/note-parser';

interface Props {
  content: string;
  scrollContainer: RefObject<HTMLDivElement | null>;
}

export default function StudyNoteTOC({ content, scrollContainer }: Props) {
  const [items, setItems] = useState<TocItem[]>([]);
  const [activeId, setActiveId] = useState('');
  const navRef = useRef<HTMLElement>(null);

  // Parse headings from raw markdown once
  useEffect(() => {
    setItems(parseTocItems(content));
  }, [content]);

  // IntersectionObserver — root is the *content panel*, not the window
  useEffect(() => {
    if (items.length === 0) return;
    const root = scrollContainer.current;
    if (!root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter(e => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) setActiveId(visible[0].target.id);
      },
      {
        root,                          // scroll inside this div, not the window
        rootMargin: '-8% 0px -70% 0px', // top ~8% of panel counts as "active"
        threshold: 0,
      }
    );

    const t = setTimeout(() => {
      items.forEach(({ id }) => {
        const el = document.getElementById(id);
        if (el) observer.observe(el);
      });
    }, 150);

    return () => { clearTimeout(t); observer.disconnect(); };
  }, [items, scrollContainer]);

  // Keep the active TOC button visible inside the nav list
  useEffect(() => {
    if (!activeId || !navRef.current) return;
    const btn = navRef.current.querySelector(`[data-id="${activeId}"]`) as HTMLElement | null;
    btn?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeId]);

  // Scroll the *content panel* to the heading (not window)
  const scrollTo = useCallback((id: string) => {
    const el = document.getElementById(id);
    const container = scrollContainer.current;
    if (!el || !container) return;

    const containerRect = container.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    // Position relative to container's current scroll
    const target = elRect.top - containerRect.top + container.scrollTop - 24;
    container.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
    setActiveId(id);
  }, [scrollContainer]);

  if (items.length < 2) return null;

  return (
    // This aside lives inside a flex row that has overflow:hidden and a fixed height.
    // It physically cannot scroll with the page — it IS a separate section.
    <aside className="hidden lg:flex flex-col w-56 xl:w-64 flex-shrink-0 border-l border-border bg-card/30">
      <div className="px-3 pt-4 pb-2 flex-shrink-0">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          Contents
        </p>
      </div>

      {/* Nav list is the only thing that scrolls inside this panel */}
      <nav
        ref={navRef}
        className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5 scrollbar-thin scrollbar-thumb-border scrollbar-track-transparent"
      >
        {items.map((item) => {
          const active = activeId === item.id;
          return (
            <button
              key={item.id}
              data-id={item.id}
              onClick={() => scrollTo(item.id)}
              className={[
                'w-full text-left px-2 py-1.5 rounded-lg text-xs leading-snug transition-all duration-150',
                item.kind === 'subchapter' ? 'pl-4 font-normal' : 'font-semibold',
                active
                  ? 'bg-primary/15 text-primary border-l-2 border-primary pl-[calc(0.5rem-1px)]'
                  : 'text-muted-foreground hover:text-foreground hover:bg-secondary/60',
                item.kind === 'subchapter' && active ? 'pl-[calc(1rem-1px)]' : '',
              ].filter(Boolean).join(' ')}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
