// supabase/functions/admin-delete/index.ts
// Deletes any contribution by ID using the service role key (bypasses RLS).
// Only callable by users whose profile tier = 'admin'.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const sb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // Verify the caller is an admin
    const auth = req.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
    }
    const { data: { user }, error: authErr } = await sb.auth.getUser(auth.replace('Bearer ', ''));
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
    }
    const { data: profile } = await sb.from('profiles').select('tier').eq('id', user.id).maybeSingle();
    if (profile?.tier !== 'admin') {
      return new Response(JSON.stringify({ error: 'Forbidden — admin only' }), { status: 403, headers: cors });
    }

    const { contributionId } = await req.json();
    if (!contributionId) {
      return new Response(JSON.stringify({ error: 'contributionId is required' }), { status: 400, headers: cors });
    }

    // Delete using service role key — bypasses RLS
    const { error: delErr, count } = await sb
      .from('contributions')
      .delete({ count: 'exact' })
      .eq('id', contributionId);

    if (delErr) {
      return new Response(JSON.stringify({ error: delErr.message }), { status: 500, headers: cors });
    }

    return new Response(
      JSON.stringify({ success: true, deleted: count ?? 0 }),
      { headers: { ...cors, 'Content-Type': 'application/json' } }
    );

  } catch (e) {
    console.error('[admin-delete]', e);
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500, headers: cors });
  }
});
