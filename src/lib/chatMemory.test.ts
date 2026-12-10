import { describe, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { recentWindow } from './chatMemory';

describe('recentWindow', () => {
  it('keeps short chats whole', () => expect(recentWindow([1, 2, 3])).toEqual([1, 2, 3]));
  it('keeps the opening exchange and the latest 12', () => {
    const out = recentWindow(Array.from({ length: 30 }, (_, i) => i));
    expect(out).toHaveLength(14);
    expect(out.slice(0, 3)).toEqual([0, 1, 18]);
  });
});
