import { useCallback, useEffect, useState } from 'react';
import { MessageSquare, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import type { Tables } from '@/integrations/supabase/types';

type Topic = Pick<Tables<'course_topics'>, 'id' | 'name' | 'slug'>;

interface Props {
  userId: string;
  courseId: string;
  topic: Topic | null;   // topic open in this course, if any
  activeId: string | null;
  onOpen: (topic: Topic, threadId: string | null) => void;
}

/** Named chats inside a course. Each belongs to the topic it was started on. */
const ChatThreads = ({ userId, courseId, topic, activeId, onOpen }: Props) => {
  const [threads, setThreads] = useState<Tables<'chat_threads'>[]>([]);
  const [name, setName] = useState('');

  const load = useCallback(() => {
    supabase.from('chat_threads').select('*').eq('course_id', courseId).order('created_at', { ascending: false })
      .then(({ data }) => setThreads(data ?? []));
  }, [courseId]);
  useEffect(load, [load, activeId]);

  const create = async () => {
    const title = name.trim();
    if (!title || !topic) return;
    const { data, error } = await supabase.from('chat_threads')
      .insert({ user_id: userId, course_id: courseId, topic_id: topic.id, title }).select('*').single();
    if (error) { toast.error('Could not create the chat'); return; }
    setName('');
    load();
    onOpen(topic, data.id);
  };

  const open = async (t: Tables<'chat_threads'>) => {
    const { data } = await supabase.from('course_topics').select('*').eq('id', t.topic_id).maybeSingle();
    if (data) onOpen(data, t.id);
  };

  const remove = async (t: Tables<'chat_threads'>) => {
    if (!window.confirm(`Delete the chat "${t.title}"?`)) return;
    await supabase.from('conversations').delete().eq('user_id', userId).like('topic_id', `%::${t.id}`);
    await supabase.from('chat_memory').delete().eq('user_id', userId).like('chat_key', `%::${t.id}`);
    await supabase.from('chat_threads').delete().eq('id', t.id);
    load();
    if (t.id === activeId && topic) onOpen(topic, null);
  };

  return (
    <div className="px-4 py-2 border-b border-border/50 space-y-1">
      <p className="text-xs font-semibold text-muted-foreground uppercase">My chats</p>
      {threads.map(t => (
        <div key={t.id} className="flex items-center gap-1">
          <button onClick={() => open(t)}
            className={`flex-1 flex items-center gap-2 text-left text-xs py-1 truncate ${t.id === activeId ? 'text-primary' : 'text-foreground'}`}>
            <MessageSquare className="w-3 h-3 flex-shrink-0" /> <span className="truncate">{t.title}</span>
          </button>
          <button onClick={() => remove(t)} aria-label={`Delete ${t.title}`} className="p-1 text-muted-foreground hover:text-destructive">
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      ))}
      {activeId && topic && <button onClick={() => onOpen(topic, null)} className="text-xs text-muted-foreground hover:text-foreground">Back to the topic's main chat</button>}
      {topic ? (
        <form onSubmit={e => { e.preventDefault(); create(); }} className="flex gap-1">
          <input value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="New chat name"
            className="flex-1 min-w-0 px-2 py-1 rounded bg-background border border-border text-xs" />
          <button type="submit" disabled={!name.trim()} aria-label="Create chat" className="p-1 text-primary disabled:opacity-40"><Plus className="w-4 h-4" /></button>
        </form>
      ) : <p className="text-xs text-muted-foreground">Open a topic to start a named chat.</p>}
    </div>
  );
};

export default ChatThreads;
