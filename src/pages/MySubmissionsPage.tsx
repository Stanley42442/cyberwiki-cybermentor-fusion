// src/pages/MySubmissionsPage.tsx
// Read-only history of everything the logged-in student has submitted, with
// live status and — for rejections or post-approval extraction failures —
// the actual reason, mirroring what admins already see on AdminDashboard.
import { useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  FileText, Clock, CheckCircle2, XCircle, AlertTriangle, Search, Upload,
} from 'lucide-react';
import Layout from '@/components/Layout';
import { useAuth } from '@/lib/auth-context';
import { useCourses } from '@/lib/courses-context';
import { useContributions } from '@/lib/contributions-context';
import type { Contribution } from '@/lib/placeholder-data';

const STATUS_CONFIG: Record<Contribution['status'], { label: string; icon: React.ReactNode; color: string; bg: string }> = {
  under_review:   { label: 'Under Review',  icon: <Clock className="h-3.5 w-3.5" />,        color: 'text-blue-400',      bg: 'bg-blue-400/10 border-blue-400/20' },
  ai_accepted:    { label: 'Pending Admin', icon: <Clock className="h-3.5 w-3.5" />,        color: 'text-amber-400',     bg: 'bg-amber-400/10 border-amber-400/20' },
  admin_approved: { label: 'Live',          icon: <CheckCircle2 className="h-3.5 w-3.5" />, color: 'text-emerald-400',   bg: 'bg-emerald-400/10 border-emerald-400/20' },
  ai_rejected:    { label: 'Rejected (AI)', icon: <XCircle className="h-3.5 w-3.5" />,      color: 'text-destructive',   bg: 'bg-destructive/10 border-destructive/20' },
  admin_rejected: { label: 'Rejected',      icon: <XCircle className="h-3.5 w-3.5" />,      color: 'text-destructive',   bg: 'bg-destructive/10 border-destructive/20' },
};

const CONTENT_TYPE_LABEL: Record<Contribution['contentType'], string> = {
  written: '✏️ Written Notes',
  pdf: '📄 Document',
  video: '🎬 Video Link',
  'past-question-tips': '📝 Past Q Tips',
};

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'live', label: 'Live' },
  { key: 'pending', label: 'Pending' },
  { key: 'rejected', label: 'Rejected' },
] as const;

type FilterKey = typeof FILTERS[number]['key'];

function matchesFilter(status: Contribution['status'], filter: FilterKey): boolean {
  if (filter === 'all') return true;
  if (filter === 'live') return status === 'admin_approved';
  if (filter === 'pending') return status === 'under_review' || status === 'ai_accepted';
  if (filter === 'rejected') return status === 'ai_rejected' || status === 'admin_rejected';
  return true;
}

export default function MySubmissionsPage() {
  const { user, loading: authLoading } = useAuth();
  const { allCourses } = useCourses();
  const { contributions } = useContributions();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');

  const mySubmissions = useMemo(() => {
    if (!user) return [];
    return contributions
      .filter(c => c.authorMatNumber === user.mat_number)
      .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
  }, [contributions, user]);

  const filtered = useMemo(() => {
    return mySubmissions.filter(c => {
      if (!matchesFilter(c.status, filter)) return false;
      if (query) {
        const q = query.toLowerCase();
        const course = allCourses.find(co => co.id === c.courseId);
        return (
          c.title.toLowerCase().includes(q) ||
          course?.code.toLowerCase().includes(q) ||
          course?.title.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [mySubmissions, filter, query, allCourses]);

  const counts = useMemo(() => ({
    all: mySubmissions.length,
    live: mySubmissions.filter(c => c.status === 'admin_approved').length,
    pending: mySubmissions.filter(c => c.status === 'under_review' || c.status === 'ai_accepted').length,
    rejected: mySubmissions.filter(c => c.status === 'ai_rejected' || c.status === 'admin_rejected').length,
  }), [mySubmissions]);

  if (authLoading) {
    return (
      <Layout>
        <div className="max-w-3xl mx-auto px-4 py-12">
          <p className="text-sm text-muted-foreground animate-pulse">Loading…</p>
        </div>
      </Layout>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  return (
    <Layout>
      <div className="container mx-auto px-4 py-10 max-w-3xl">
        <div className="flex items-center justify-between mb-2 flex-wrap gap-3">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold text-foreground">My Submissions</h1>
            <p className="text-muted-foreground text-sm mt-1">
              Track the status of everything you've contributed, with the reason behind any rejection.
            </p>
          </div>
          <Link
            to="/contribute"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity flex-shrink-0"
          >
            <Upload className="h-4 w-4" /> New Submission
          </Link>
        </div>

        {/* Filter tabs */}
        <div className="flex items-center gap-2 mt-6 mb-4 flex-wrap">
          {FILTERS.map(f => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                filter === f.key
                  ? 'bg-primary/15 border-primary/30 text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground hover:bg-secondary/40'
              }`}
            >
              {f.label} <span className="opacity-60">({counts[f.key]})</span>
            </button>
          ))}
        </div>

        {mySubmissions.length > 0 && (
          <div className="relative mb-6">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search by title or course..."
              className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-card border border-border text-foreground text-sm placeholder:text-muted-foreground/50 focus:ring-1 focus:ring-primary focus:border-primary outline-none transition-colors"
            />
          </div>
        )}

        {/* List */}
        {mySubmissions.length === 0 ? (
          <div className="card-cyber p-10 text-center">
            <FileText className="h-8 w-8 text-muted-foreground mx-auto mb-3 opacity-50" />
            <p className="font-semibold text-foreground text-sm">No submissions yet</p>
            <p className="text-xs text-muted-foreground mt-1 mb-4">
              Share study notes, past questions, or class materials to help fellow students.
            </p>
            <Link
              to="/contribute"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
            >
              <Upload className="h-4 w-4" /> Submit Your First Contribution
            </Link>
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-cyber p-10 text-center">
            <Search className="h-8 w-8 text-muted-foreground mx-auto mb-3 opacity-50" />
            <p className="font-semibold text-foreground text-sm">No matches</p>
            <p className="text-xs text-muted-foreground mt-1">Try a different filter or search term.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map(c => {
              const course = allCourses.find(co => co.id === c.courseId);
              const statusCfg = STATUS_CONFIG[c.status];
              const isRejected = c.status === 'ai_rejected' || c.status === 'admin_rejected';
              const extractionFailed = c.status === 'admin_approved' && c.extraction_status === 'failed_low_quality';

              return (
                <div key={c.id} id={c.id} className="card-cyber p-4 scroll-mt-20">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium border ${statusCfg.bg} ${statusCfg.color}`}>
                          {statusCfg.icon} {statusCfg.label}
                        </span>
                        {extractionFailed && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium border bg-amber-400/10 border-amber-400/20 text-amber-400">
                            <AlertTriangle className="h-3.5 w-3.5" /> Not Indexed
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground font-mono">
                          {CONTENT_TYPE_LABEL[c.contentType]}
                        </span>
                      </div>
                      <h3 className="font-semibold text-foreground text-sm truncate">{c.title}</h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {course ? `${course.code} — ${course.title}` : 'Course removed'}
                      </p>
                      <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground">
                        <span>Submitted {new Date(c.submittedAt).toLocaleDateString()}</span>
                        {c.reviewedAt && (
                          <span>Reviewed {new Date(c.reviewedAt).toLocaleDateString()}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Rejection reason */}
                  {isRejected && c.aiRejectionReason && (
                    <div className="mt-3 pt-3 border-t border-border">
                      <p className="text-xs font-medium text-destructive mb-1">Why this was rejected:</p>
                      <p className="text-xs text-muted-foreground leading-relaxed">{c.aiRejectionReason}</p>
                      <Link
                        to="/contribute"
                        className="inline-flex items-center gap-1 mt-2 text-xs font-medium text-primary hover:underline"
                      >
                        Submit a corrected version →
                      </Link>
                    </div>
                  )}

                  {/* Extraction failure reason (approved but never indexed into study notes) */}
                  {extractionFailed && (
                    <div className="mt-3 pt-3 border-t border-border">
                      <p className="text-xs font-medium text-amber-400 mb-1">Why this isn't showing in study notes yet:</p>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {c.extractionFailureReason || 'We couldn\'t reliably extract text from this file — it likely contains scanned images or rendered equations rather than selectable text.'}
                      </p>
                      <Link
                        to="/contribute"
                        className="inline-flex items-center gap-1 mt-2 text-xs font-medium text-primary hover:underline"
                      >
                        Re-submit as a typed document →
                      </Link>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <p className="text-xs text-muted-foreground mt-8 text-center">
          Have questions about a review decision?{' '}
          <Link to="/issues" className="hover:underline" style={{ color: 'hsl(var(--cyan))' }}>
            Report it on the issues page
          </Link>
        </p>
      </div>
    </Layout>
  );
}
