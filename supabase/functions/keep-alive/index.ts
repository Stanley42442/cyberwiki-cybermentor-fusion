// supabase/functions/keep-alive/index.ts
// Prevents the Supabase free tier database from pausing.
// Called by the GitHub Actions keep-alive workflow every 3 days.
// Does a real DB write (upsert) to register genuine activity,
// not just a SELECT which Supabase may ignore for pause detection.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async () => {
  try {
    const sb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const { error } = await sb
      .from('keep_alive_log')
      .upsert({ id: 1, last_ping: new Date().toISOString() }, { onConflict: 'id' });

    if (error) throw error;

    const ts = new Date().toISOString();
    console.log('[keep-alive] DB write successful at', ts);
    return new Response(JSON.stringify({ ok: true, ts }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('[keep-alive] Failed:', e);
    return new Response(JSON.stringify({ ok: false, error: (e as Error).message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
