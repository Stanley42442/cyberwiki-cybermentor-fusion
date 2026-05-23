import { useRef } from 'react';
import { useParams, Link } from "react-router-dom";
import { ArrowLeft, Printer } from "lucide-react";
import Layout from "@/components/Layout";
import SyncPlayer from "@/components/SyncPlayer";
import StudyNoteTOC from "@/components/StudyNoteTOC";
import { useCourses } from "@/lib/courses-context";
import { useContributions } from "@/lib/contributions-context";

const StudyNotePage = () => {
  const { id } = useParams();
  const { courses } = useCourses();
  const { studyNotes } = useContributions();
  // ref passed to StudyNoteTOC so its IntersectionObserver uses this
  // scrollable div as root — not the window
  const contentRef = useRef<HTMLDivElement>(null);

  const course = courses.find(c => c.id === id);
  const note = id ? studyNotes[id] : undefined;

  if (!course || !note) {
    return (
      <Layout>
        <div className="container mx-auto px-4 py-8 max-w-3xl">
          <Link to={id ? `/course/${id}` : '/browse'} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-6 transition-colors">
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
    <Layout>
      {/*
        Split-panel layout:
        - Outer div is EXACTLY the remaining viewport height after the nav bar.
          overflow:hidden means nothing here can scroll the window.
        - Left panel (contentRef) is the ONLY thing that scrolls.
        - Right panel (StudyNoteTOC) is a sibling in the same flex row.
          It physically cannot scroll because the row has overflow:hidden.
      */}
      <div
        className="flex flex-col"
        style={{ height: 'calc(100dvh - 56px)', overflow: 'hidden' }}
      >
        {/* ── Top bar ── */}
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

        {/* ── Panels row ── */}
        {/*
          min-h-0 is required: without it, flex children ignore the parent's
          constrained height and overflow invisibly, breaking the layout.
        */}
        <div className="flex flex-1 min-h-0">
          {/* LEFT — content scrolls inside here, nowhere else */}
          <div
            ref={contentRef}
            className="flex-1 overflow-y-auto"
          >
            <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6">
              <SyncPlayer content={note.content} syncMetadata={note.syncMetadata} />
            </div>
          </div>

          {/* RIGHT — TOC panel. Never moves. Its nav list scrolls internally if needed. */}
          <StudyNoteTOC content={note.content} scrollContainer={contentRef} />
        </div>
      </div>
    </Layout>
  );
};

export default StudyNotePage;
