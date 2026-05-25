// StudyNotePage.tsx
//
// IMPORTANT: This page does NOT use <Layout> because Layout renders a Footer
// that adds height below the split panel, making the browser body scrollable.
// Once the body scrolls, the "fixed-height" split panel illusion breaks —
// the TOC side panel scrolls with the page even though we don't want it to.
//
// Instead we render Header directly and own the full viewport ourselves:
//   - Outer div: h-dvh overflow-hidden  → nothing can scroll the window
//   - Left panel: overflow-y-auto       → ONLY scrollable element on screen
//   - Right panel (TOC): sibling in the same flex row — physically cannot scroll

import { useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import Header from '@/components/Header';
import SyncPlayer from '@/components/SyncPlayer';
import StudyNoteTOC from '@/components/StudyNoteTOC';
import { useCourses } from '@/lib/courses-context';
import { useContributions } from '@/lib/contributions-context';
import Layout from '@/components/Layout';

const StudyNotePage = () => {
  const { id } = useParams();
  const { courses } = useCourses();
  const { studyNotes } = useContributions();
  const contentRef = useRef<HTMLDivElement>(null);

  const course = courses.find(c => c.id === id);
  const note = id ? studyNotes[id] : undefined;

  // Error state — can use Layout normally since there's no split panel
  if (!course || !note) {
    return (
      <Layout>
        <div className="container mx-auto px-4 py-8 max-w-3xl">
          <Link
            to={id ? `/course/${id}` : '/browse'}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-6 transition-colors"
          >
            <ArrowLeft className="h-4 w-4" /> Back
          </Link>
          <div className="text-center py-16 text-muted-foreground">
            {!course ? 'Course not found' : 'No study note generated yet for this course.'}
          </div>
        </div>
      </Layout>
    );
  }

  return (
    // Full-viewport container. overflow:hidden on the ROOT means the browser
    // scroll bar never appears — the page body is locked.
    <div className="flex flex-col h-dvh overflow-hidden bg-background text-foreground">

      {/* ── App header (same as everywhere else) ── */}
      <Header />

      {/* ── Study-note top bar ── */}
      <div className="flex-shrink-0 flex items-center justify-between px-4 sm:px-6 py-3 border-b border-border bg-background no-print">
        <Link
          to={`/course/${course.id}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" /> {course.code}
        </Link>
        <div className="flex-1 mx-4 min-w-0">
          <h1 className="text-sm font-semibold text-foreground truncate text-center">
            {course.title} — Study Note
          </h1>
          <p className="text-[11px] text-muted-foreground text-center">
            Generated {new Date(note.generatedAt).toLocaleDateString()} · {note.sourceCount} contribution{note.sourceCount !== 1 ? 's' : ''}
          </p>
        </div>
        <button
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <Printer className="h-4 w-4" />
          <span className="hidden sm:inline">Export PDF</span>
        </button>
      </div>

      {/* ── Panels row ──
          min-h-0 is critical: without it flex children silently overflow past
          the parent's constrained height, breaking the scroll isolation.
      */}
      <div className="flex flex-1 min-h-0">

        {/* LEFT PANEL — the ONLY thing that scrolls */}
        <div
          ref={contentRef}
          className="flex-1 overflow-y-auto"
        >
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6">
            <SyncPlayer content={note.content} syncMetadata={note.syncMetadata} />
          </div>
        </div>

        {/* RIGHT PANEL — TOC. Lives in the same flex row with overflow:hidden
            on the root, so it is physically impossible for it to scroll with
            the page. Its internal nav list has its own overflow-y-auto for
            long tables of contents. */}
        <StudyNoteTOC content={note.content} scrollContainer={contentRef} />

      </div>
    </div>
  );
};

export default StudyNotePage;
