// Admin workflow for draft lesson cards, stored sections, overviews and quiz review.
import { useEffect, useState, useCallback } from 'react';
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

const LessonCardsAdmin = () => {
  const { user } = useAuth();
  const { allCourses } = useCourses();
  const [courseId, setCourseId] = useState('');
  const [topics, setTopics] = useState<Topic[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [answerKeys, setAnswerKeys] = useState<Record<string, AnswerKey>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!courseId) {
      setTopics([]);
      setCards([]);
      setQuestions([]);
      setAnswerKeys({});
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
      return;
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

  const build = async (action: 'cards' | 'sections' | 'quiz', targetId: string) => {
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
      if (data?.skipped) toast.info(data.reason ?? 'This stage already exists; nothing was replaced.');
      else if (action === 'cards') toast.success(data.cards + ' draft cards created (' + data.model + ')');
      else if (action === 'sections') toast.success(data.sections + ' draft sections and overview created (' + data.model + ')');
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
    const topicCards = cards.filter(card => card.topic_id === topicId && card.level === 'subtopic');
    if (status === 'approved' && topicCards.some(card =>
      !card.overview || !cards.some(section => section.parent_id === card.id && section.level === 'point')
    )) {
      toast.error('Build and review sections plus the stored overview for every subtopic before approving this topic.');
      return;
    }
    const { error } = await supabase.from('lesson_cards')
      .update({ status, updated_at: new Date().toISOString() }).eq('topic_id', topicId);
    if (error) toast.error('Update failed: ' + error.message);
    else {
      toast.success(status === 'approved' ? 'Cards and sections approved for students' : 'Cards and sections moved back to draft');
      await load();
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
            const readyToApprove = topicCards.length > 0 && topicCards.every(card => card.overview && sectionsFor(card.id).length > 0);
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
                    {!readyToApprove && 'Approve unlocks once every card has sections and an overview.'}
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
                          : !cardQuestions.length
                            ? <button disabled={!!busy} onClick={() => build('quiz', card.id)} className="rounded border px-2 py-1 text-xs disabled:opacity-40">
                                {busy === card.id + ':quiz' ? 'Building…' : 'Build quiz'}
                              </button>
                            : null}
                      </div>

                      {card.overview && (
                        <div className="mt-3 rounded bg-background p-3 text-sm space-y-2">
                          <div className="font-semibold">Stored overview</div>
                          <ul className="list-disc pl-5">{(card.overview.key_points ?? []).map((point, index) => <li key={index}>{point}</li>)}</ul>
                          <div><strong>Terms:</strong> {(card.overview.terms ?? []).map(term => term.term + ' — ' + term.definition).join(' · ')}</div>
                          <div><strong>Common mistake:</strong> {card.overview.common_mistake}</div>
                          <div><strong>In simple terms:</strong> {card.overview.simple_terms}</div>
                          <div><strong>Real-world example:</strong> {card.overview.real_world}</div>
                        </div>
                      )}

                      {sections.map(section => (
                        <div key={section.id} className="mt-3 rounded bg-background p-3">
                          <div className="font-semibold text-sm">{section.position + 1}. {section.title} <span className="font-normal text-muted-foreground">({section.status})</span></div>
                          <div className="mt-2 whitespace-pre-wrap text-sm">{section.content}</div>
                          {section.key_points?.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">{section.key_points.map((point, index) => <li key={index}>{point}</li>)}</ul>}
                        </div>
                      ))}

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
