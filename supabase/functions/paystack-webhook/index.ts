// supabase/functions/paystack-webhook/index.ts
// Handles Paystack events for three subscription plans:
//   monthly   → +31 days  (recurring via Paystack plan)
//   semester  → +153 days (~5 months, one-time charge)
//   annual    → +366 days (recurring via Paystack plan)
//
// Required Supabase secret: PAYSTACK_SECRET_KEY
//
// Events handled:
//   charge.success      — covers both one-time (semester) and recurring renewals
//   subscription.create — first charge on a recurring plan

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-paystack-signature',
};

const PLAN_DAYS: Record<string, number> = {
  monthly:  31,
  semester: 153,   // 5 months × ~30.6 days
  annual:   366,
};

async function verifySignature(secret: string, body: string, sig: string): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(mac)).map(b => b.toString(16).padStart(2, '0')).join('');
  return hex === sig;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const secret = Deno.env.get('PAYSTACK_SECRET_KEY');
  if (!secret) {
    console.error('[paystack-webhook] PAYSTACK_SECRET_KEY not set');
    return new Response('Server misconfiguration', { status: 500 });
  }

  const rawBody = await req.text();
  const sig = req.headers.get('x-paystack-signature') ?? '';

  if (!await verifySignature(secret, rawBody, sig)) {
    console.warn('[paystack-webhook] Invalid signature');
    return new Response('Invalid signature', { status: 401 });
  }

  let event: Record<string, unknown>;
  try { event = JSON.parse(rawBody); }
  catch { return new Response('Invalid JSON', { status: 400 }); }

  const eventType = event.event as string;
  const data = event.data as Record<string, unknown>;

  // Only process payment events
  if (eventType !== 'charge.success' && eventType !== 'subscription.create') {
    return new Response(JSON.stringify({ received: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── Determine plan_type ───────────────────────────────────────────────────
  // Primary: read from metadata (we always pass plan_type there)
  const metadata = (data.metadata ?? {}) as Record<string, unknown>;
  let planType = (metadata.plan_type as string | undefined) ?? null;

  // Fallback for subscription.create: derive from plan interval
  if (!planType && eventType === 'subscription.create') {
    const planData = data.plan as Record<string, unknown> | undefined;
    const interval = planData?.interval as string | undefined;
    if (interval === 'monthly')    planType = 'monthly';
    else if (interval === 'annually') planType = 'annual';
  }

  // Default to monthly if we still can't determine
  if (!planType) planType = 'monthly';

  const daysToAdd = PLAN_DAYS[planType] ?? 31;

  // ── Get customer email ────────────────────────────────────────────────────
  const customerEmail = (
    (data.customer as Record<string, unknown>)?.email ?? data.email
  ) as string | undefined;

  if (!customerEmail) {
    console.error('[paystack-webhook] No customer email in event', eventType);
    return new Response('Missing customer email', { status: 400 });
  }

  const reference  = (data.reference ?? data.subscription_code) as string | undefined;
  const amountKobo = data.amount as number | undefined;

  const sb = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  // ── Look up user ──────────────────────────────────────────────────────────
  const { data: profile, error: profileErr } = await sb
    .from('profiles')
    .select('id, tier, subscription_expires_at')
    .ilike('email', customerEmail)
    .maybeSingle();

  if (profileErr || !profile) {
    console.error('[paystack-webhook] User not found for email:', customerEmail);
    return new Response(JSON.stringify({ received: true, warning: 'user_not_found' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── Calculate expiry ──────────────────────────────────────────────────────
  // For recurring plans: extend from current expiry if still active (handles early renewals)
  // For semester (one-time): always start from now
  const now = new Date();
  let baseDate = now;
  if (planType !== 'semester' && profile.subscription_expires_at) {
    const currentExpiry = new Date(profile.subscription_expires_at);
    if (currentExpiry > now) baseDate = currentExpiry;
  }
  const newExpiry = new Date(baseDate.getTime() + daysToAdd * 24 * 60 * 60 * 1000);

  // ── Update profile ────────────────────────────────────────────────────────
  const { error: updateErr } = await sb
    .from('profiles')
    .update({
      tier: 'subscriber',
      subscription_expires_at: newExpiry.toISOString(),
      plan_type: planType,
      updated_at: now.toISOString(),
    })
    .eq('id', profile.id);

  if (updateErr) {
    console.error('[paystack-webhook] Failed to update profile:', updateErr.message);
    return new Response('Database error', { status: 500 });
  }

  // ── Log event ─────────────────────────────────────────────────────────────
  await sb.from('subscription_events').insert({
    user_id:      profile.id,
    event_type:   profile.tier === 'subscriber' ? 'renewed' : 'subscribed',
    paystack_ref: reference ?? null,
    amount_kobo:  amountKobo ?? null,
    expires_at:   newExpiry.toISOString(),
    plan_type:    planType,
  });

  console.log(`[paystack-webhook] ${profile.id} → ${planType} plan, expires ${newExpiry.toISOString()}`);

  return new Response(
    JSON.stringify({ received: true, plan_type: planType, expires_at: newExpiry.toISOString() }),
    { headers: { ...cors, 'Content-Type': 'application/json' } }
  );
});
