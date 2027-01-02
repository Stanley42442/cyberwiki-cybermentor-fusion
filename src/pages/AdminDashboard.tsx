// src/pages/AdminDashboard.tsx
import { AI_V2 } from '@/lib/featureFlags';
import { Link } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { Download, AlertCircle, RefreshCw, Plus, Edit2, Check, X, ArchiveRestore, Archive, Eye, EyeOff, Flag, Calendar, Trash2, ExternalLink, ChevronDown, ChevronUp, MessageSquare, CheckCircle2, Clock } from 'lucide-react';
import Layout from '@/components/Layout';
import { useAuth } from '@/lib/auth-context';
import { useCourses } from '@/lib/courses-context';
import { useContributions } from '@/lib/contributions-context';
import { supabase } from '@/integrations/supabase/client';
import { log } from '@/lib/logger';
import LogViewerPanel from '@/components/LogViewerPanel';
import TutorCallLogsTab from '@/components/admin/TutorCallLogsTab';
import LecturerInvitesPanel from '@/components/admin/LecturerInvitesPanel';
import PhotoDropUpload from '@/components/PhotoDropUpload';
import { toast } from 'sonner';
import type { Course } from '@/lib/placeholder-data';

type Tab = 'pending-users' | 'all-users' | 'contributions' | 'courses' | 'study-notes' | 'topic-flags' | 'exam-dates' | 'academic-events' | 'about-page' | 'feedback' | 'diagnostics' | 'tutor-call-logs' | 'lecturer-invites';

const LEVEL_COLORS: Record<string, string> = {
  error: 'text-red-400', warn: 'text-orange-400',
  network: 'text-blue-400', info: 'text-primary', debug: 'text-muted-foreground',
};

// ── Blank course form state ────────────────────────────────────────────────────
const blankForm = () => ({
  code: '', title: '', description: '', yearLevel: '1', semester: '1', department: 'cybersecurity',
});

const AdminDashboard = () => {
  const { user, allUsers, fetchAllUsers, verifyUser, rejectUser, promoteToAdmin, demoteFromAdmin, promoteToTrusted, demoteFromTrusted } = useAuth();
  const { allCourses, loading: coursesLoading, addCourse, updateCourse, archiveCourse, restoreCourse, toggleVisibility } = useCourses();
  const { contributions, studyNotes, adminApprove, adminReject, adminDelete, forceRegenerateStudyNote, isAutoGenerating } = useContributions();

  // Lazy-load all profiles only when admin visits this page
  useEffect(() => { fetchAllUsers(); }, [fetchAllUsers]);

  const [tab, setTab] = useState<Tab>('pending-users');

  // User modals
  const [rejectNote, setRejectNote] = useState('');
  const [rejectTarget, setRejectTarget] = useState<string | null>(null);

  // Contribution modals
  const [contribRejectReason, setContribRejectReason] = useState('');
  const [contribRejectTarget, setContribRejectTarget] = useState<string | null>(null);
  const [contribFilter, setContribFilter] = useState<string>('all');
  const [contribCourseFilter, setContribCourseFilter] = useState<string>('all');
  const [contribNameSearch, setContribNameSearch] = useState('');
  const [editTarget, setEditTarget] = useState<string | null>(null);
  const [editContent, setEditContent] = useState<string>('');
  const [expandedContrib, setExpandedContrib] = useState<string | null>(null);

  // Local map of content type overrides — avoids needing setContributions from context
  const [contributionTypeOverrides, setContributionTypeOverrides] = useState<Record<string, string>>({});
  const [titleOverrides, setTitleOverrides] = useState<Record<string, string>>({});
  const [useStudyGuideId, setUseStudyGuideId] = useState<string | null>(null);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleValue, setEditingTitleValue] = useState('');
  // Study notes extract loading state (per-course)
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const [resetStuckId, setResetStuckId] = useState<string | null>(null);

  // Course form
  const [courseForm, setCourseForm] = useState(blankForm());
  const [editingCourse, setEditingCourse] = useState<string | null>(null);
  const [editForm, setEditForm] = useState(blankForm());
  const [courseTab, setCourseTab] = useState<'active' | 'archived'>('active');

  // Topic flags
  const [topicFlags, setTopicFlags] = useState<{ course_id: string; topic_name: string; count: number }[]>([]);
  const [flagsLoading, setFlagsLoading] = useState(false);

  // Exam dates
  const [examDates, setExamDates] = useState<{ id: string; course_id: string; exam_date: string; exam_type: string; label: string | null }[]>([]);
  const [examForm, setExamForm] = useState({ courseId: '', examDate: '', examType: 'main', label: '' });
  const [examLoading, setExamLoading] = useState(false);

  // Academic events
  const [academicEvents, setAcademicEvents] = useState<{ id: string; title: string; description: string | null; event_type: string; start_date: string; end_date: string | null; year_levels: number[] | null }[]>([]);
  const [evtForm, setEvtForm] = useState({ title: '', description: '', eventType: 'other', startDate: '', endDate: '', yearLevels: '' });
  const [evtLoading, setEvtLoading] = useState(false);

  // ── About page state ──────────────────────────────────────────────────────
  const [aboutForm, setAboutForm] = useState({ founderName: '', founderTitle: '', founderPhotoUrl: '', founderStory: '' });
  const [aboutLoading, setAboutLoading] = useState(false);
  const [aboutSaving, setAboutSaving] = useState(false);
  const [aboutUpdatedAt, setAboutUpdatedAt] = useState<string | null>(null);

  // Feedback
  const [feedbackItems, setFeedbackItems] = useState<{ id: string; category: string; title: string; description: string; status: string; page_url?: string; created_at: string; contact_email?: string; group_key?: string }[]>([]);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackFilter, setFeedbackFilter] = useState('open');

  // Load topic flags when tab opens
  useEffect(() => {
    if (tab !== 'topic-flags') return;
    setFlagsLoading(true);
    // FIXED: Removed strict 'as never' bypass for better compatibility
    supabase.rpc('get_topic_flag_counts' as any).then(({ data, error }) => {
      if (!error && data) {
        setTopicFlags(data as { course_id: string; topic_name: string; count: number }[]);
      } else {
        // Fallback: manual group-by query
        supabase.from('topic_flags').select('course_id, topic_name').then(({ data: rows }) => {
          if (!rows) return;
          const counts: Record<string, number> = {};
          rows.forEach(r => {
            const key = `${r.course_id}|||${r.topic_name}`;
            counts[key] = (counts[key] || 0) + 1;
          });
          const result = Object.entries(counts)
            .map(([key, count]) => {
              const [course_id, topic_name] = key.split('|||');
              return { course_id, topic_name, count };
            })
            .sort((a, b) => b.count - a.count);
          setTopicFlags(result);
        });
      }
      setFlagsLoading(false);
    });
  }, [tab]);

  // Load exam dates when tab opens — auto-deletes expired ones first
  useEffect(() => {
    if (tab !== 'exam-dates') return;
    setExamLoading(true);
    (async () => {
      // Silently purge any exam dates that have already passed
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      await supabase.from('exam_dates').delete().lt('exam_date', yesterday.toISOString().split('T')[0]);
      const { data } = await supabase.from('exam_dates').select('*').order('exam_date');
      setExamDates(data ?? []);
      setExamLoading(false);
    })();
  }, [tab]);

  // Load academic events when tab opens
  useEffect(() => {
    if (tab !== 'academic-events') return;
    setEvtLoading(true);
    supabase.from('academic_events').select('*').order('start_date').then(({ data }) => {
      setAcademicEvents(data ?? []);
      setEvtLoading(false);
    });
  }, [tab]);

  // Load about page content when tab opens
  useEffect(() => {
    if (tab !== 'about-page') return;
    setAboutLoading(true);
    supabase.from('about_page_content').select('*').eq('id', 'main').single().then(({ data }) => {
      if (data) {
        setAboutForm({
          founderName: data.founder_name || '',
          founderTitle: data.founder_title || '',
          founderPhotoUrl: data.founder_photo_url || '',
          founderStory: data.founder_story || '',
        });
        setAboutUpdatedAt(data.updated_at || null);
      }
      setAboutLoading(false);
    });
  }, [tab]);

  // Load feedback when tab opens
  useEffect(() => {
    if (tab !== 'feedback') return;
    setFeedbackLoading(true);
    supabase.from('feedback').select('*').order('created_at', { ascending: false }).then(({ data }) => {
      if (data) setFeedbackItems(data as any);
      setFeedbackLoading(false);
    });
  }, [tab]);

  const updateFeedbackStatus = async (id: string, status: string) => {
    const { error } = await supabase.from('feedback').update({
      status,
      resolved_at: status === 'fixed' ? new Date().toISOString() : null,
    }).eq('id', id);
    if (error) { toast.error('Failed to update'); return; }
    setFeedbackItems(prev => prev.map(f => f.id === id ? { ...f, status } : f));
    toast.success(status === 'fixed' ? 'Marked as fixed' : 'Acknowledged');
  };

  const deleteFeedback = async (id: string) => {
    if (!confirm('Delete this feedback? This cannot be undone.')) return;
    await supabase.from('feedback').delete().eq('id', id);
    setFeedbackItems(prev => prev.filter(f => f.id !== id));
    toast.success('Deleted');
  };

  if (!user || user.tier !== 'admin') return <Navigate to="/" />;

  const pendingUsers = allUsers.filter(u => u.status === 'pending');
  const aiAccepted = contributions.filter(c => c.status === 'ai_accepted');
  const allContribs = [...contributions].sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
  const activeCourses = allCourses.filter(c => c.active);
  const archivedCourses = allCourses.filter(c => !c.active);

  const stats = {
    totalUsers: allUsers.length,
    totalContribs: contributions.length,
    totalNotes: Object.keys(studyNotes).length,
    pendingCount: pendingUsers.length,
  };

  const tabs: { key: Tab; label: string; count?: number; dot?: boolean }[] = [
    { key: 'pending-users', label: 'Pending Users', count: pendingUsers.length },
    { key: 'all-users', label: 'All Users' },
    { key: 'contributions', label: 'Contributions', count: aiAccepted.length },
    { key: 'courses', label: 'Courses' },
    { key: 'study-notes', label: 'Study Notes' },
    { key: 'topic-flags', label: 'Topic Flags' },
    { key: 'exam-dates', label: 'Exam Dates' },
    { key: 'academic-events', label: 'Academic Calendar' },
    { key: 'about-page', label: 'About Page' },
    { key: 'feedback', label: 'Feedback', count: feedbackItems.filter(f => f.status === 'open').length || undefined },
    { key: 'diagnostics', label: 'Diagnostics', dot: log.errorCount > 0 },
    { key: 'tutor-call-logs', label: 'Tutor Call Logs' },
    { key: 'lecturer-invites', label: 'Lecturer Invites' },
  ];

  // ── Course helpers ─────────────────────────────────────────────────────────
  const handleAddCourse = async () => {
    if (!courseForm.code || !courseForm.title) { toast.error('Code and title required'); return; }
    await addCourse({
      id: courseForm.code.toLowerCase().replace(/\s+/g, ''),
      code: courseForm.code.toUpperCase(),
      title: courseForm.title,
      description: courseForm.description,
      yearLevel: Number(courseForm.yearLevel),
      semester: Number(courseForm.semester),
      department: courseForm.department,
      prerequisites: [],
      leadsTo: [],
      visible: true,
    });
    setCourseForm(blankForm());
  };

  const startEdit = (c: Course) => {
    setEditingCourse(c.id);
    setEditForm({
      code: c.code, title: c.title, description: c.description ?? '',
      yearLevel: String(c.yearLevel), semester: String(c.semester),
      department: (c as any).department ?? 'cybersecurity',
    });
  };

  const saveEdit = async (id: string) => {
    await updateCourse(id, {
      code: editForm.code,
      title: editForm.title,
      description: editForm.description,
      yearLevel: Number(editForm.yearLevel),
      semester: Number(editForm.semester),
      department: editForm.department,
    });
    setEditingCourse(null);
  };

  // ── Exam date helpers ──────────────────────────────────────────────────────
  const handleAddExamDate = async () => {
    if (!examForm.courseId || !examForm.examDate) { toast.error('Course and date required'); return; }
    // Block past dates
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (new Date(examForm.examDate) < today) { toast.error('Cannot set an exam date in the past'); return; }
    const { data, error } = await supabase.from('exam_dates').upsert(
      {
        course_id: examForm.courseId,
        exam_date: examForm.examDate,
        exam_type: examForm.examType,
        label: examForm.label || null,
        created_by: user.id,
      },
      { onConflict: 'course_id,exam_type' }
    ).select().single();
    if (error) { toast.error('Failed to save exam date'); return; }
    setExamDates(prev => {
      const filtered = prev.filter(e => !(e.course_id === examForm.courseId && e.exam_type === examForm.examType));
      return [...filtered, data];
    });
    toast.success('Exam date saved');
    setExamForm({ courseId: '', examDate: '', examType: 'main', label: '' });
  };

  const deleteExamDate = async (id: string) => {
    await supabase.from('exam_dates').delete().eq('id', id);
    setExamDates(prev => prev.filter(e => e.id !== id));
    toast.success('Exam date removed');
  };

  // ── Academic events helpers ────────────────────────────────────────────────
  const handleAddAcademicEvent = async () => {
    if (!evtForm.title || !evtForm.startDate) { toast.error('Title and start date required'); return; }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (new Date(evtForm.startDate) < today) { toast.error('Start date cannot be in the past'); return; }
    const yearLevels = evtForm.yearLevels
      ? evtForm.yearLevels.split(',').map(s => parseInt(s.trim())).filter(n => !isNaN(n) && n >= 1 && n <= 4)
      : [];
    const { data, error } = await supabase.from('academic_events').insert({
      title: evtForm.title,
      description: evtForm.description || null,
      event_type: evtForm.eventType,
      start_date: evtForm.startDate,
      end_date: evtForm.endDate || null,
      year_levels: yearLevels.length > 0 ? yearLevels : null,
      created_by: user.id,
    }).select().single();
    if (error) { toast.error('Failed to save event'); return; }
    setAcademicEvents(prev => [...prev, data].sort((a, b) => a.start_date.localeCompare(b.start_date)));
    toast.success('Academic event saved');
    setEvtForm({ title: '', description: '', eventType: 'other', startDate: '', endDate: '', yearLevels: '' });
  };

  const deleteAcademicEvent = async (id: string) => {
    await supabase.from('academic_events').delete().eq('id', id);
    setAcademicEvents(prev => prev.filter(e => e.id !== id));
    toast.success('Event removed');
  };

  // ── About page helper ──────────────────────────────────────────────────────
  const saveAboutPage = async () => {
    if (!aboutForm.founderName.trim() || !aboutForm.founderStory.trim()) {
      toast.error('Name and story are required');
      return;
    }
    setAboutSaving(true);
    const { data, error } = await supabase.from('about_page_content').update({
      founder_name: aboutForm.founderName.trim(),
      founder_title: aboutForm.founderTitle.trim(),
      founder_photo_url: aboutForm.founderPhotoUrl.trim() || null,
      founder_story: aboutForm.founderStory.trim(),
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    }).eq('id', 'main').select().single();
    setAboutSaving(false);
    if (error) { toast.error('Failed to save About page'); return; }
    setAboutUpdatedAt(data.updated_at);
    toast.success('About page updated — live now');
  };

  // Photo uploads are saved immediately (unlike the text fields, which wait for
  // "Save Changes") — same pattern as the avatar uploader on the Profile page.
  const handleAboutPhotoUploaded = async (url: string | null) => {
    setAboutForm(p => ({ ...p, founderPhotoUrl: url || '' }));
    const { data, error } = await supabase.from('about_page_content').update({
      founder_photo_url: url,
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    }).eq('id', 'main').select().single();
    if (error) { toast.error('Failed to save photo'); return; }
    setAboutUpdatedAt(data.updated_at);
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <Layout>
      <div className="container mx-auto px-4 py-8 max-w-5xl">
        <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
          <h1 className="text-3xl font-bold text-foreground">Admin Dashboard</h1>
          {AI_V2 && (
            <Link to="/admin/lesson-cards" className="px-4 py-2 rounded-xl border border-border text-sm text-muted-foreground hover:border-primary hover:text-primary">
              Lesson cards
            </Link>
          )}
          <button onClick={() => log.download()}
            className="flex items-center gap-2 px-4 py-2 rounded-xl border border-border text-sm text-muted-foreground hover:border-primary hover:text-primary transition-colors font-mono">
            <Download className="h-4 w-4" /> Download Log
            {log.errorCount > 0 && <span className="ml-1 px-1.5 py-0.5 rounded-full bg-destructive/20 text-destructive text-xs font-bold">{log.errorCount} err</span>}
          </button>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
          {[
            { label: 'Users', value: stats.totalUsers },
            { label: 'Contributions', value: stats.totalContribs },
            { label: 'Study Notes', value: stats.totalNotes },
            { label: 'Pending', value: stats.pendingCount },
          ].map(s => (
            <div key={s.label} className="card-cyber p-4 text-center">
              <p className="text-2xl font-bold text-foreground">{s.value}</p>
              <p className="text-xs text-muted-foreground">{s.label}</p>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mb-6 flex-wrap">
          {tabs.map(t => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`px-3 py-2 text-sm rounded-lg transition-colors flex items-center gap-1.5 ${tab === t.key ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground hover:text-foreground'}`}>
              {t.label}
              {t.count !== undefined && t.count > 0 && <span className="bg-primary/20 text-primary px-1.5 py-0.5 rounded-full text-xs">{t.count}</span>}
              {t.dot && <span className="w-2 h-2 rounded-full bg-destructive flex-shrink-0" />}
            </button>
          ))}
        </div>

        {tab === 'lecturer-invites' && <LecturerInvitesPanel />}

        {/* ── Pending Users ──────────────────────────────────────────────────── */}
        {tab === 'pending-users' && (
          <div className="space-y-3">
            {pendingUsers.length === 0 ? <p className="text-muted-foreground text-sm">No pending users.</p>
              : pendingUsers.map(u => (
                <div key={u.id} className="card-cyber p-4 flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <p className="font-semibold text-foreground">{u.display_name}</p>
                    <p className="text-xs text-muted-foreground">{u.mat_number} · Year {u.year_level}</p>
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    <button onClick={() => verifyUser(u.id)} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs min-h-[34px]">Verify</button>
                    {rejectTarget === u.id ? (
                      <div className="flex gap-1">
                        <input value={rejectNote} onChange={e => setRejectNote(e.target.value)} placeholder="Reason..." className="px-2 py-1 rounded bg-background border border-border text-xs w-32" />
                        <button onClick={() => { rejectUser(u.id, rejectNote); setRejectTarget(null); setRejectNote(''); }} className="px-2 py-1 rounded bg-destructive text-destructive-foreground text-xs">Confirm</button>
                        <button onClick={() => setRejectTarget(null)} className="px-2 py-1 rounded bg-secondary text-xs">Cancel</button>
                      </div>
                    ) : (
                      <button onClick={() => setRejectTarget(u.id)} className="px-3 py-1.5 rounded-lg border border-destructive text-destructive text-xs min-h-[34px]">Reject</button>
                    )}
                  </div>
                </div>
              ))}
          </div>
        )}

        {/* ── All Users ──────────────────────────────────────────────────────── */}
        {tab === 'all-users' && (
          <div className="space-y-3">
            {allUsers.map(u => (
              <div key={u.id} className="card-cyber p-4 flex items-center justify-between flex-wrap gap-3">
                <div>
                  <p className="font-semibold text-foreground">{u.display_name} <span className="text-xs text-muted-foreground">({u.mat_number})</span></p>
                  <p className="text-xs text-muted-foreground">Year {u.year_level} · {u.tier} · {u.status}</p>
                </div>
                <div className="flex gap-2 flex-wrap">
                  {u.tier !== 'admin' && <button onClick={() => promoteToAdmin(u.id)} className="text-xs px-2 py-1.5 rounded bg-secondary text-muted-foreground hover:text-foreground min-h-[32px]">→ Admin</button>}
                  {u.tier === 'admin' && u.id !== user.id && <button onClick={() => demoteFromAdmin(u.id)} className="text-xs px-2 py-1.5 rounded bg-secondary text-muted-foreground hover:text-foreground min-h-[32px]">Demote</button>}
                  {u.tier === 'verified_student' && <button onClick={() => promoteToTrusted(u.id)} className="text-xs px-2 py-1.5 rounded bg-secondary text-muted-foreground hover:text-foreground min-h-[32px]">→ Trusted</button>}
                  {u.tier === 'trusted_contributor' && <button onClick={() => demoteFromTrusted(u.id)} className="text-xs px-2 py-1.5 rounded bg-secondary text-muted-foreground hover:text-foreground min-h-[32px]">Demote</button>}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ── Contributions ──────────────────────────────────────────────────── */}
        {tab === 'contributions' && (() => {
          const STATUS_FILTERS = ['all', 'ai_accepted', 'admin_approved', 'ai_rejected', 'under_review'];
          const STATUS_LABELS: Record<string, string> = {
            all: 'All', ai_accepted: 'Pending Review', admin_approved: 'Approved',
            ai_rejected: 'AI Rejected', under_review: 'Under Review',
          };
          const STATUS_COLORS: Record<string, string> = {
            ai_accepted: 'text-yellow-400 border-yellow-400/30',
            admin_approved: 'text-green-400 border-green-400/30',
            ai_rejected: 'text-destructive border-destructive/30',
            under_review: 'text-muted-foreground border-border',
          };
          const filtered = allContribs
            .filter(c => contribFilter === 'all' || c.status === contribFilter)
            .filter(c => contribCourseFilter === 'all' || c.courseId === contribCourseFilter)
            .filter(c => !contribNameSearch || c.authorName?.toLowerCase().includes(contribNameSearch.toLowerCase()));

          return (
            <div className="space-y-4">
              {/* Status filter tabs */}
              <div className="flex gap-1.5 flex-wrap">
                {STATUS_FILTERS.map(f => (
                  <button key={f} onClick={() => setContribFilter(f)}
                    className={`px-3 py-1.5 rounded-lg text-xs transition-colors min-h-[34px] ${contribFilter === f ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground hover:text-foreground'}`}>
                    {STATUS_LABELS[f]}
                    {f !== 'all' && <span className="ml-1.5 opacity-70">({allContribs.filter(c => c.status === f).length})</span>}
                    {f === 'all' && <span className="ml-1.5 opacity-70">({allContribs.length})</span>}
                  </button>
                ))}
              </div>

              {/* Course filter + name search */}
              <div className="flex gap-2 flex-wrap">
                <select
                  value={contribCourseFilter}
                  onChange={e => setContribCourseFilter(e.target.value)}
                  className="flex-1 min-w-[160px] px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:outline-none focus:border-primary"
                >
                  <option value="all">All courses</option>
                  {activeCourses.map(c => (
                    <option key={c.id} value={c.id}>{c.code} — {c.title}</option>
                  ))}
                </select>
                <input
                  value={contribNameSearch}
                  onChange={e => setContribNameSearch(e.target.value)}
                  placeholder="Search by author name…"
                  className="flex-1 min-w-[160px] px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                />
                {(contribCourseFilter !== 'all' || contribNameSearch) && (
                  <button
                    onClick={() => { setContribCourseFilter('all'); setContribNameSearch(''); }}
                    className="px-3 py-2 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground min-h-[40px]"
                  >
                    Clear
                  </button>
                )}
              </div>

              {filtered.length === 0
                ? <p className="text-muted-foreground text-sm py-4">No contributions in this category.</p>
                : filtered.map(c => {
                  const isExpanded = expandedContrib === c.id;
                  const isEditing = editTarget === c.id;
                  const isPdf = c.contentType === 'pdf';
                  const previewText = c.content?.slice(0, 200) ?? '';

                  return (
                    <div key={c.id} className="card-cyber p-4">
                      {/* Header */}
                      <div className="flex items-start justify-between gap-2 mb-1">
                        {editingTitleId === c.id ? (
                          <div className="flex items-center gap-1.5 flex-1 min-w-0">
                            <input
                              autoFocus
                              value={editingTitleValue}
                              onChange={e => setEditingTitleValue(e.target.value)}
                              onKeyDown={async e => {
                                if (e.key === 'Enter') {
                                  const trimmed = editingTitleValue.trim();
                                  if (!trimmed) return;
                                  const { error } = await supabase.from('contributions').update({ title: trimmed }).eq('id', c.id);
                                  if (error) toast.error('Failed to update title');
                                  else {
                                    setTitleOverrides(prev => ({ ...prev, [c.id]: trimmed }));
                                    toast.success('Title updated');
                                    setEditingTitleId(null);
                                  }
                                }
                                if (e.key === 'Escape') setEditingTitleId(null);
                              }}
                              className="flex-1 min-w-0 px-2 py-0.5 rounded bg-background border border-primary text-foreground text-sm focus:outline-none"
                            />
                            <button
                              onClick={async () => {
                                const trimmed = editingTitleValue.trim();
                                if (!trimmed) return;
                                const { error } = await supabase.from('contributions').update({ title: trimmed }).eq('id', c.id);
                                if (error) toast.error('Failed to update title');
                                else {
                                  setTitleOverrides(prev => ({ ...prev, [c.id]: trimmed }));
                                  toast.success('Title updated');
                                  setEditingTitleId(null);
                                }
                              }}
                              className="text-xs px-2 py-0.5 rounded bg-primary text-primary-foreground flex-shrink-0">Save</button>
                            <button onClick={() => setEditingTitleId(null)} className="text-xs px-2 py-0.5 rounded border border-border text-muted-foreground flex-shrink-0">✕</button>
                          </div>
                        ) : (
                          <div className="flex items-start gap-1.5 flex-1 min-w-0">
                            <h4 className="font-semibold text-foreground text-sm leading-snug flex-1 line-clamp-2 break-words min-w-0">
                              {titleOverrides[c.id] ?? c.title}
                            </h4>
                            <button
                              onClick={() => { setEditingTitleId(c.id); setEditingTitleValue(titleOverrides[c.id] ?? c.title); }}
                              title="Edit title"
                              className="flex-shrink-0 text-muted-foreground hover:text-foreground transition-colors mt-0.5">
                              <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                            </button>
                          </div>
                        )}
                        <span className={`text-xs px-2 py-0.5 rounded border flex-shrink-0 ${STATUS_COLORS[c.status] ?? 'text-muted-foreground border-border'}`}>
                          {STATUS_LABELS[c.status] ?? c.status}
                        </span>
                      </div>

                      <p className="text-xs text-muted-foreground mb-2 flex items-center gap-2 flex-wrap">
                        <span>by {c.authorName}</span>
                        <span>·</span>
                        {/* Material type — admin can change inline (updates contribution_type in DB) */}
                        <select
                          value={contributionTypeOverrides[c.id] ?? c.contributionType ?? 'class_notes'}
                          onChange={async (e) => {
                            const newType = e.target.value;
                            const { error } = await supabase
                              .from('contributions')
                              .update({ contribution_type: newType })
                              .eq('id', c.id);
                            if (error) toast.error('Failed to update material type');
                            else {
                              setContributionTypeOverrides(prev => ({ ...prev, [c.id]: newType }));
                              toast.success('Material type updated');
                            }
                          }}
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border-0 outline-none cursor-pointer ${
                            (contributionTypeOverrides[c.id] ?? c.contributionType) === 'study_note'
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : (contributionTypeOverrides[c.id] ?? c.contributionType) === 'exam_past_questions'
                              ? 'bg-orange-500/20 text-orange-400'
                              : (contributionTypeOverrides[c.id] ?? c.contributionType) === 'assignment'
                              ? 'bg-purple-500/20 text-purple-400'
                              : (contributionTypeOverrides[c.id] ?? c.contributionType) === 'class_notes'
                              ? 'bg-cyan-500/20 text-cyan-400'
                              : 'bg-secondary text-muted-foreground'
                          }`}
                        >
                          <option value="class_notes">📝 Class Notes</option>
                          <option value="study_note">📖 Study Guide</option>
                          <option value="exam_past_questions">📋 Past Exam/Test</option>
                          <option value="assignment">📂 Assignment</option>
                          <option value="other">📎 Other</option>
                        </select>
                        <span>·</span>
                        <span>{new Date(c.submittedAt).toLocaleDateString()}</span>
                      </p>

                      {/* Content — editable if editing, expandable otherwise */}
                      {isEditing ? (
                        <textarea
                          value={editContent}
                          onChange={e => setEditContent(e.target.value)}
                          rows={8}
                          className="w-full px-3 py-2 rounded-lg bg-background border border-primary text-sm text-foreground focus:outline-none resize-y mb-2 font-mono"
                        />
                      ) : (
                        <div className="mb-2">
                          {isPdf && c.pdfUrl ? (
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground line-clamp-2">{previewText}…</p>
                              <a href={c.pdfUrl} target="_blank" rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                                <ExternalLink className="w-3 h-3" /> View document
                              </a>
                            </div>
                          ) : (
                            <div>
                              <p className="text-sm text-muted-foreground whitespace-pre-line">
                                {isExpanded ? c.content : previewText + (c.content?.length > 200 ? '…' : '')}
                              </p>
                              {c.content?.length > 200 && (
                                <button onClick={() => setExpandedContrib(isExpanded ? null : c.id)}
                                  className="flex items-center gap-1 text-xs text-primary hover:underline mt-1">
                                  {isExpanded ? <><ChevronUp className="w-3 h-3" /> Show less</> : <><ChevronDown className="w-3 h-3" /> Read more</>}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* AI rejection reason — shown on ai_rejected */}
                      {c.status === 'ai_rejected' && c.aiRejectionReason && (
                        <div className="mb-2 p-2.5 rounded-lg bg-destructive/8 border border-destructive/20">
                          <p className="text-xs font-medium text-destructive mb-0.5">AI rejection reason:</p>
                          <p className="text-xs text-muted-foreground">{c.aiRejectionReason}</p>
                        </div>
                      )}

                      {/* Extraction failure — the source document produced no usable content,
                          almost always equations/diagrams rendered as images. Shown regardless
                          of approval status since extraction runs after approval. */}
                      {c.extraction_status === 'failed_low_quality' && (
                        <div className="mb-2 p-2.5 rounded-lg bg-amber-500/8 border border-amber-500/20">
                          <p className="text-xs font-medium text-amber-500 mb-0.5">⚠ Extraction produced no usable content:</p>
                          <p className="text-xs text-muted-foreground">{c.extractionFailureReason || 'The source document had no real extractable text — likely equations/diagrams rendered as images. Ask the contributor to re-upload.'}</p>
                        </div>
                      )}

                      {/* Action buttons */}
                      <div className="flex gap-2 flex-wrap mt-3 pt-3 border-t border-border/50">
                        {/* Approve actions — for ai_accepted AND ai_rejected (admin override) */}
                        {(c.status === 'ai_accepted' || c.status === 'ai_rejected') && !isEditing && (
                          <>
                            {c.status === 'ai_rejected' && (
                              <span className="text-[10px] text-amber-400 font-mono self-center mr-1">⚠ AI rejected — review before approving</span>
                            )}
                            <button onClick={() => adminApprove(c.id, 'accepted_as_is', user.display_name)}
                              className={`px-3 py-1.5 rounded-lg text-primary-foreground text-xs min-h-[34px] ${c.status === 'ai_rejected' ? 'bg-amber-600 hover:bg-amber-500' : 'bg-primary'}`}>
                              {c.status === 'ai_rejected' ? 'Override & Approve' : 'Approve'}
                            </button>
                            {/* Accept with edits — open editor first, then approve */}
                            <button onClick={() => { setEditTarget(c.id); setEditContent(c.content ?? ''); }}
                              className="px-3 py-1.5 rounded-lg bg-primary/70 text-primary-foreground text-xs min-h-[34px]">
                              Edit & Approve
                            </button>
                          </>
                        )}

                        {/* Save edits button */}
                        {isEditing && (
                          <>
                            <button onClick={async () => {
                              await supabase.from('contributions').update({ content: editContent }).eq('id', c.id);
                              adminApprove(c.id, 'accepted_with_edits', user.display_name);
                              setEditTarget(null); setEditContent('');
                            }} className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs min-h-[34px]">
                              Save & Approve
                            </button>
                            <button onClick={() => { setEditTarget(null); setEditContent(''); }}
                              className="px-3 py-1.5 rounded-lg bg-secondary text-muted-foreground text-xs min-h-[34px]">
                              Cancel
                            </button>
                          </>
                        )}

                        {/* Reject — for ai_accepted; not shown for ai_rejected (already rejected) */}
                        {c.status === 'ai_accepted' && !isEditing && (
                          contribRejectTarget === c.id ? (
                            <div className="flex gap-1">
                              <input value={contribRejectReason} onChange={e => setContribRejectReason(e.target.value)}
                                placeholder="Reason..." className="px-2 py-1 rounded bg-background border border-border text-xs w-32" />
                              <button onClick={() => { adminReject(c.id, contribRejectReason, user.display_name); setContribRejectTarget(null); setContribRejectReason(''); }}
                                className="px-2 py-1 rounded bg-destructive text-destructive-foreground text-xs">Reject</button>
                              <button onClick={() => setContribRejectTarget(null)} className="px-2 py-1 rounded bg-secondary text-xs">Cancel</button>
                            </div>
                          ) : (
                            <button onClick={() => setContribRejectTarget(c.id)}
                              className="px-3 py-1.5 rounded-lg border border-destructive text-destructive text-xs min-h-[34px]">
                              Reject
                            </button>
                          )
                        )}

                        {/* Delete — always visible */}
                        {!isEditing && (
                          <button onClick={() => {
                            if (confirm(`Delete "${c.title}"? This cannot be undone.`)) adminDelete(c.id);
                          }} className="ml-auto p-1.5 rounded-lg text-muted-foreground hover:text-destructive transition-colors min-h-[34px]" title="Delete contribution">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              }
            </div>
          );
        })()}

        {/* ── Courses ────────────────────────────────────────────────────────── */}
        {tab === 'courses' && (
          <div>
            {/* Add course form */}
            <div className="card-cyber p-5 mb-6">
              <div className="flex items-center gap-2 mb-4">
                <Plus className="w-4 h-4 text-primary" />
                <h3 className="font-semibold text-foreground">Add New Course</h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                <input value={courseForm.code} onChange={e => setCourseForm(p => ({ ...p, code: e.target.value }))} placeholder="Code (e.g. CYB 302)" className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none" />
                <input value={courseForm.title} onChange={e => setCourseForm(p => ({ ...p, title: e.target.value }))} placeholder="Title" className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none" />
                <input value={courseForm.description} onChange={e => setCourseForm(p => ({ ...p, description: e.target.value }))} placeholder="Description (optional)" className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none sm:col-span-2" />
                <select value={courseForm.yearLevel} onChange={e => setCourseForm(p => ({ ...p, yearLevel: e.target.value }))} className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground">
                  {[1, 2, 3, 4].map(y => <option key={y} value={y}>Year {y}</option>)}
                </select>
                <select value={courseForm.semester} onChange={e => setCourseForm(p => ({ ...p, semester: e.target.value }))} className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground">
                  <option value="1">Semester 1</option>
                  <option value="2">Semester 2</option>
                </select>
              </div>
              <button onClick={handleAddCourse} className="px-5 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium min-h-[40px] hover:bg-primary/90 transition-colors">
                Add Course
              </button>
            </div>

            {/* Active / Archived toggle */}
            <div className="flex gap-2 mb-4">
              <button onClick={() => setCourseTab('active')} className={`px-4 py-2 rounded-lg text-sm transition-colors ${courseTab === 'active' ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'}`}>
                Active ({activeCourses.length})
              </button>
              <button onClick={() => setCourseTab('archived')} className={`px-4 py-2 rounded-lg text-sm transition-colors ${courseTab === 'archived' ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'}`}>
                Archived ({archivedCourses.length})
              </button>
            </div>

            {courseTab === 'archived' && archivedCourses.length > 0 && (
              <div className="mb-4 p-3 rounded-lg bg-yellow-500/10 border border-yellow-500/20 text-xs text-yellow-400">
                ℹ️ Archived courses are hidden from students but all contributions, study notes, and past questions are fully preserved. Restore a course to bring it back instantly.
              </div>
            )}

            {/* Course list */}
            <div className="space-y-3">
              {(courseTab === 'active' ? activeCourses : archivedCourses).map(c => (
                <div key={c.id} className="card-cyber p-4">
                  {editingCourse === c.id ? (
                    // ── Edit mode ──────────────────────────────────────────
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input value={editForm.code} onChange={e => setEditForm(p => ({ ...p, code: e.target.value }))} className="px-3 py-2 rounded-lg bg-background border border-primary text-sm text-foreground focus:outline-none" placeholder="Code" />
                        <input value={editForm.title} onChange={e => setEditForm(p => ({ ...p, title: e.target.value }))} className="px-3 py-2 rounded-lg bg-background border border-primary text-sm text-foreground focus:outline-none" placeholder="Title" />
                        <input value={editForm.description} onChange={e => setEditForm(p => ({ ...p, description: e.target.value }))} className="px-3 py-2 rounded-lg bg-background border border-primary text-sm text-foreground focus:outline-none sm:col-span-2" placeholder="Description" />
                        <select value={editForm.yearLevel} onChange={e => setEditForm(p => ({ ...p, yearLevel: e.target.value }))} className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground">
                          {[1, 2, 3, 4].map(y => <option key={y} value={y}>Year {y}</option>)}
                        </select>
                        <select value={editForm.semester} onChange={e => setEditForm(p => ({ ...p, semester: e.target.value }))} className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground">
                          <option value="1">Semester 1</option>
                          <option value="2">Semester 2</option>
                        </select>
                      </div>
                      <div className="flex gap-2">
                        <button onClick={() => saveEdit(c.id)} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs min-h-[34px]"><Check className="w-3.5 h-3.5" /> Save</button>
                        <button onClick={() => setEditingCourse(null)} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-secondary text-muted-foreground text-xs min-h-[34px]"><X className="w-3.5 h-3.5" /> Cancel</button>
                      </div>
                    </div>
                  ) : (
                    // ── View mode ──────────────────────────────────────────
                    <div className="flex flex-col gap-2 min-w-0 overflow-hidden">
                      <div className="min-w-0 overflow-hidden">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="badge-code flex-shrink-0">{c.code}</span>
                          <span className="font-semibold text-foreground text-sm break-all">{c.title}</span>
                          {!c.visible && c.active && <span className="text-xs text-yellow-400 border border-yellow-400/30 px-1.5 py-0.5 rounded">Hidden</span>}
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">Year {c.yearLevel} · Semester {c.semester}</p>
                        {c.description && <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{c.description}</p>}
                      </div>
                      <div className="flex gap-1.5 flex-wrap">
                        {c.active ? (
                          <>
                            <button onClick={() => startEdit(c)} title="Edit" className="p-2 rounded-lg bg-secondary text-muted-foreground hover:text-foreground transition-colors min-h-[34px]"><Edit2 className="w-3.5 h-3.5" /></button>
                            <button onClick={() => toggleVisibility(c.id)} title={c.visible ? 'Hide from students' : 'Show to students'} className="p-2 rounded-lg bg-secondary text-muted-foreground hover:text-foreground transition-colors min-h-[34px]">
                              {c.visible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                            <button onClick={() => archiveCourse(c.id)} title="Archive course (preserves all data)" className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-orange-400/40 text-orange-400 text-xs hover:bg-orange-400/10 transition-colors min-h-[34px]">
                              <Archive className="w-3.5 h-3.5" /> Archive
                            </button>
                          </>
                        ) : (
                          <button onClick={() => restoreCourse(c.id)} title="Restore course" className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary/10 border border-primary/30 text-primary text-xs hover:bg-primary/20 transition-colors min-h-[34px]">
                            <ArchiveRestore className="w-3.5 h-3.5" /> Restore
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {(courseTab === 'active' ? activeCourses : archivedCourses).length === 0 && (
                <p className="text-muted-foreground text-sm text-center py-8">
                  {courseTab === 'active' ? 'No active courses.' : 'No archived courses.'}
                </p>
              )}
            </div>
          </div>
        )}

        {/* ── Study Notes ────────────────────────────────────────────────────── */}
        {tab === 'study-notes' && (
          <div className="space-y-3">
            {activeCourses.map(c => {
              const note = studyNotes[c.id];
              const approved = contributions.filter(x => x.courseId === c.id && x.status === 'admin_approved');
              const ready      = approved.filter(x => x.extraction_status === 'complete').length;
              const inProgress = approved.filter(x => x.extraction_status === 'in_progress').length;
              const failed     = approved.filter(x => x.extraction_status === 'failed_low_quality').length;
              // Study guides don't go through extract-concepts — don't count them as legacy
              const legacy     = approved.filter(x => !x.extraction_status && x.contributionType !== 'study_note').length;
              const total      = approved.length;
              // Find all study guide contributions for this course
              const studyGuides = approved.filter(x => (contributionTypeOverrides[x.id] ?? x.contributionType) === 'study_note');

              return (
                <div key={c.id} className="card-cyber p-4 space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-3">
                    <div>
                      <span className="badge-code mr-2">{c.code}</span>
                      <span className="text-foreground text-sm line-clamp-1 break-words">{c.title}</span>
                      {note
                        ? <span className="text-xs text-primary ml-2">Generated {new Date(note.generatedAt).toLocaleDateString()}</span>
                        : <span className="text-xs text-muted-foreground ml-2">Not generated</span>}
                    </div>
                    <div className="flex gap-2 flex-wrap">
                      {/* Extract Topics — available whenever a study note exists */}
                      {note && (
                        <button
                          onClick={async () => {
                            if (extractingId === c.id) return;
                            setExtractingId(c.id);
                            try {
                              const res = await supabase.functions.invoke('extract-topics', {
                                body: { courseId: c.id },
                              });
                              if (res.error) {
                                toast.error(`Topic extraction failed: ${res.error.message}`);
                              } else {
                                toast.success(`Extracted ${res.data?.count ?? 0} topics for ${c.code}`);
                              }
                            } finally {
                              setExtractingId(null);
                            }
                          }}
                          disabled={isAutoGenerating || extractingId === c.id}
                          className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 disabled:opacity-50 min-h-[34px] transition-colors">
                          {extractingId === c.id ? (
                            <>
                              <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24" fill="none">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z"/>
                              </svg>
                              Extracting…
                            </>
                          ) : '⬡ Extract Topics'}
                        </button>
                      )}

                      {/* Use Study Guide(s) directly — bypasses AI entirely */}
                      {studyGuides.length > 0 && (
                        <button
                          onClick={async () => {
                            if (useStudyGuideId === c.id) return;
                            setUseStudyGuideId(c.id);
                            try {
                              const sorted = [...studyGuides].sort((a, b) => a.title.localeCompare(b.title));
                              const combined = sorted
                                .map(sg => (sg.content ?? '').trim())
                                .filter(Boolean)
                                .join('\n\n' + '═'.repeat(72) + '\n\n');
                              const { error } = await supabase.from('study_notes').upsert({
                                course_id: c.id,
                                content: combined,
                                source_count: sorted.length,
                                generated_at: new Date().toISOString(),
                                included_contribution_ids: sorted.map(sg => sg.id),
                              }, { onConflict: 'course_id' });
                              if (error) throw error;
                              toast.success(`Study note for ${c.code} set from ${sorted.length} study guide(s) — no AI used`);
                            } catch (e: any) {
                              toast.error(`Failed: ${e.message}`);
                            } finally {
                              setUseStudyGuideId(null);
                            }
                          }}
                          disabled={useStudyGuideId === c.id}
                          className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 disabled:opacity-50 min-h-[34px] transition-colors">
                          {useStudyGuideId === c.id ? (
                            <>
                              <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24" fill="none">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z"/>
                              </svg>
                              Setting…
                            </>
                          ) : `📖 Use Study Guide${studyGuides.length > 1 ? `s (${studyGuides.length})` : ''}`}
                        </button>
                      )}

                      <button onClick={() => forceRegenerateStudyNote(c.id)} disabled={isAutoGenerating}
                        className="text-xs px-3 py-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 disabled:opacity-50 min-h-[34px]">
                        {isAutoGenerating ? 'Generating...' : '⟳ Generate'}
                      </button>
                    </div>
                  </div>

                  {/* Extraction status bar — only shown when there are approved contributions */}
                  {total > 0 && (
                    <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                      <span className="text-primary font-medium">
                        {ready}/{total} extracted
                      </span>
                      {inProgress > 0 && (
                        <span className="inline-flex items-center gap-2">
                          <span className="text-yellow-400 animate-pulse">⏳ {inProgress} stuck in processing</span>
                          {/* Reset stuck button — unblocks force generate */}
                          <button
                            onClick={async () => {
                              if (resetStuckId === c.id) return;
                              setResetStuckId(c.id);
                              try {
                                const { error } = await supabase
                                  .from('contributions')
                                  .update({ extraction_status: null })
                                  .eq('course_id', c.id)
                                  .eq('extraction_status', 'in_progress');
                                if (error) throw error;
                                toast.success(`Reset ${inProgress} stuck contribution(s) for ${c.code} — you can now force generate`);
                              } catch (e: any) {
                                toast.error(`Reset failed: ${e.message}`);
                              } finally {
                                setResetStuckId(null);
                              }
                            }}
                            disabled={resetStuckId === c.id}
                            className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded border border-orange-400/30 text-orange-400 hover:bg-orange-400/10 disabled:opacity-50 transition-colors">
                            {resetStuckId === c.id ? (
                              <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24" fill="none">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z"/>
                              </svg>
                            ) : '↺ Reset Stuck'}
                          </button>
                        </span>
                      )}
                      {legacy > 0 && (
                        <span className="text-orange-400">
                          ⚠ {legacy} legacy — will extract on next Generate
                        </span>
                      )}
                      {failed > 0 && (
                        <span className="text-destructive">
                          ✕ {failed} failed — no usable content, see contribution below
                        </span>
                      )}
                      {ready === total && total > 0 && (
                        <span className="text-green-400">✓ All ready</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* ── Topic Flags ────────────────────────────────────────────────────── */}
        {tab === 'topic-flags' && (
          <div>
            <div className="flex items-center gap-2 mb-4">
              <Flag className="w-4 h-4 text-primary" />
              <p className="text-sm text-muted-foreground">Students anonymously flag topics they struggle with. Use this to prioritise which course material needs improvement.</p>
            </div>
            {flagsLoading ? (
              <p className="text-muted-foreground text-sm animate-pulse">Loading flags...</p>
            ) : topicFlags.length === 0 ? (
              <p className="text-muted-foreground text-sm">No topic flags yet. Flags appear when students click "I don't understand this" on course pages.</p>
            ) : (
              <div className="space-y-2">
                {topicFlags.map((f, i) => {
                  const course = allCourses.find(c => c.id === f.course_id);
                  const maxCount = topicFlags[0]?.count || 1;
                  return (
                    <div key={i} className="card-cyber p-4 flex items-center gap-4">
                      <div className="w-8 text-center">
                        <span className={`text-lg font-bold ${f.count >= 10 ? 'text-red-400' : f.count >= 5 ? 'text-yellow-400' : 'text-primary'}`}>
                          {f.count}
                        </span>
                      </div>
                      <div className="flex-1">
                        <p className="text-sm font-medium text-foreground">{f.topic_name}</p>
                        <p className="text-xs text-muted-foreground">{course?.code ?? f.course_id} — {course?.title}</p>
                        <div className="mt-1.5 bg-secondary rounded-full h-1.5 overflow-hidden">
                          <div className="h-full bg-primary rounded-full" style={{ width: `${(f.count / maxCount) * 100}%` }} />
                        </div>
                      </div>
                      {f.count >= 5 && (
                        <span className="text-xs px-2 py-1 rounded-full bg-red-400/10 text-red-400 border border-red-400/20">High priority</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── Exam Dates ─────────────────────────────────────────────────────── */}
        {tab === 'exam-dates' && (
          <div>
            <div className="card-cyber p-5 mb-6">
              <div className="flex items-center gap-2 mb-4">
                <Calendar className="w-4 h-4 text-primary" />
                <h3 className="font-semibold text-foreground">Set Exam Date</h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                <select value={examForm.courseId} onChange={e => setExamForm(p => ({ ...p, courseId: e.target.value }))} className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none">
                  <option value="">Select course...</option>
                  {activeCourses.map(c => <option key={c.id} value={c.id}>{c.code} — {c.title}</option>)}
                </select>
                <input type="date" value={examForm.examDate} min={new Date().toISOString().split('T')[0]} onChange={e => setExamForm(p => ({ ...p, examDate: e.target.value }))} className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none" />
                <select value={examForm.examType} onChange={e => setExamForm(p => ({ ...p, examType: e.target.value }))} className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground">
                  <option value="main">Main Exam</option>
                  <option value="test">Mid-semester Test</option>
                  <option value="supplementary">Supplementary</option>
                  <option value="assignment">Assignment Deadline</option>
                </select>
                <input value={examForm.label} onChange={e => setExamForm(p => ({ ...p, label: e.target.value }))} placeholder="Label (optional, e.g. '2nd CA Test')" className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none" />
              </div>
              <button onClick={handleAddExamDate} className="px-5 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium min-h-[40px] hover:bg-primary/90 transition-colors">
                Save Exam Date
              </button>
            </div>

            {examLoading ? <p className="text-muted-foreground text-sm animate-pulse">Loading...</p>
              : examDates.length === 0 ? <p className="text-muted-foreground text-sm">No exam dates set yet.</p>
                : (
                  <div className="space-y-3">
                    {examDates.map(e => {
                      const course = allCourses.find(c => c.id === e.course_id);
                      const days = Math.ceil((new Date(e.exam_date).getTime() - Date.now()) / 86400000);
                      return (
                        <div key={e.id} className="card-cyber p-4 flex items-center justify-between flex-wrap gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="badge-code">{course?.code ?? e.course_id}</span>
                              <span className="text-sm font-medium text-foreground">{e.label || e.exam_type}</span>
                            </div>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              {new Date(e.exam_date).toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                              {days > 0 ? ` · ${days} days away` : days === 0 ? ' · TODAY' : ' · Past'}
                            </p>
                          </div>
                          <button onClick={() => deleteExamDate(e.id)} className="text-xs px-2.5 py-1.5 rounded-lg border border-destructive/40 text-destructive hover:bg-destructive/10 transition-colors min-h-[34px]">Remove</button>
                        </div>
                      );
                    })}
                  </div>
                )}
          </div>
        )}

        {/* ── Academic Calendar ─────────────────────────────────────────────── */}
        {tab === 'academic-events' && (
          <div>
            <div className="card-cyber p-5 mb-6">
              <div className="flex items-center gap-2 mb-4">
                <h3 className="font-semibold text-foreground">Add Academic Event</h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                <input
                  value={evtForm.title}
                  onChange={e => setEvtForm(p => ({ ...p, title: e.target.value }))}
                  placeholder="Event title (e.g. Mid-semester Break)"
                  className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none sm:col-span-2"
                />
                <select
                  value={evtForm.eventType}
                  onChange={e => setEvtForm(p => ({ ...p, eventType: e.target.value }))}
                  className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="semester_start">Semester Start</option>
                  <option value="semester_end">Semester End</option>
                  <option value="exam_period">Exam Period</option>
                  <option value="break">Break / Holiday</option>
                  <option value="holiday">Public Holiday</option>
                  <option value="registration">Course Registration</option>
                  <option value="timetable">Timetable Release</option>
                  <option value="other">Other</option>
                </select>
                <input
                  value={evtForm.yearLevels}
                  onChange={e => setEvtForm(p => ({ ...p, yearLevels: e.target.value }))}
                  placeholder="Year levels (e.g. 1,2,3 — blank = all)"
                  className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none"
                />
                <div className="flex flex-col gap-1">
                  <label className="text-xs text-muted-foreground ml-1">Start date</label>
                  <input
                    type="date"
                    value={evtForm.startDate}
                    min={new Date().toISOString().split('T')[0]}
                    onChange={e => setEvtForm(p => ({ ...p, startDate: e.target.value }))}
                    className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs text-muted-foreground ml-1">End date (optional)</label>
                  <input
                    type="date"
                    value={evtForm.endDate}
                    min={evtForm.startDate || new Date().toISOString().split('T')[0]}
                    onChange={e => setEvtForm(p => ({ ...p, endDate: e.target.value }))}
                    className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none"
                  />
                </div>
                <textarea
                  value={evtForm.description}
                  onChange={e => setEvtForm(p => ({ ...p, description: e.target.value }))}
                  placeholder="Description (optional)"
                  rows={2}
                  className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none sm:col-span-2 resize-none"
                />
              </div>
              <button
                onClick={handleAddAcademicEvent}
                className="px-5 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium min-h-[40px] hover:bg-primary/90 transition-colors"
              >
                Save Event
              </button>
            </div>

            {evtLoading
              ? <p className="text-muted-foreground text-sm animate-pulse">Loading…</p>
              : academicEvents.length === 0
                ? <p className="text-muted-foreground text-sm">No academic events set yet.</p>
                : (
                  <div className="space-y-3">
                    {academicEvents.map(ev => {
                      const isPast = new Date(ev.start_date) < new Date();
                      return (
                        <div key={ev.id} className={`card-cyber p-4 flex items-start justify-between gap-3 ${isPast ? 'opacity-50' : ''}`}>
                          <div>
                            <div className="flex items-center gap-2 flex-wrap mb-0.5">
                              <span className="text-xs text-primary font-medium capitalize">{ev.event_type.replace(/_/g, ' ')}</span>
                              {ev.year_levels?.length ? (
                                <span className="text-xs text-muted-foreground">· {ev.year_levels.map(y => `Year ${y}`).join(', ')}</span>
                              ) : (
                                <span className="text-xs text-muted-foreground">· All levels</span>
                              )}
                            </div>
                            <p className="text-sm font-medium text-foreground">{ev.title}</p>
                            {ev.description && <p className="text-xs text-muted-foreground mt-0.5">{ev.description}</p>}
                            <p className="text-xs text-muted-foreground mt-0.5">
                              {ev.end_date && ev.end_date !== ev.start_date
                                ? `${new Date(ev.start_date).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })} — ${new Date(ev.end_date).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}`
                                : new Date(ev.start_date).toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                              {isPast && ' · Past'}
                            </p>
                          </div>
                          <button
                            onClick={() => deleteAcademicEvent(ev.id)}
                            className="text-xs px-2.5 py-1.5 rounded-lg border border-destructive/40 text-destructive hover:bg-destructive/10 transition-colors min-h-[34px] flex-shrink-0"
                          >
                            Remove
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
          </div>
        )}

        {/* ── About Page ───────────────────────────────────────────────────────── */}
        {tab === 'about-page' && (
          <div>
            <div className="card-cyber p-5">
              <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
                <h3 className="font-semibold text-foreground">Edit About Page</h3>
                <a href="/about" target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline flex items-center gap-1">
                  <ExternalLink className="h-3 w-3" /> View live page
                </a>
              </div>

              {aboutLoading ? (
                <p className="text-muted-foreground text-sm animate-pulse">Loading…</p>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="text-xs text-muted-foreground ml-1">Your name</label>
                    <input
                      value={aboutForm.founderName}
                      onChange={e => setAboutForm(p => ({ ...p, founderName: e.target.value }))}
                      placeholder="e.g. Benjamin Stanley"
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground ml-1">Title / role line</label>
                    <input
                      value={aboutForm.founderTitle}
                      onChange={e => setAboutForm(p => ({ ...p, founderTitle: e.target.value }))}
                      placeholder="e.g. 300L Cybersecurity, UNIPORT • Sole Builder"
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground ml-1 block mb-1.5">
                      Photo (shown large on the About page — leave empty for an initials avatar)
                    </label>
                    <PhotoDropUpload
                      bucket="about-page"
                      path="main/founder-photo.webp"
                      currentUrl={aboutForm.founderPhotoUrl || null}
                      onUploaded={handleAboutPhotoUploaded}
                      maxDimension={1600}
                      aspect="portrait"
                      label="Photo"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground ml-1">Why I built this (each blank line starts a new paragraph)</label>
                    <textarea
                      value={aboutForm.founderStory}
                      onChange={e => setAboutForm(p => ({ ...p, founderStory: e.target.value }))}
                      rows={8}
                      placeholder="Write your story here…"
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground focus:border-primary focus:outline-none resize-y"
                    />
                  </div>

                  <div className="flex items-center justify-between flex-wrap gap-2 pt-2">
                    <p className="text-xs text-muted-foreground">
                      {aboutUpdatedAt
                        ? `Last updated ${new Date(aboutUpdatedAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                        : 'Not saved yet'}
                    </p>
                    <button
                      onClick={saveAboutPage}
                      disabled={aboutSaving}
                      className="px-5 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium min-h-[40px] hover:bg-primary/90 transition-colors disabled:opacity-50"
                    >
                      {aboutSaving ? 'Saving…' : 'Save Changes'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Feedback ─────────────────────────────────────────────────────────── */}
        {tab === 'feedback' && (() => {
          const STATUS_LABELS: Record<string, string> = { open: 'Open', acknowledged: 'In Progress', fixed: 'Fixed' };
          const STATUS_COLORS: Record<string, string> = {
            open: 'text-amber-400 border-amber-400/30 bg-amber-400/10',
            acknowledged: 'text-blue-400 border-blue-400/30 bg-blue-400/10',
            fixed: 'text-emerald-400 border-emerald-400/30 bg-emerald-400/10',
          };
          const CATEGORY_LABELS: Record<string, string> = {
            bug: '🐛 Bug', feature: '💡 Feature', ui: '🎨 UI/UX',
            performance: '⚡ Performance', content: '📝 Content', other: '📌 Other',
          };
          const filtered = feedbackFilter === 'all' ? feedbackItems : feedbackItems.filter(f => f.status === feedbackFilter);

          return (
            <div className="space-y-4">
              {/* Filter row */}
              <div className="flex gap-1.5 flex-wrap">
                {['all', 'open', 'acknowledged', 'fixed'].map(f => (
                  <button key={f} onClick={() => setFeedbackFilter(f)}
                    className={`px-3 py-1.5 rounded-lg text-xs transition-colors min-h-[34px] capitalize ${feedbackFilter === f ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground hover:text-foreground'}`}>
                    {f === 'all' ? `All (${feedbackItems.length})` : `${STATUS_LABELS[f]} (${feedbackItems.filter(x => x.status === f).length})`}
                  </button>
                ))}
              </div>

              {feedbackLoading ? (
                <p className="text-muted-foreground text-sm py-4 animate-pulse">Loading feedback…</p>
              ) : filtered.length === 0 ? (
                <p className="text-muted-foreground text-sm py-4">No feedback in this category.</p>
              ) : filtered.map(fb => (
                <div key={fb.id} className="card-cyber p-4">
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className={`text-xs px-2 py-0.5 rounded border ${STATUS_COLORS[fb.status] ?? ''}`}>
                          {STATUS_LABELS[fb.status] ?? fb.status}
                        </span>
                        <span className="text-xs text-muted-foreground font-mono">
                          {CATEGORY_LABELS[fb.category] ?? fb.category}
                        </span>
                        {fb.page_url && (
                          <span className="text-xs text-muted-foreground font-mono">{fb.page_url}</span>
                        )}
                      </div>
                      <h4 className="font-semibold text-foreground text-sm">{fb.title}</h4>
                      <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{fb.description}</p>
                      <div className="flex items-center gap-3 mt-1.5 text-xs text-muted-foreground">
                        <span>{new Date(fb.created_at).toLocaleDateString()}</span>
                        {fb.contact_email && <span>Contact: {fb.contact_email}</span>}
                      </div>
                    </div>
                  </div>
                  {/* Actions */}
                  <div className="flex gap-2 flex-wrap mt-3 pt-3 border-t border-border/50">
                    {fb.status === 'open' && (
                      <button onClick={() => updateFeedbackStatus(fb.id, 'acknowledged')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400 text-xs hover:bg-blue-500/20 transition-colors min-h-[34px]">
                        <Clock className="w-3.5 h-3.5" /> Acknowledge
                      </button>
                    )}
                    {fb.status !== 'fixed' && (
                      <button onClick={() => updateFeedbackStatus(fb.id, 'fixed')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs hover:bg-emerald-500/20 transition-colors min-h-[34px]">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Mark Fixed
                      </button>
                    )}
                    <button onClick={() => deleteFeedback(fb.id)}
                      className="ml-auto p-1.5 rounded-lg text-muted-foreground hover:text-destructive transition-colors min-h-[34px]" title="Delete">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          );
        })()}

        {/* ── Diagnostics ─────────────────────────────────────────────────────── */}
        {tab === 'diagnostics' && (
          <LogViewerPanel />
        )}

        {/* ── Tutor call logs ─────────────────────────────────────────────────── */}
        {tab === 'tutor-call-logs' && (
          <TutorCallLogsTab />
        )}
      </div>
    </Layout>
  );
};

export default AdminDashboard;