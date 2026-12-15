import { describe, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { formatEarlierTopicMemory, recentWindow } from './chatMemory';

describe('recentWindow', () => {
  it('keeps short chats whole', () => expect(recentWindow([1, 2, 3])).toEqual([1, 2, 3]));
  it('keeps the opening exchange and the latest 12', () => {
    const out = recentWindow(Array.from({ length: 30 }, (_, i) => i));
    expect(out).toHaveLength(14);
    expect(out.slice(0, 3)).toEqual([0, 1, 18]);
  });
});


describe('formatEarlierTopicMemory', () => {
  const topicId = 'topic-a';
  const threads = [
    { id: 'active', title: 'Current block', topic_id: topicId },
    { id: 'sibling', title: 'Earlier block', topic_id: topicId },
    { id: 'other-topic', title: 'Unrelated topic', topic_id: 'topic-b' },
  ];

  it('includes only stored memories from sibling threads in the same topic', () => {
    const result = formatEarlierTopicMemory(threads, [
      { chat_key: 'course-c-s:course-learn::active', summary: 'Current summary', facts: [] },
      { chat_key: 'course-c-s:course-learn::sibling', summary: 'The abacus used counters.', facts: ['Place value mattered.'] },
      { chat_key: 'course-c-other:course-learn::other-topic', summary: 'Unrelated material.', facts: [] },
    ], 'active', topicId);

    expect(result).toContain('Earlier block');
    expect(result).toContain('The abacus used counters.');
    expect(result).toContain('Place value mattered.');
    expect(result).not.toContain('Current summary');
    expect(result).not.toContain('Unrelated material.');
  });

  it('caps the complete earlier-topic block at 1,500 characters', () => {
    const result = formatEarlierTopicMemory(
      [{ id: 'sibling', title: 'Earlier block', topic_id: topicId }],
      [{ chat_key: 'course-c-s:course-learn::sibling', summary: 'x'.repeat(4000), facts: [] }],
      'active',
      topicId,
    );
    expect(result.length).toBeLessThanOrEqual(1500);
  });

  it('returns an empty block when no sibling memory exists', () => {
    expect(formatEarlierTopicMemory(threads, [], 'active', topicId)).toBe('');
  });
});
