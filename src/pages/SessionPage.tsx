// src/pages/SessionPage.tsx
// Academic calendar — shows upcoming exams and session events to signed-in students.

import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar, Clock, BookOpen, Coffee, AlertTriangle, GraduationCap, Info, ChevronRight } from 'lucide-react';
import Layout from '@/components/Layout';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';

// ── Types ─────────────────────────────────────────────────────────────────────
interface ExamDate {
  id: string;
  course_id: string;
  course_code: string;
  course_title: string;
  exam_date: string;
  exam_type: string;
  label: string | null;
  year_level: number;
  days: number;
}

interface AcademicEvent {
  id: string;
  title: string;
  description: string | null;
  event_type: string;
  start_date: string;
  end_date: string | null;
  year_levels: number[] | null;
  days: number; // days until start_date
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function daysUntil(dateStr: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(dateStr);
  d.setHours(0, 0, 0, 0);
  return Math.ceil((d.getTime() - today.getTime()) / 86400000);
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-NG', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
}

function formatDateShort(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-NG', {
    day: 'numeric', month: 'short', year: 'numeric',
  });
}

function daysLabel(days: number): string {
  if (days < 0) return 'Past';
  if (days === 0) return 'TODAY';
  if (days === 1) return 'Tomorrow';
  return `In ${days} days`;
}

function urgencyClass(days: number): string {
  if (days <= 1)  return 'border-red-500/40 bg-red-500/5';
  if (days <= 7)  return 'border-yellow-500/30 bg-yellow-500/5';
  if (days <= 14) return 'border-primary/25 bg-primary/5';
  return 'border-border bg-card';
}

function urgencyBadge(days: number): string {
  if (days <= 1)  return 'bg-red-500/20 text-red-400';
  if (days <= 7)  return 'bg-yellow-500/15 text-yellow-400';
  if (days <= 14) return 'bg-primary/15 text-primary';
  return 'bg-secondary text-muted-foreground';
}

const EVENT_TYPE_META: Record<string, { icon: JSX.Element; label: string; color: string }> = {
  semester_start: { icon: <GraduationCap className="w-4 h-4" />, label: 'Semester Start',    color: 'text-[hsl(var(--primary))]' },
  semester_end:   { icon: <GraduationCap className="w-4 h-4" />, label: 'Semester End',      color: 'text-amber-400'  },
  exam_period:    { icon: <BookOpen      className="w-4 h-4" />, label: 'Exam Period',        color: 'text-red-400'    },
  break:          { icon: <Coffee        className="w-4 h-4" />, label: 'Break',              color: 'text-[hsl(var(--cyan))]'     },
  holiday:        { icon: <Calendar      className="w-4 h-4" />, label: 'Public Holiday',     color: 'text-purple-400' },
  registration:   { icon: <Clock        className="w-4 h-4" />, label: 'Registration',       color: 'text-[hsl(var(--gold))]'     },
  timetable:      { icon: <Calendar     className="w-4 h-4" />, label: 'Timetable',          color: 'text-primary'    },
  other:          { icon: <Info         className="w-4 h-4" />, label: 'Event',              color: 'text-muted-foreground' },
};

const YEAR_LABELS = ['All Levels', 'Year 1', 'Year 2', 'Year 3', 'Year 4'];

// ── Component ─────────────────────────────────────────────────────────────────
export default function SessionPage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [yearFilter, setYearFilter] = useState<number>(0); // 0 = all
  const [exams, setExams] = useState<ExamDate[]>([]);
  const [events, setEvents] = useState<AcademicEvent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!authLoading && !user) navigate('/login');
  }, [user, authLoading, navigate]);

  useEffect(() => {
    if (!user) return;
    let mounted = true;
    (async () => {
      setLoading(true);
      const today = new Date().toISOString().split('T')[0];

      const [
        { data: examRows },
        { data: courseRows },
        { data: eventRows },
      ] = await Promise.all([
        supabase
          .from('exam_dates')
          .select('id, course_id, exam_date, exam_type, label')
          .gte('exam_date', today)
          .order('exam_date', { ascending: true }),
        supabase
          .from('courses')
          .select('id, code, title, year_level'),
        supabase
          .from('academic_events')
          .select('*')
          .gte('start_date', today)
          .order('start_date', { ascending: true }),
      ]);

      if (!mounted) return;

      const courseMap: Record<string, { code: string; title: string; year_level: number }> = {};
      (courseRows ?? []).forEach((c: { id: string; code: string; title: string; year_level: number }) => {
        courseMap[c.id] = { code: c.code, title: c.title, year_level: c.year_level };
      });

      setExams(
        (examRows ?? []).map(r => ({
          id: r.id as string,
          course_id: r.course_id as string,
          course_code: courseMap[r.course_id]?.code ?? '???',
          course_title: courseMap[r.course_id]?.title ?? 'Unknown Course',
          exam_date: r.exam_date as string,
          exam_type: r.exam_type as string,
          label: r.label as string | null,
          year_level: courseMap[r.course_id]?.year_level ?? 0,
          days: daysUntil(r.exam_date as string),
        }))
      );

      setEvents(
        (eventRows ?? []).map(r => ({
          id: r.id as string,
          title: r.title as string,
          description: r.description as string | null,
          event_type: r.event_type as string,
          start_date: r.start_date as string,
          end_date: r.end_date as string | null,
          year_levels: r.year_levels as number[] | null,
          days: daysUntil(r.start_date as string),
        }))
      );

      setLoading(false);
    })();
    return () => { mounted = false; };
  }, [user]);

  // ── Filter by year level ───────────────────────────────────────────────────
  const filteredExams = yearFilter === 0
    ? exams
    : exams.filter(e => e.year_level === yearFilter);

  const filteredEvents = yearFilter === 0
    ? events
    : events.filter(e => !e.year_levels || e.year_levels.length === 0 || e.year_levels.includes(yearFilter));

  const hasContent = filteredExams.length > 0 || filteredEvents.length > 0;

  if (authLoading || loading) {
    return (
      <Layout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <p className="text-muted-foreground animate-pulse text-sm">Loading academic calendar…</p>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="container mx-auto px-4 py-8 max-w-4xl">

        {/* ── Header ─────────────────────────────────────────────────────── */}
        <div className="mb-8">
          <div className="flex items-center gap-2 mb-1">
            <Calendar className="w-5 h-5 text-primary" />
            <h1 className="text-2xl font-bold text-foreground font-display">Academic Session</h1>
          </div>
          <p className="text-muted-foreground text-sm">
            Upcoming exams, semester events, and important dates for UNIPORT Cybersecurity.
          </p>
        </div>

        {/* ── Year level filter ───────────────────────────────────────────── */}
        <div className="flex gap-2 flex-wrap mb-8">
          {YEAR_LABELS.map((label, idx) => (
            <button
              key={idx}
              onClick={() => setYearFilter(idx)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                yearFilter === idx
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {!hasContent && (
          <div className="card-cyber p-10 text-center">
            <Calendar className="w-10 h-10 text-muted-foreground/40 mx-auto mb-3" />
            <p className="text-muted-foreground text-sm">
              No upcoming events or exams have been scheduled yet.
              <br />Check back closer to exam season.
            </p>
          </div>
        )}

        {/* ── Upcoming Exams ──────────────────────────────────────────────── */}
        {filteredExams.length > 0 && (
          <section className="mb-10">
            <div className="flex items-center gap-2 mb-4">
              <BookOpen className="w-4 h-4 text-primary" />
              <h2 className="text-lg font-semibold text-foreground">Upcoming Exams & Tests</h2>
              <span className="ml-auto text-xs text-muted-foreground">{filteredExams.length} scheduled</span>
            </div>
            <div className="space-y-3">
              {filteredExams.map(exam => (
                <div
                  key={exam.id}
                  className={`card-cyber p-4 border ${urgencyClass(exam.days)} transition-colors`}
                >
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className="badge-code text-xs">{exam.course_code}</span>
                        <span className="text-sm font-medium text-foreground truncate">{exam.course_title}</span>
                        {exam.year_level > 0 && (
                          <span className="text-xs text-muted-foreground">· Year {exam.year_level}</span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {exam.label || exam.exam_type.replace(/_/g, ' ')}
                        {' · '}
                        {formatDate(exam.exam_date)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0">
                      <span className={`text-xs font-bold px-2 py-1 rounded-lg ${urgencyBadge(exam.days)}`}>
                        {daysLabel(exam.days)}
                      </span>
                      <button
                        onClick={() => navigate(`/course/${exam.course_id}`)}
                        className="text-xs text-primary hover:underline flex items-center gap-1"
                      >
                        Study <ChevronRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  {exam.days <= 7 && exam.days >= 0 && (
                    <div className="mt-2 pt-2 border-t border-border/50">
                      <div className="flex items-center gap-1.5">
                        <AlertTriangle className="w-3 h-3 text-yellow-400 flex-shrink-0" />
                        <p className="text-xs text-muted-foreground">
                          {exam.days <= 1
                            ? 'Exam is very soon — make sure you have studied the course material.'
                            : `${exam.days} days to go — use the AI Tutor to reinforce weak areas.`}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ── Academic Events ─────────────────────────────────────────────── */}
        {filteredEvents.length > 0 && (
          <section>
            <div className="flex items-center gap-2 mb-4">
              <Calendar className="w-4 h-4 text-primary" />
              <h2 className="text-lg font-semibold text-foreground">Academic Calendar</h2>
              <span className="ml-auto text-xs text-muted-foreground">{filteredEvents.length} events</span>
            </div>
            <div className="space-y-3">
              {filteredEvents.map(ev => {
                const meta = EVENT_TYPE_META[ev.event_type] ?? EVENT_TYPE_META.other;
                return (
                  <div key={ev.id} className="card-cyber p-4">
                    <div className="flex items-start gap-3">
                      <span className={`mt-0.5 flex-shrink-0 ${meta.color}`}>{meta.icon}</span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-0.5">
                          <span className={`text-xs font-medium ${meta.color}`}>{meta.label}</span>
                          {ev.year_levels && ev.year_levels.length > 0 && (
                            <span className="text-xs text-muted-foreground">
                              · {ev.year_levels.map(y => `Year ${y}`).join(', ')}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-foreground">{ev.title}</p>
                        {ev.description && (
                          <p className="text-xs text-muted-foreground mt-0.5">{ev.description}</p>
                        )}
                        <p className="text-xs text-muted-foreground mt-1">
                          {ev.end_date && ev.end_date !== ev.start_date
                            ? `${formatDateShort(ev.start_date)} — ${formatDateShort(ev.end_date)}`
                            : formatDate(ev.start_date)}
                          {ev.days >= 0 && (
                            <span className="ml-2 text-primary font-medium">{daysLabel(ev.days)}</span>
                          )}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </Layout>
  );
}
