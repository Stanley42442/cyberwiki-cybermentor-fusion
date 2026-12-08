// The tutor's picture of this student: delivery preferences plus per-concept results.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCourses } from '@/lib/courses-context';
import { ConceptState, fetchProfile, Prefs } from '@/lib/conceptMemory';

const STYLE_LABELS: Record<string, string> = {
  foundation: 'From the basics', standard: 'Standard depth', deep: 'Go deep',
  lecturer: 'Lecturer tone', friendly: 'Friendly tone', direct: 'Straight to the point',
  nigerian: 'Nigerian examples', everyday: 'Everyday examples', technical: 'Hands-on examples',
};

const GROUPS = [
  { title: 'Needs work', note: 'The tutor slows down on these.', keep: (m: number) => m < 50 },
  { title: 'Getting there', note: 'Taught normally.', keep: (m: number) => m >= 50 && m < 65 },
  { title: 'Comfortable', note: 'The tutor recaps these briefly.', keep: (m: number) => m >= 65 },
];

const LearningProfile = ({ userId, showEdit = true }: { userId: string; showEdit?: boolean }) => {
  const { allCourses } = useCourses();
  const [data, setData] = useState<{ prefs: Prefs | null; concepts: ConceptState[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => { fetchProfile(userId).then(setData).catch(() => setFailed(true)); }, [userId]);

  const code = (id: string) => allCourses.find(c => c.id === id)?.code ?? '';
  const { prefs, concepts = [] } = data ?? {};

  return (
    <div className="card-cyber p-6 mb-6">
      <h2 className="text-lg font-bold text-foreground mb-1">Your learning profile</h2>
      {failed && <p className="text-sm text-destructive">Could not load your profile. Reload to try again.</p>}
      {!data && !failed && <p className="text-sm text-muted-foreground">Loading…</p>}
      {data && (
        <>
          <p className="text-sm text-muted-foreground mb-3">
            {[prefs?.depth ?? 'standard', prefs?.tone ?? 'lecturer', prefs?.example_style ?? 'nigerian'].map(v => STYLE_LABELS[v]).join(' · ')}
            {' · '}Progress tracking {prefs?.monitoring ? 'on' : 'off'}
          </p>
          {!concepts.length && <p className="text-sm text-muted-foreground">No results yet. Take the starting test to build your profile.</p>}
          {GROUPS.map(g => {
            const rows = concepts.filter(c => g.keep(c.mastery));
            if (!rows.length) return null;
            return (
              <div key={g.title} className="mb-3">
                <h3 className="text-sm font-semibold text-foreground">{g.title} ({rows.length})</h3>
                <p className="text-xs text-muted-foreground mb-1">{g.note}</p>
                <ul className="text-sm text-foreground space-y-0.5">
                  {rows.map(c => (
                    <li key={c.label + c.course_id} className="flex justify-between gap-3">
                      <span>{c.label} <span className="text-xs text-muted-foreground">{code(c.course_id)}</span></span>
                      <span className="text-muted-foreground">{c.mastery}%</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          {showEdit && <Link to="/placement" className="text-sm text-primary hover:underline">Change preferences or retake the test</Link>}
        </>
      )}
    </div>
  );
};

export default LearningProfile;
