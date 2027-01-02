function assert(condition: boolean): void {
  if (!condition) throw new Error('Assertion failed');
}
function assertStringIncludes(actual: string, expected: string): void {
  if (!actual.includes(expected)) throw new Error(`Expected text to include: ${expected}`);
}


Deno.test('tutor replies migration keeps output private and client cancellation narrow', async () => {
  const sql = await Deno.readTextFile(new URL('../../migrations/20270102000000_tutor_replies.sql', import.meta.url));
  assertStringIncludes(sql, 'primary key (user_id, action_id)');
  assertStringIncludes(sql, 'enable row level security');
  assertStringIncludes(sql, 'using ((select auth.uid()) = user_id)');
  assertStringIncludes(sql, 'with check ((select auth.uid()) = user_id and status = \'cancelled\')');
  assertStringIncludes(sql, 'revoke all on table public.tutor_replies from public, anon, authenticated');
  assertStringIncludes(sql, 'grant select on table public.tutor_replies to authenticated');
  assertStringIncludes(sql, 'grant update (status) on table public.tutor_replies to authenticated');
  assertStringIncludes(sql, 'grant all on table public.tutor_replies to service_role');
  assertStringIncludes(sql, "created_at < now() - interval '24 hours'");
  assertStringIncludes(sql, 'before insert on public.tutor_replies');
  assertStringIncludes(sql, 'security definer');
  assert(!/grant\s+(?:insert|all)\s+on\s+table\s+public\.tutor_replies\s+to\s+authenticated/i.test(sql));
});
