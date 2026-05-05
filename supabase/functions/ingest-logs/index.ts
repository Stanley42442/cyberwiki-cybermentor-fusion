// @ts-nocheck
import { serve } from "https://deno.land/std@0.192.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { logs, sessionId } = await req.json();

    if (!logs || !Array.isArray(logs)) {
      return new Response(JSON.stringify({ error: 'logs array is required' }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Initialize Supabase admin client to bypass RLS for inserting system logs
    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const formattedLogs = logs.map(l => ({
      ts: l.ts,
      level: l.level,
      module: l.module,
      msg: l.msg,
      data: l.data || null,
      correlation_id: l.correlationId || null,
      session_id: sessionId,
      user_id: l.userId || null,
      url: l.url || null,
      user_agent: l.userAgent || null,
      duration: l.duration || null
    }));

    const { error } = await supabaseClient.from('system_logs').insert(formattedLogs);

    if (error) {
      console.error('Failed to ingest logs:', error);
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ success: true, count: logs.length }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
