import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Brain, BookOpen, ArrowLeft, Search, ChevronRight } from 'lucide-react';
import Layout from '@/components/Layout';
import { useAuth } from '@/lib/auth-context';
import { useCourses } from '@/lib/courses-context';

type View = 'select' | 'pick-course';

const TutorSelectPage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { courses } = useCourses();
  const [view, setView] = useState<View>('select');
  const [query, setQuery] = useState('');

  const visibleCourses = useMemo(
    () => courses.filter(c => c.visible !== false),
    [courses],
  );

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return visibleCourses;
    return visibleCourses.filter(
      c =>
        c.title.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q),
    );
  }, [visibleCourses, query]);

  // Group courses by year level
  const byYear = useMemo(() => {
    const map: Record<number, typeof filtered> = {};
    filtered.forEach(c => {
      if (!map[c.yearLevel]) map[c.yearLevel] = [];
      map[c.yearLevel].push(c);
    });
    return map;
  }, [filtered]);

  const years = Object.keys(byYear)
    .map(Number)
    .sort((a, b) => a - b);

  // ── Selection screen ──────────────────────────────────────────────────
  if (view === 'select') {
    return (
      <Layout>
        <div className="flex-1 flex flex-col items-center justify-center px-4 py-12">

          {/* Header */}
          <div className="text-center mb-10 max-w-lg">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-primary/30 bg-primary/8 text-primary text-xs font-mono mb-4">
              <Brain className="h-3 w-3" />
              AI TUTOR
            </div>
            <h1 className="text-3xl font-bold text-foreground mb-3">
              What kind of help do you need?
            </h1>
            <p className="text-muted-foreground text-sm">
              Choose a tutor mode. You can switch at any time.
            </p>
          </div>

          {/* Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 w-full max-w-2xl">

            {/* Course Tutor */}
            <button
              onClick={() => setView('pick-course')}
              className="card-cyber p-6 text-left group hover:border-primary/60 transition-all duration-200 hover:-translate-y-0.5"
            >
              <div className="h-11 w-11 rounded-xl bg-primary/15 border border-primary/25 flex items-center justify-center mb-4 group-hover:bg-primary/25 transition-colors">
                <BookOpen className="h-5 w-5 text-primary" />
              </div>
              <h2 className="text-lg font-bold text-foreground mb-2 flex items-center justify-between">
                Course Tutor
                <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-primary group-hover:translate-x-0.5 transition-all" />
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Get AI help with a specific course — ask questions, understand concepts,
                and test your knowledge on any topic in the course.
              </p>
              <div className="mt-4 pt-4 border-t border-border flex items-center gap-2">
                <span className="text-xs text-muted-foreground font-mono">
                  {visibleCourses.length} courses available
                </span>
              </div>
            </button>

            {/* Career Path Tutor */}
            <button
              onClick={() => navigate('/tutor/career')}
              className="card-cyber p-6 text-left group hover:border-[hsl(var(--cyan)/0.6)] transition-all duration-200 hover:-translate-y-0.5"
            >
              <div className="h-11 w-11 rounded-xl bg-[hsl(var(--cyan)/0.1)] border border-[hsl(var(--cyan)/0.25)] flex items-center justify-center mb-4 group-hover:bg-[hsl(var(--cyan)/0.2)] transition-colors">
                <Brain className="h-5 w-5 text-[hsl(var(--cyan))]" />
              </div>
              <h2 className="text-lg font-bold text-foreground mb-2 flex items-center justify-between">
                Career Path Tutor
                <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-[hsl(var(--cyan))] group-hover:translate-x-0.5 transition-all" />
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Plan your cybersecurity career, identify knowledge gaps, and get a
                personalised study roadmap based on where you want to go.
              </p>
              {user?.career_path && (
                <div className="mt-4 pt-4 border-t border-border">
                  <span className="text-xs text-[hsl(var(--cyan))] font-mono">
                    Current path: {user.career_path}
                  </span>
                </div>
              )}
              {!user?.career_path && (
                <div className="mt-4 pt-4 border-t border-border">
                  <span className="text-xs text-muted-foreground font-mono">
                    No career path set yet — the tutor will help you choose
                  </span>
                </div>
              )}
            </button>

          </div>
        </div>
      </Layout>
    );
  }

  // ── Course picker ─────────────────────────────────────────────────────
  return (
    <Layout>
      <div className="container mx-auto px-4 py-8 max-w-2xl">

        {/* Back + heading */}
        <button
          onClick={() => { setView('select'); setQuery(''); }}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-6"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </button>

        <h1 className="text-2xl font-bold text-foreground mb-1">Choose a Course</h1>
        <p className="text-sm text-muted-foreground mb-6">
          The AI tutor will focus entirely on the course you pick.
        </p>

        {/* Search */}
        <div className="relative mb-6">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            placeholder="Search by name or code…"
            value={query}
            onChange={e => setQuery(e.target.value)}
            autoFocus
            className="w-full pl-10 pr-4 py-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors text-sm"
          />
        </div>

        {/* Course list grouped by year */}
        {years.length === 0 && (
          <p className="text-center text-muted-foreground py-12 text-sm">
            No courses match "{query}"
          </p>
        )}

        <div className="space-y-6">
          {years.map(year => (
            <div key={year}>
              <p className="text-xs font-mono text-muted-foreground uppercase tracking-widest mb-2 px-1">
                Year {year}
              </p>
              <div className="space-y-2">
                {byYear[year].map(course => (
                  <button
                    key={course.id}
                    onClick={() => navigate(`/course/${course.id}/tutor`)}
                    className="card-cyber w-full p-4 text-left flex items-center justify-between gap-3 group hover:border-primary/50 transition-all"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                        <span className="badge-code text-xs shrink-0">{course.code}</span>
                        <span className="text-sm font-semibold text-foreground truncate">
                          {course.title}
                        </span>
                      </div>
                      {course.description && (
                        <p className="text-xs text-muted-foreground line-clamp-1">
                          {course.description}
                        </p>
                      )}
                    </div>
                    <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-primary shrink-0 group-hover:translate-x-0.5 transition-all" />
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

      </div>
    </Layout>
  );
};

export default TutorSelectPage;
