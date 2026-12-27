// Admin workflow for draft lesson cards, stored sections, overviews and quiz review.
import { useEffect, useState, useCallback, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import Layout from '@/components/Layout';
import { useAuth } from '@/lib/auth-context';
import { useCourses } from '@/lib/courses-context';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface Topic { id: string; name: string; topic_order: number }
interface Overview {
  key_points: string[];
  terms: Array<{ term: string; definition: string }>;
  common_mistake: string;
  simple_terms: string;
  real_world: string;
}
interface Card {
  id: string;
  topic_id: string;
  parent_id: string | null;
  level: string;
  title: string;
  position: number;
  content: string;
  key_points: string[];
  status: string;
  overview: Overview | null;
}
interface QuizQuestion {
  id: string;
  card_id: string;
  section_id: string;
  type: 'mcq' | 'written';
  position: number;
  prompt: string;
  options: string[];
  status: 'draft' | 'approved';
}
interface AnswerKey {
  question_id: string;
  correct_option: number | null;
  explanation: string;
  marking_points: string[];
}
interface Finding {
  id: string;
  section_id: string;
  quote: string;
  kind: 'added_fact' | 'added_explanation' | 'contradiction';
  reason: string;
  status: 'open' | 'kept' | 'deleted';
  accuracy?: 'correct' | 'doubtful' | 'wrong' | null;
  value?: 'important' | 'helpful' | 'minor' | null;
  advice?: string | null;
}
interface CardReview {
  card_id: string;
  findings: Finding[];
  content_hash: string;
  checked_at: string | null;
  unmatched_count: number;
}


const findingPriority = (kind: Finding['kind']) =>
  kind === 'contradiction' ? 0 : kind === 'added_fact' ? 1 : 2;

const findingRecommendation = (finding: Finding): 'Keep' | 'Remove' | 'Your call' | 'Not rated' => {
  if (finding.kind === 'contradiction' || finding.accuracy === 'wrong' || finding.accuracy === 'doubtful') return 'Remove';
  if (finding.accuracy === 'correct') {
    if (finding.value === 'important' || finding.value === 'helpful') return 'Keep';
    if (finding.value === 'minor') return 'Your call';
  }
  return 'Not rated';
};

function highlightFindings(text: string, findings: Finding[]): ReactNode {
  const matches = findings
    .map(finding => ({ finding, index: text.indexOf(finding.quote) }))
    .filter(match => match.index >= 0)
    .sort((a, b) => a.index - b.index || findingPriority(a.finding.kind) - findingPriority(b.finding.kind));
  if (!matches.length) return text;
  const output: ReactNode[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.index < cursor) continue;
    if (match.index > cursor) output.push(text.slice(cursor, match.index));
    const end = match.index + match.finding.quote.length;
    output.push(
      <mark key={match.finding.id} className={match.finding.kind === 'added_explanation' ? 'rounded bg-amber-200/80 px-0.5 text-foreground' : 'rounded bg-red-200/80 px-0.5 text-foreground'}>
        {text.slice(match.index, end)}
      </mark>
    );
    cursor = end;
  }
  if (cursor < text.length) output.push(text.slice(cursor));
  return output;
}

const LessonCardsAdmin = () => {
  const { user } = useAuth();
  const { allCourses } = useCourses();
  const [courseId, setCourseId] = useState('');
  const [topics, setTopics] = useState<Topic[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [answerKeys, setAnswerKeys] = useState<Record<string, AnswerKey>>({});
  const [reviews, setReviews] = useState<Record<string, CardReview>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!courseId) {
      setTopics([]);
      setCards([]);
      setQuestions([]);
      setAnswerKeys({});
      setReviews({});
      return;
    }
    const [topicResult, cardResult] = await Promise.all([
      supabase.from('course_topics').select('id, name, topic_order').eq('course_id', courseId).order('topic_order'),
      supabase.from('lesson_cards').select('id, topic_id, parent_id, level, title, position, content, key_points, status, overview').eq('course_id', courseId).order('position'),
    ]);
    if (topicResult.error) toast.error('Could not load topics: ' + topicResult.error.message);
    if (cardResult.error) {
      toast.error('Could not load lesson cards: ' + cardResult.error.message);
      return;
    }
    const loadedCards = (cardResult.data ?? []) as unknown as Card[];
    setTopics((topicResult.data ?? []) as Topic[]);
    setCards(loadedCards);

    const cardIds = loadedCards.filter(card => card.level === 'subtopic').map(card => card.id);
    if (!cardIds.length) {
      setQuestions([]);
      setAnswerKeys({});
      setReviews({});
      return;
    }
    const reviewResult = await supabase.from('lesson_card_reviews')
      .select('card_id, findings, content_hash, checked_at, unmatched_count')
      .in('card_id', cardIds);
    if (reviewResult.error) {
      toast.error('Fact-check schema is not available yet: ' + reviewResult.error.message);
      setReviews({});
    } else {
      setReviews(Object.fromEntries((reviewResult.data ?? []).map(row => [
        row.card_id,
        { ...row, findings: (row.findings ?? []) as unknown as Finding[] } as CardReview,
      ])));
    }
    const questionResult = await supabase.from('quiz_questions')
      .select('id, card_id, section_id, type, position, prompt, options, status')
      .in('card_id', cardIds).order('position');
    if (questionResult.error) {
      toast.error('Quiz schema is not available yet: ' + questionResult.error.message);
      setQuestions([]);
      setAnswerKeys({});
      return;
    }
    const loadedQuestions = (questionResult.data ?? []) as unknown as QuizQuestion[];
    setQuestions(loadedQuestions);
    const questionIds = loadedQuestions.map(question => question.id);
    if (!questionIds.length) {
      setAnswerKeys({});
      return;
    }
    const keyResult = await supabase.from('quiz_answer_keys')
      .select('question_id, correct_option, explanation, marking_points')
      .in('question_id', questionIds);
    if (keyResult.error) {
      toast.error('Could not load quiz answer keys: ' + keyResult.error.message);
      setAnswerKeys({});
      return;
    }
    setAnswerKeys(Object.fromEntries((keyResult.data ?? []).map(key => [key.question_id, key as unknown as AnswerKey])));
  }, [courseId]);

  useEffect(() => { void load(); }, [load]);

  if (user && user.tier !== 'admin') return <Navigate to="/" replace />;

  const build = async (action: 'cards' | 'sections' | 'quiz' | 'check' | 'discard', targetId: string) => {
    setBusy(targetId + ':' + action);
    try {
      const body = action === 'cards'
        ? { action, courseId, topicId: targetId }
        : { action, cardId: targetId };
      const { data, error } = await supabase.functions.invoke('build-lesson-cards', { body });
      if (error || data?.error) {
        // On a non-2xx reply the function's message is in the response body, not in error.message.
        const response = (error as { context?: Response } | null)?.context;
        const detail = response ? await response.json().catch(() => null) : null;
        throw new Error(detail?.error ?? data?.error ?? error?.message ?? 'Builder failed');
      }
      if (data?.checked === false) throw new Error(data.error ?? 'Fact check did not complete; this card remains unchecked.');
      if (data?.skipped) toast.info(data.reason ?? 'This stage already exists; nothing was replaced.');
      else if (action === 'cards') toast.success(data.cards + ' draft cards created (' + data.model + ')');
      else if (action === 'sections') toast.success(data.sections + ' draft sections and overview created (' + data.model + ')');
      else if (action === 'check') toast.success('Fact check complete: ' + (data.findings?.length ?? 0) + ' findings, ' + (data.unmatched ?? 0) + ' unmatched quotes.');
      else if (action === 'discard') toast.success('Draft sections, quiz and review removed; original card text restored.');
      else if (action === 'quiz' && data.verified === false) toast.warning(data.questions + ' draft quiz questions created, but the answers were NOT checked. Review them before approving.');
      else if (action === 'quiz') toast.success(data.questions + ' draft quiz questions created. Answer check changed ' + (data.answersChanged ?? 0) + ' answer(s) and removed ' + (data.pointsRemoved ?? 0) + ' marking point(s).');
      else toast.success(data.questions + ' draft quiz questions created (' + data.model + ')');
      await load();
      if (action === 'cards') setOpen(targetId);
    } catch (error) {
      toast.error('Build failed: ' + (error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const generateMissing = async () => {
    for (const topic of topics) {
      if (cards.some(card => card.topic_id === topic.id)) continue;
      await build('cards', topic.id);
    }
  };

  const setCardStatus = async (topicId: string, status: 'approved' | 'draft') => {
    setBusy(topicId + ':approve');
    try {
      const { data, error } = await supabase.functions.invoke('build-lesson-cards', {
        body: { action: 'approve', topicId, status },
      });
      if (error || data?.error) {
        const response = (error as { context?: Response } | null)?.context;
        const detail = response ? await response.json().catch(() => null) : null;
        throw new Error(detail?.error ?? data?.error ?? error?.message ?? 'Could not update card approval');
      }
      toast.success(status === 'approved' ? 'Cards and sections approved for students' : 'Cards and sections moved back to draft');
      await load();
    } catch (error) {
      toast.error('Approval update failed: ' + (error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const resolveFinding = async (cardId: string, findingId: string, operation: 'keep' | 'delete') => {
    setBusy(cardId + ':' + findingId);
    try {
      const { data, error } = await supabase.functions.invoke('build-lesson-cards', {
        body: { action: 'resolve', cardId, findingId, operation },
      });
      if (error || data?.error) {
        const response = (error as { context?: Response } | null)?.context;
        const detail = response ? await response.json().catch(() => null) : null;
        throw new Error(detail?.error ?? data?.error ?? error?.message ?? 'Could not save finding decision');
      }
      toast.success(operation === 'keep' ? 'Finding kept for the review record.' : 'Sentence removed. If it changed a section, this card\'s quiz was removed too; build it again.');
      await load();
    } catch (error) {
      toast.error('Finding update failed: ' + (error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const approveQuestion = async (question: QuizQuestion) => {
    const { error } = await supabase.from('quiz_questions')
      .update({ status: 'approved', updated_at: new Date().toISOString() }).eq('id', question.id);
    if (error) toast.error('Question approval failed: ' + error.message);
    else {
      toast.success('Question approved; students can now see it.');
      await load();
    }
  };

  const sectionsFor = (cardId: string) =>
    cards.filter(card => card.parent_id === cardId && card.level === 'point').sort((a, b) => a.position - b.position);
  const reviewFor = (cardId: string) => reviews[cardId] ?? null;
  const openFindingsFor = (cardId: string) => (reviewFor(cardId)?.findings ?? []).filter(finding => finding.status === 'open');
  const reviewReadyFor = (cardId: string) => {
    const review = reviewFor(cardId);
    return !!review?.checked_at && openFindingsFor(cardId).length === 0;
  };
  const questionsFor = (cardId: string) => {
    const sectionOrder = new Map(sectionsFor(cardId).map((section, index) => [section.id, index]));
    return questions.filter(question => question.card_id === cardId).sort((a, b) =>
      (sectionOrder.get(a.section_id) ?? 999) - (sectionOrder.get(b.section_id) ?? 999) ||
      a.type.localeCompare(b.type) || a.position - b.position
    );
  };

  return (
    <Layout>
      <div className="container mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-bold mb-1">Lesson cards (v2)</h1>
        <p className="text-sm text-muted-foreground mb-6">
          Build topic cards, then build sections and the stored overview for each subtopic, then generate its quiz.
          Every generated item remains a draft until an admin reviews and approves it. Existing cards are never regenerated here.
        </p>

        <select className="w-full rounded-md border bg-background p-2 mb-4" value={courseId} onChange={e => setCourseId(e.target.value)}>
          <option value="">Select a course…</option>
          {allCourses.map(course => <option key={course.id} value={course.id}>{course.code} — {course.title}</option>)}
        </select>

        {courseId && (
          <button onClick={generateMissing} disabled={!!busy}
            className="mb-4 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50">
            {busy ? 'Working… keep this tab open' : 'Generate cards for topics without cards'}
          </button>
        )}

        <div className="space-y-3">
          {topics.map(topic => {
            const topicCards = cards.filter(card => card.topic_id === topic.id && card.level === 'subtopic');
            const status = topicCards.length ? (topicCards.every(card => card.status === 'approved') ? 'approved' : 'draft') : 'none';
            const readyToApprove = topicCards.length > 0 && topicCards.every(card =>
              card.overview && sectionsFor(card.id).length > 0 && reviewReadyFor(card.id)
            );
            return (
              <div key={topic.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button className="font-medium text-left flex-1" aria-expanded={open === topic.id} onClick={() => setOpen(open === topic.id ? null : topic.id)}>
                    {topicCards.length > 0 && <span aria-hidden className="mr-2 inline-block text-muted-foreground">{open === topic.id ? '▾' : '▸'}</span>}
                    {topic.name}
                  </button>
                  <span className="text-xs text-muted-foreground">{topicCards.length} cards · {status}</span>
                  {status === 'none'
                    ? <button disabled={!!busy} onClick={() => build('cards', topic.id)} className="rounded border px-2 py-1 text-xs">
                        {busy === topic.id + ':cards' ? 'Generating…' : 'Build cards'}
                      </button>
                    : status === 'draft'
                      ? <button disabled={!readyToApprove || !!busy} onClick={() => setCardStatus(topic.id, 'approved')}
                          className="rounded bg-primary px-2 py-1 text-xs text-primary-foreground disabled:opacity-40">Approve cards</button>
                      : <button onClick={() => setCardStatus(topic.id, 'draft')} className="rounded border px-2 py-1 text-xs">Unapprove</button>}
                </div>

                {status === 'draft' && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {open !== topic.id && 'Tap the topic name to view its cards. '}
                    {!readyToApprove && 'Approve unlocks after every card has sections, a current fact check and no open findings.'}
                  </p>
                )}

                {open === topic.id && topicCards.map(card => {
                  const sections = sectionsFor(card.id);
                  const cardQuestions = questionsFor(card.id);
                  return (
                    <div key={card.id} className="mt-4 rounded-md border bg-muted/20 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="font-semibold text-sm flex-1">{card.position + 1}. {card.title}</div>
                        <span className="text-xs text-muted-foreground">{card.status} · {sections.length} sections · {cardQuestions.length} questions</span>
                        {!sections.length
                          ? <button disabled={!!busy} onClick={() => build('sections', card.id)} className="rounded border px-2 py-1 text-xs disabled:opacity-40">
                              {busy === card.id + ':sections' ? 'Building…' : 'Build sections + overview'}
                            </button>
                          : <>
                              <button disabled={!!busy || card.status !== 'draft'} onClick={() => build('check', card.id)} className="rounded border px-2 py-1 text-xs disabled:opacity-40">
                                {busy === card.id + ':check' ? 'Checking…' : 'Check facts'}
                              </button>
                              <button disabled={!!busy || !reviewReadyFor(card.id) || cardQuestions.length > 0} onClick={() => build('quiz', card.id)} className="rounded border px-2 py-1 text-xs disabled:opacity-40">
                                {busy === card.id + ':quiz' ? 'Building…' : 'Build quiz'}
                              </button>
                              {card.status === 'draft' && <button disabled={!!busy} onClick={() => {
                                if (window.confirm('Discard all draft sections, overview, quiz and fact-check findings, then restore the saved source card text?')) {
                                  void build('discard', card.id);
                                }
                              }} className="rounded border px-2 py-1 text-xs text-destructive disabled:opacity-40">
                                {busy === card.id + ':discard' ? 'Discarding…' : 'Discard sections'}
                              </button>}
                            </>}
                      </div>

                      {card.overview && (
                        <div className="mt-3 rounded bg-background p-3 text-sm space-y-2">
                          <div className="font-semibold">Stored overview</div>
                          <ul className="list-disc pl-5">{(card.overview.key_points ?? []).map((point, index) => <li key={index}>{highlightFindings(point, (reviewFor(card.id)?.findings ?? []).filter(finding => finding.section_id === 'overview'))}</li>)}</ul>
                          <div><strong>Terms:</strong> {(card.overview.terms ?? []).map((term, index) => <span key={term.term}>{index > 0 ? ' · ' : ''}{highlightFindings(term.term + ' — ' + term.definition, (reviewFor(card.id)?.findings ?? []).filter(finding => finding.section_id === 'overview'))}</span>)}</div>
                          <div><strong>Common mistake:</strong> {highlightFindings(card.overview.common_mistake, (reviewFor(card.id)?.findings ?? []).filter(finding => finding.section_id === 'overview'))}</div>
                          <div><strong>In simple terms:</strong> {highlightFindings(card.overview.simple_terms, (reviewFor(card.id)?.findings ?? []).filter(finding => finding.section_id === 'overview'))}</div>
                          <div><strong>Real-world example:</strong> {highlightFindings(card.overview.real_world, (reviewFor(card.id)?.findings ?? []).filter(finding => finding.section_id === 'overview'))}</div>
                        </div>
                      )}

                      {sections.map(section => (
                        <div key={section.id} className="mt-3 rounded bg-background p-3">
                          <div className="font-semibold text-sm">{section.position + 1}. {section.title} <span className="font-normal text-muted-foreground">({section.status})</span></div>
                          <div className="mt-2 whitespace-pre-wrap text-sm">{highlightFindings(section.content, (reviewFor(card.id)?.findings ?? []).filter(finding => finding.section_id === section.id))}</div>
                          {section.key_points?.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">{section.key_points.map((point, index) => <li key={index}>{point}</li>)}</ul>}
                        </div>
                      ))}


                      {sections.length > 0 && (
                        <div className="mt-4 rounded border bg-background p-3 text-sm space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <strong>Fact check</strong>
                            <span className="text-xs text-muted-foreground">
                              {reviewFor(card.id)?.checked_at ? 'Checked' : 'Not checked'}
                              {' · '}{openFindingsFor(card.id).length} open
                              {' · '}{reviewFor(card.id)?.unmatched_count ?? 0} unmatched quotes
                            </span>
                          </div>
                          {(reviewFor(card.id)?.findings ?? [])
                            .slice()
                            .sort((a, b) => findingPriority(a.kind) - findingPriority(b.kind))
                            .map(finding => (
                              <div key={finding.id} className="rounded border p-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <strong className={finding.kind === 'added_explanation' ? 'text-amber-700' : 'text-destructive'}>
                                    {finding.kind.replace('_', ' ')}
                                  </strong>
                                  <span className="text-xs text-muted-foreground">{finding.status} · {finding.section_id === 'overview' ? 'Overview' : sections.find(section => section.id === finding.section_id)?.title ?? 'Section'}</span>
                                </div>
                                <blockquote className="my-2 border-l-2 pl-3">{finding.quote}</blockquote>
                                <p className="text-muted-foreground">{finding.reason}</p>
                                <div className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
                                  <p><strong>Accuracy:</strong> {finding.accuracy ?? 'Not rated'}</p>
                                  <p><strong>Student value:</strong> {finding.value ?? 'Not rated'}</p>
                                  <p><strong>Recommendation:</strong> {findingRecommendation(finding)}</p>
                                  <p className="sm:col-span-2"><strong>Advice:</strong> {finding.advice ?? 'Not rated'}</p>
                                </div>
                                {card.status === 'draft' && (finding.status === 'open' || finding.status === 'kept') && (
                                  <div className="mt-2 flex gap-2">
                                    {finding.status === 'open' && <button disabled={!!busy} onClick={() => resolveFinding(card.id, finding.id, 'keep')} className="rounded border px-2 py-1 text-xs disabled:opacity-40">Keep</button>}
                                    <button disabled={!!busy} onClick={() => resolveFinding(card.id, finding.id, 'delete')} className="rounded border px-2 py-1 text-xs text-destructive disabled:opacity-40">Delete sentence</button>
                                  </div>
                                )}
                              </div>
                            ))}
                          {reviewFor(card.id)?.checked_at && !reviewReadyFor(card.id) && (
                            <p className="text-xs text-muted-foreground">Keep or delete every open finding before approving or building a quiz.</p>
                          )}
                        </div>
                      )}

                      {cardQuestions.length > 0 && (
                        <div className="mt-4 space-y-3">
                          <div className="font-semibold text-sm">Quiz review — answers are admin-only</div>
                          {cardQuestions.map(question => {
                            const key = answerKeys[question.id];
                            return (
                              <div key={question.id} className="rounded border bg-background p-3 text-sm">
                                <div className="flex flex-wrap items-center gap-2">
                                  <strong className="flex-1">{sections.find(section => section.id === question.section_id)?.title ?? 'Section'} · {question.type === 'mcq' ? 'Multiple choice' : 'Written'} · {question.status}</strong>
                                  {question.status === 'draft' && <button disabled={!key} onClick={() => approveQuestion(question)} className="rounded bg-primary px-2 py-1 text-xs text-primary-foreground">Approve question</button>}
                                </div>
                                <p className="mt-2">{question.prompt}</p>
                                {question.type === 'mcq' && (
                                  <ol className="mt-2 list-[upper-alpha] pl-6">
                                    {(question.options ?? []).map((option, index) => (
                                      <li key={index} className={key?.correct_option === index ? 'font-semibold text-primary' : ''}>
                                        {option}{key?.correct_option === index ? ' — Correct answer' : ''}
                                      </li>
                                    ))}
                                  </ol>
                                )}
                                {key ? (
                                  <div className="mt-2 rounded bg-muted/40 p-2">
                                    {key.explanation && <p><strong>Explanation:</strong> {key.explanation}</p>}
                                    {question.type === 'written' && <div className="mt-1"><strong>Marking points:</strong><ul className="list-disc pl-5">{(key.marking_points ?? []).map((point, index) => <li key={index}>{point}</li>)}</ul></div>}
                                  </div>
                                ) : <p className="mt-2 text-destructive">Answer key missing — do not approve this question.</p>}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </Layout>
  );
};

export default LessonCardsAdmin;
