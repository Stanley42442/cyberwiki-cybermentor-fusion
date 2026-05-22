// src/components/CourseFlagButton.tsx
// Anonymous "Report this course" button with reason selection.
// No user_id is stored — fully anonymous by design.
// Submits to topic_flags table with topic_name = '[REPORT] <reason>'
// Admins see these in the Topic Flags tab.

import { useState, useRef, useEffect } from 'react';
import { Flag, X, CheckCircle, ChevronDown } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';

const REASONS = [
  { value: 'incorrect_info', label: 'Contains incorrect information' },
  { value: 'outdated', label: 'Content is outdated' },
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'missing_topics', label: 'Important topics are missing' },
  { value: 'other', label: 'Other issue' },
];

interface Props {
  courseId: string;
  courseCode: string;
}

export default function CourseFlagButton({ courseId, courseCode }: Props) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle');
  const panelRef = useRef<HTMLDivElement>(null);

  // Close panel when clicking outside
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const submit = async () => {
    if (!reason || state !== 'idle') return;
    setState('loading');
    const label = REASONS.find(r => r.value === reason)?.label ?? reason;
    const topicName = `[REPORT] ${label}${note.trim() ? `: ${note.trim().slice(0, 120)}` : ''}`;
    try {
      await supabase.from('topic_flags').insert({
        course_id: courseId,
        topic_name: topicName,
        flagged_at: new Date().toISOString(),
      });
      setState('done');
    } catch {
      setState('idle');
    }
  };

  if (state === 'done') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-primary/70 px-3 py-2 rounded-lg border border-primary/20 bg-primary/5">
        <CheckCircle className="w-3.5 h-3.5 text-primary" />
        Report sent — thank you
      </span>
    );
  }

  return (
    <div className="relative" ref={panelRef}>
      <button
        onClick={() => setOpen(o => !o)}
        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors min-h-[36px] ${
          open
            ? 'border-destructive/40 bg-destructive/10 text-destructive'
            : 'border-border bg-secondary text-muted-foreground hover:text-foreground hover:border-destructive/30 hover:bg-destructive/5'
        }`}
      >
        <Flag className="w-3.5 h-3.5" />
        Report Course
        <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-72 z-50 rounded-xl border border-border bg-card shadow-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-foreground">Report {courseCode}</p>
            <button onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground">
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs text-muted-foreground">
            Anonymous — no personal info is stored.
          </p>

          <div className="space-y-1.5">
            {REASONS.map(r => (
              <label key={r.value} className="flex items-center gap-2 cursor-pointer group">
                <input
                  type="radio"
                  name="course-report-reason"
                  value={r.value}
                  checked={reason === r.value}
                  onChange={() => setReason(r.value)}
                  className="accent-primary"
                />
                <span className={`text-xs ${reason === r.value ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground'} transition-colors`}>
                  {r.label}
                </span>
              </label>
            ))}
          </div>

          <textarea
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="Additional details (optional)…"
            rows={2}
            className="w-full px-3 py-2 rounded-lg bg-background border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary resize-none"
          />

          <button
            onClick={submit}
            disabled={!reason || state === 'loading'}
            className="w-full py-2 rounded-lg bg-destructive/80 hover:bg-destructive text-white text-xs font-semibold transition-colors disabled:opacity-40 min-h-[36px] flex items-center justify-center gap-2"
          >
            {state === 'loading' ? (
              <>
                <svg className="animate-spin h-3.5 w-3.5" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z"/>
                </svg>
                Sending…
              </>
            ) : 'Submit Report'}
          </button>
        </div>
      )}
    </div>
  );
}
