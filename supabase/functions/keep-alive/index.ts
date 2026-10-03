// supabase/functions/keep-alive/index.ts
// Primary keep-alive: signs in as a bot account, does a real DB read + write,
// then signs out — the strongest possible activity signal.
// Called daily by the GitHub Actions keep-alive workflow.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async () => {
  const url      = Deno.env.get('SUPABASE_URL')!;
  const anonKey  = Deno.env.get('SUPABASE_ANON_KEY')!;
  const svcKey   = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const botEmail = Deno.env.get('BOT_EMAIL')!;
  const botPass  = Deno.env.get('BOT_PASSWORD')!;

  const ts = new Date().toISOString();
  const errors: string[] = [];

  // ── Primary: bot auth session ──────────────────────────────────────────
  try {
    const sb = createClient(url, anonKey);

    const { error: signInError } = await sb.auth.signInWithPassword({
      email: botEmail,
      password: botPass,
    });
    if (signInError) throw signInError;

    const { error: readError } = await sb.from('profiles').select('id').limit(3);
    if (readError) throw readError;

    const { error: writeError } = await sb
      .from('keep_alive_log')
      .upsert({ id: 1, last_ping: ts }, { onConflict: 'id' });
    if (writeError) throw writeError;

    await sb.auth.signOut();
    console.log('[keep-alive] Bot session complete at', ts);
  } catch (e) {
    const msg = `Bot auth failed: ${(e as Error).message}`;
    errors.push(msg);
    console.warn('[keep-alive]', msg, '— falling back to service-role ping');
  }

  // ── Fallback: service-role REST ping ──────────────────────────────────
  // Runs if bot auth threw, or always as a belt-and-suspenders second write.
  try {
    const sb = createClient(url, svcKey);
    const { error } = await sb
      .from('keep_alive_log')
      .upsert({ id: 1, last_ping: ts }, { onConflict: 'id' });
    if (error) throw error;
    console.log('[keep-alive] Service-role fallback ping complete at', ts);
  } catch (e) {
    const msg = `Service-role fallback failed: ${(e as Error).message}`;
    errors.push(msg);
    console.error('[keep-alive]', msg);
  }

  const ok = errors.length < 2; // at least one path succeeded
  return new Response(JSON.stringify({ ok, ts, errors: errors.length ? errors : undefined }), {
    status: ok ? 200 : 500,
    headers: { 'Content-Type': 'application/json' },
  });
});
