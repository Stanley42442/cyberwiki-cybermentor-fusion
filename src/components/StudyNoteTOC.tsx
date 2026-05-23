// src/components/StudyNoteTOC.tsx
// Sticky table of contents with IntersectionObserver scroll-spy.
// Reads heading IDs from the DOM (which MarkdownRenderer now sets),
// highlights the section currently near the top of the viewport.

import { useEffect, useState, useRef, useCallback } from 'react';
import { parseTocItems, type TocItem } from '@/lib/note-parser';

interface Props {
  content: string;
}

export default function StudyNoteTOC({ content }: Props) {
  const [items, setItems] = useState<TocItem[]>([]);
  const [activeId, setActiveId] = useState('');
  const navRef = useRef<HTMLElement>(null);

  // Parse headings from raw markdown
  useEffect(() => {
    setItems(parseTocItems(content));
  }, [content]);

  // IntersectionObserver: highlight whichever heading is currently near the top
  useEffect(() => {
    if (items.length === 0) return;

    // Use a small rootMargin so only headings in the top ~30% of viewport are "active"
    const observer = new IntersectionObserver(
      (entries) => {
        // Among all currently intersecting entries, pick the topmost
        const visible = entries
          .filter(e => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActiveId(visible[0].target.id);
        }
      },
      {
        // Top: -10% (slight offset below nav), Bottom: clamp so only the first
        // visible heading wins, not everything on screen at once
        rootMargin: '-10% 0px -65% 0px',
        threshold: 0,
      }
    );

    // Small delay — MarkdownRenderer may still be in the middle of its first render
    const t = setTimeout(() => {
      items.forEach(({ id }) => {
        const el = document.getElementById(id);
        if (el) observer.observe(el);
      });
    }, 100);

    return () => {
      clearTimeout(t);
      observer.disconnect();
    };
  }, [items]);

  // Scroll the active TOC item into view inside the sidebar
  useEffect(() => {
    if (!activeId || !navRef.current) return;
    const activeBtn = navRef.current.querySelector(`[data-id="${activeId}"]`) as HTMLElement | null;
    if (activeBtn) {
      activeBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeId]);

  const scrollTo = useCallback((id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    // Offset for the fixed nav bar (~56px) + a small breathing room
    const navHeight = 68;
    const top = el.getBoundingClientRect().top + window.scrollY - navHeight;
    window.scrollTo({ top, behavior: 'smooth' });
    setActiveId(id);
  }, []);

  if (items.length < 2) return null;

  return (
    <aside className="hidden lg:block w-56 xl:w-64 flex-shrink-0 self-start sticky top-20">
      {/* Header */}
      <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground px-2 mb-2">
        Contents
      </p>

      {/* Scrollable nav — capped so it never overflows the viewport */}
      <nav
        ref={navRef}
        className="max-h-[calc(100vh-6rem)] overflow-y-auto border border-border rounded-xl py-2 scrollbar-thin scrollbar-thumb-border scrollbar-track-transparent"
      >
        {items.map((item) => {
          const isActive = activeId === item.id;
          return (
            <button
              key={item.id}
              data-id={item.id}
              onClick={() => scrollTo(item.id)}
              className={[
                'w-full text-left px-3 py-1.5 text-xs leading-snug transition-all duration-150 rounded-lg',
                item.kind === 'subchapter' ? 'pl-5' : 'font-medium',
                isActive
                  ? 'text-primary bg-primary/10 border-l-2 border-primary pl-[calc(0.75rem-1px)]'
                  : 'text-muted-foreground hover:text-foreground hover:bg-secondary/50',
              ].join(' ')}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {activeId && (
        <p className="text-[10px] text-muted-foreground/50 px-2 mt-1.5 truncate">
          ↑ {items.find(i => i.id === activeId)?.label ?? ''}
        </p>
      )}
    </aside>
  );
}
