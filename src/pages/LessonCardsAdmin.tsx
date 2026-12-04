// v2 admin: generate, review and approve lesson cards. Route: /admin/lesson-cards
import { useEffect, useState, useCallback } from 'react';
import { Navigate } from 'react-router-dom';
import Layout from '@/components/Layout';
import { useAuth } from '@/lib/auth-context';
import { useCourses } from '@/lib/courses-context';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface Topic { id: string; name: string; topic_order: number }
interface Card { id: string; topic_id: string; level: string; title: string; position: number; content: string; key_points: string[]; status: string }

const LessonCardsAdmin = () => {
  const { user } = useAuth();
  const { allCourses } = useCourses();
  const [courseId, setCourseId] = useState('');
  const [topics, setTopics] = useState<Topic[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!courseId) { setTopics([]); setCards([]); return; }
    const [t, c] = await Promise.all([
      supabase.from('course_topics').select('id, name, topic_order').eq('course_id', courseId).order('topic_order'),
      supabase.from('lesson_cards').select('id, topic_id, level, title, position, content, key_points, status').eq('course_id', courseId).order('position'),
    ]);
    setTopics((t.data ?? []) as Topic[]);
    setCards((c.data ?? []) as Card[]);
  }, [courseId]);

  useEffect(() => { load(); }, [load]);

  if (user && user.tier !== 'admin') return <Navigate to="/" replace />;

  const generate = async (topicId: string, regenerate = false) => {
    setBusy(topicId);
    const { data, error } = await supabase.functions.invoke('build-lesson-cards', { body: { courseId, topicId, regenerate } });
    setBusy(null);
    if (error || data?.error) toast.error(data?.error ?? error?.message ?? 'Generation failed');
    else if (data?.skipped) toast.info('Already has cards — use Regenerate to replace them');
    else toast.success(`${data.cards} cards, ${data.concepts} concepts (${data.model})`);
    await load();
  };

  const generateMissing = async () => {
    for (const t of topics) {
      if (cards.some(c => c.topic_id === t.id)) continue;
      await generate(t.id);
    }
  };

  const setStatus = async (topicId: string, status: 'approved' | 'draft') => {
    const { error } = await supabase.from('lesson_cards').update({ status, updated_at: new Date().toISOString() }).eq('topic_id', topicId);
    if (error) toast.error(error.message); else { toast.success(status === 'approved' ? 'Approved — students can now get these cards' : 'Moved back to draft'); await load(); }
  };

  return (
    <Layout>
      <div className="container mx-auto max-w-4xl px-4 py-8">
        <h1 className="text-2xl font-bold mb-1">Lesson cards (v2)</h1>
        <p className="text-sm text-muted-foreground mb-6">Generate draft cards from the study note, read them, then approve. Drafts are visible only to admins.</p>

        <select className="w-full rounded-md border bg-background p-2 mb-4" value={courseId} onChange={e => setCourseId(e.target.value)}>
          <option value="">Select a course…</option>
          {allCourses.map(c => <option key={c.id} value={c.id}>{c.code} — {c.title}</option>)}
        </select>

        {courseId && (
          <button onClick={generateMissing} disabled={!!busy} className="mb-4 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50">
            {busy ? 'Working… keep this tab open' : 'Generate for all topics without cards'}
          </button>
        )}

        <div className="space-y-3">
          {topics.map(t => {
            const tc = cards.filter(c => c.topic_id === t.id && c.level !== 'topic');
            const status = tc.length ? (tc.every(c => c.status === 'approved') ? 'approved' : 'draft') : 'none';
            return (
              <div key={t.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button className="font-medium text-left flex-1" onClick={() => setOpen(open === t.id ? null : t.id)}>{t.name}</button>
                  <span className="text-xs text-muted-foreground">{tc.length} cards · {status}</span>
                  {status === 'none'
                    ? <button disabled={!!busy} onClick={() => generate(t.id)} className="rounded border px-2 py-1 text-xs">{busy === t.id ? 'Generating…' : 'Generate'}</button>
                    : <>
                        <button disabled={!!busy} onClick={() => generate(t.id, true)} className="rounded border px-2 py-1 text-xs">{busy === t.id ? 'Generating…' : 'Regenerate'}</button>
                        {status === 'draft'
                          ? <button onClick={() => setStatus(t.id, 'approved')} className="rounded bg-primary px-2 py-1 text-xs text-primary-foreground">Approve</button>
                          : <button onClick={() => setStatus(t.id, 'draft')} className="rounded border px-2 py-1 text-xs">Unapprove</button>}
                      </>}
                </div>
                {open === t.id && tc.map(c => (
                  <div key={c.id} className="mt-3 rounded-md bg-muted/40 p-3">
                    <div className="text-sm font-semibold mb-1">{c.position + 1}. {c.title}</div>
                    <div className="whitespace-pre-wrap text-sm">{c.content}</div>
                    {c.key_points?.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">{c.key_points.map((k, i) => <li key={i}>{k}</li>)}</ul>}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </Layout>
  );
};

export default LessonCardsAdmin;
