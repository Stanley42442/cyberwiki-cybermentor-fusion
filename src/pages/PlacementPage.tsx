// v2: optional starting test and progress-tracking choice. Route: /placement
import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { toast } from 'sonner';
import Layout from '@/components/Layout';
import { useAuth } from '@/lib/auth-context';
import { useCourses } from '@/lib/courses-context';
import LearningStyle from '@/components/LearningStyle';
import LearningProfile from '@/components/LearningProfile';
import { ConceptNode, deleteMemory, fetchNodes, getPrefs, recordResults, savePrefs } from '@/lib/conceptMemory';

interface Q { node: ConceptNode; clue: string; options: string[] }
const shuffle = <T,>(a: T[]) => a.map(v => [Math.random(), v] as const).sort((x, y) => x[0] - y[0]).map(x => x[1]);

// "Which concept is this?" built from the bubble map, so it costs no AI messages.
function buildQuestions(nodes: ConceptNode[]): Q[] {
  const usable = nodes.filter(n => n.summary.length > 20);
  if (usable.length < 4) return [];
  return shuffle(usable).slice(0, 10).map(node => {
    const label = node.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const others = shuffle(usable.filter(n => n.label !== node.label));
    const near = [...others.filter(n => n.course_id === node.course_id), ...others.filter(n => n.course_id !== node.course_id)];
    return {
      node,
      clue: node.summary.replace(new RegExp(label, 'gi'), '_____'),
      options: shuffle([node.label, ...near.slice(0, 3).map(n => n.label)]),
    };
  });
}

const PlacementPage = () => {
  const { user, loading } = useAuth();
  const { allCourses } = useCourses();
  const [questions, setQuestions] = useState<Q[] | null>(null);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [monitoring, setMonitoring] = useState(false);
  const [testing, setTesting] = useState(false);
  const [taken, setTaken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ score: number; total: number; missed: string[] } | null>(null);
  const [version, setVersion] = useState(0); // reloads the profile after a change

  useEffect(() => {
    if (!user) return;
    getPrefs(user.id).then(p => { if (p) { setMonitoring(p.monitoring); setTaken(p.placement_status === 'taken'); } });
  }, [user?.id]);

  useEffect(() => {
    if (!user || !allCourses.length) return;
    // Courses at or below the student's year
    const ids = allCourses.filter(c => c.yearLevel <= user.year_level).map(c => c.id);
    fetchNodes(ids).then(n => setQuestions(buildQuestions(n)));
  }, [user?.id, allCourses.length]);

  if (!loading && !user) return <Navigate to="/login" replace />;
  if (!user) return null;

  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    try { await work(); toast.success(done); }
    catch (e) { toast.error((e as Error).message); }
    setBusy(false);
  };

  const submit = () => run(async () => {
    const qs = questions!;
    await recordResults(user.id, qs.map((q, i) => ({ nodeId: q.node.id, correct: answers[i] === q.node.label })));
    await savePrefs(user.id, { monitoring, placement_status: 'taken' });
    const missed = qs.filter((q, i) => answers[i] !== q.node.label).map(q => q.node.label);
    setResult({ score: qs.length - missed.length, total: qs.length, missed });
    setVersion(v => v + 1);
    setTesting(false); setTaken(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, 'Saved. The tutor will use this as your starting point.');

  const save = () => run(() => savePrefs(user.id, { monitoring, placement_status: taken ? 'taken' : 'skipped' }), 'Choice saved');

  const btn = 'rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50';

  return (
    <Layout>
      <div className="container mx-auto max-w-2xl px-4 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Personalise your tutor</h1>
          <p className="text-sm text-muted-foreground mt-1">Both steps are optional. You can change your mind here at any time.</p>
        </div>

        {result && (
          <div className="rounded-lg border border-primary p-4 text-sm">
            <p className="font-semibold">You got {result.score} of {result.total}.</p>
            {!!result.missed.length && <p className="text-muted-foreground mt-1">Missed: {result.missed.join(', ')}</p>}
          </div>
        )}
        {!testing && <LearningProfile key={version} userId={user.id} showEdit={false} />}

        <LearningStyle userId={user.id} />

        <div className="rounded-lg border p-4 text-sm space-y-2">
          <p><strong>Starting test</strong> (up to 10 questions, uses no AI messages): tells the tutor which concepts to slow down on from your first lesson.</p>
          <p><strong>Progress tracking</strong>: the Course Tutor updates that picture from your quiz results, so it changes as you improve.</p>
          <p className="text-muted-foreground">If you skip both, everything still works, but every lesson is delivered the same way: no extra help on your weak areas and no quicker recap of what you already know.</p>
          <p className="text-muted-foreground">We store a score per concept for your account. Other students cannot see it.</p>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={monitoring} onChange={e => setMonitoring(e.target.checked)} />
          Track my quiz results to adapt my lessons
        </label>

        {!testing && (
          <div className="flex flex-wrap gap-2">
            <button className={`${btn} bg-primary text-primary-foreground`} disabled={busy || !questions?.length} onClick={() => { setAnswers({}); setTesting(true); }}>
              {taken ? 'Retake the test' : 'Take the starting test'}
            </button>
            <button className={`${btn} border`} disabled={busy} onClick={save}>{taken ? 'Save choice' : 'Save and skip the test'}</button>
            <button className={`${btn} text-destructive`} disabled={busy} onClick={() => run(async () => {
              await deleteMemory(user.id);
              await savePrefs(user.id, { monitoring: false, placement_status: 'skipped' });
              setMonitoring(false); setTaken(false); setResult(null); setVersion(v => v + 1);
            }, 'Your learning data was deleted')}>Delete my learning data</button>
          </div>
        )}
        {questions?.length === 0 && <p className="text-sm text-muted-foreground">The test is not ready for your courses yet. Come back later.</p>}

        {testing && questions?.map((q, i) => (
          <fieldset key={q.node.id} className="rounded-lg border p-4">
            <legend className="text-xs text-muted-foreground px-1">{i + 1} of {questions.length}</legend>
            <p className="text-sm mb-2">Which concept is this? {q.clue}</p>
            {[...q.options, 'I don’t know'].map(o => (
              <label key={o} className="flex gap-2 text-sm py-1">
                <input type="radio" name={`q${i}`} checked={answers[i] === o} onChange={() => setAnswers(a => ({ ...a, [i]: o }))} />
                {o}
              </label>
            ))}
          </fieldset>
        ))}
        {testing && questions && (
          <button className={`${btn} bg-primary text-primary-foreground`} disabled={busy || Object.keys(answers).length < questions.length} onClick={submit}>
            Submit answers
          </button>
        )}
        <Link to="/" className="block text-sm text-primary hover:underline">Back to home</Link>
      </div>
    </Layout>
  );
};

export default PlacementPage;
