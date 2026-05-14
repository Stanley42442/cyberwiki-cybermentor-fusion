// supabase/functions/paystack-webhook/index.ts
// Receives Paystack events, verifies the HMAC-SHA512 signature,
// and activates/renews monthly subscriptions.
//
// Required Supabase secret:  PAYSTACK_SECRET_KEY
//
// Events handled:
//   charge.success         — one-off charge completed (initialise + verify flow)
//   subscription.create    — recurring plan subscription created
//   invoice.payment_failed — recurring charge failed (optional notification)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-paystack-signature',
};

const SUBSCRIPTION_DAYS = 31; // slight buffer so renewals never lapse mid-day

async function verifySignature(secret: string, body: string, sig: string): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign']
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

  const valid = await verifySignature(secret, rawBody, sig);
  if (!valid) {
    console.warn('[paystack-webhook] Invalid signature');
    return new Response('Invalid signature', { status: 401 });
  }

  let event: Record<string, unknown>;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  const eventType = event.event as string;
  const data = event.data as Record<string, unknown>;

  // Only process successful payment events
  if (eventType !== 'charge.success' && eventType !== 'subscription.create') {
    return new Response(JSON.stringify({ received: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const customerEmail = (
    (data.customer as Record<string, unknown>)?.email ??
    data.email
  ) as string | undefined;

  if (!customerEmail) {
    console.error('[paystack-webhook] No customer email in event', eventType);
    return new Response('Missing customer email', { status: 400 });
  }

  const reference = (data.reference ?? data.subscription_code) as string | undefined;
  const amountKobo = data.amount as number | undefined;

  const sb = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  // Look up the user by their real email stored on the profile
  const { data: profile, error: profileErr } = await sb
    .from('profiles')
    .select('id, tier, subscription_expires_at')
    .ilike('email', customerEmail)
    .maybeSingle();

  if (profileErr || !profile) {
    console.error('[paystack-webhook] User not found for email:', customerEmail);
    // Return 200 so Paystack doesn't keep retrying — user may not be registered
    return new Response(JSON.stringify({ received: true, warning: 'user_not_found' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Calculate new expiry: extend from current expiry or from now, whichever is later
  const now = new Date();
  const currentExpiry = profile.subscription_expires_at
    ? new Date(profile.subscription_expires_at)
    : now;
  const baseDate = currentExpiry > now ? currentExpiry : now;
  const newExpiry = new Date(baseDate.getTime() + SUBSCRIPTION_DAYS * 24 * 60 * 60 * 1000);

  // Upgrade tier to subscriber and set expiry
  const { error: updateErr } = await sb
    .from('profiles')
    .update({
      tier: 'subscriber',
      subscription_expires_at: newExpiry.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq('id', profile.id);

  if (updateErr) {
    console.error('[paystack-webhook] Failed to update profile:', updateErr.message);
    return new Response('Database error', { status: 500 });
  }

  // Log the subscription event
  await sb.from('subscription_events').insert({
    user_id: profile.id,
    event_type: profile.tier === 'subscriber' ? 'renewed' : 'subscribed',
    paystack_ref: reference ?? null,
    amount_kobo: amountKobo ?? null,
    expires_at: newExpiry.toISOString(),
  });

  console.log(`[paystack-webhook] ${profile.id} subscribed → expires ${newExpiry.toISOString()}`);

  return new Response(JSON.stringify({ received: true, expires_at: newExpiry.toISOString() }), {
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
});
