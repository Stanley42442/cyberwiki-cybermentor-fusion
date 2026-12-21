import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any; // v2 table is not in the generated types yet

interface Row { answer: string; status: 'draft' | 'approved' }

/** Reviewed model answer for a theory question. Students only receive approved rows (RLS). */
const TheoryAnswer = ({ questionId, isAdmin }: { questionId: string; isAdmin: boolean }) => {
  const [row, setRow] = useState<Row | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    db.from('past_question_answers').select('answer, status').eq('question_id', questionId).maybeSingle()
      .then(({ data }: { data: Row | null }) => { setRow(data); setText(data?.answer ?? ''); });
  }, [questionId]);

  const draft = async () => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke('draft-theory-answer', { body: { questionId } });
    setBusy(false);
    if (error || !data?.answer) { toast.error('Could not draft an answer'); return; }
    setRow({ answer: data.answer, status: 'draft' });
    setText(data.answer);
  };

  const save = async (status: Row['status']) => {
    setBusy(true);
    const { error } = await db.from('past_question_answers')
      .upsert({ question_id: questionId, answer: text, status, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    setRow({ answer: text, status });
    toast.success(status === 'approved' ? 'Published to students' : 'Draft saved');
  };

  if (!isAdmin && !row) return null;
  const button = 'px-3 py-1.5 rounded-lg text-xs font-medium border border-border disabled:opacity-50';
  return (
    <div className="mt-3 ml-7 p-3 rounded-lg bg-primary/5 border border-primary/15">
      <p className="text-xs text-muted-foreground mb-1 font-semibold uppercase tracking-wide">
        Model answer{isAdmin && row ? ` (${row.status})` : ''}
      </p>
      {isAdmin ? (
        <>
          {row && (
            <textarea value={text} onChange={e => setText(e.target.value)} rows={10}
              className="w-full px-3 py-2 rounded-lg bg-background border border-border text-sm text-foreground mb-2" />
          )}
          <div className="flex gap-2 flex-wrap">
            {row?.status !== 'approved' && <button className={button} disabled={busy} onClick={draft}>{busy ? 'Working…' : row ? 'Redraft' : 'Draft with AI'}</button>}
            {row && <button className={button} disabled={busy || !text.trim()} onClick={() => save('draft')}>Save as draft</button>}
            {row && <button className={button} disabled={busy || !text.trim()} onClick={() => save('approved')}>Approve</button>}
          </div>
        </>
      ) : (
        <p className="text-sm text-foreground/80 leading-relaxed whitespace-pre-wrap">{row!.answer}</p>
      )}
    </div>
  );
};

export default TheoryAnswer;
