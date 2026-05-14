// src/pages/SubscribePage.tsx
// Monthly subscription via Paystack.
// Requires in your Vercel environment variables:
//   VITE_PAYSTACK_PUBLIC_KEY  — your Paystack public key (pk_live_... or pk_test_...)
//   VITE_PAYSTACK_AMOUNT_KOBO — amount in kobo e.g. 200000 for ₦2,000
// No plan code needed — each payment is a one-time charge; the webhook sets
// subscription_expires_at = now + 31 days on the user's profile.

import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '@/lib/auth-context';
import Layout from '@/components/Layout';
import { toast } from 'sonner';

declare global {
  interface Window {
    PaystackPop: {
      setup(options: Record<string, unknown>): { openIframe(): void };
    };
  }
}

const PAYSTACK_KEY  = import.meta.env.VITE_PAYSTACK_PUBLIC_KEY as string;
const AMOUNT_KOBO   = Number(import.meta.env.VITE_PAYSTACK_AMOUNT_KOBO ?? 200000);
const AMOUNT_NAIRA  = AMOUNT_KOBO / 100;

function usePaystackScript() {
  const [ready, setReady] = useState(!!window.PaystackPop);
  useEffect(() => {
    if (window.PaystackPop) return;
    const s = document.createElement('script');
    s.src = 'https://js.paystack.co/v1/inline.js';
    s.async = true;
    s.onload = () => setReady(true);
    document.head.appendChild(s);
  }, []);
  return ready;
}

export default function SubscribePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const paystackReady = usePaystackScript();
  const [paying, setPaying] = useState(false);
  const [success, setSuccess] = useState(false);

  const isSubscriber = user?.tier === 'subscriber';
  const expiresAt    = (user as Record<string, unknown> | null)?.subscription_expires_at as string | null;
  const isExpired    = expiresAt ? new Date(expiresAt) < new Date() : false;

  const handleSubscribe = () => {
    if (!user) { navigate('/login'); return; }
    if (!PAYSTACK_KEY) {
      toast.error('Payment is not configured yet. Contact the admin.');
      return;
    }
    if (!paystackReady) {
      toast.error('Payment script is still loading. Try again in a moment.');
      return;
    }

    const email = user.email && !user.email.endsWith('@student.uniport.edu.ng')
      ? user.email
      : null;

    if (!email) {
      toast.error('Add your personal email on your profile page before subscribing.');
      navigate('/profile');
      return;
    }

    setPaying(true);

    const handler = window.PaystackPop.setup({
      key:      PAYSTACK_KEY,
      email,
      amount:   AMOUNT_KOBO,
      currency: 'NGN',
      metadata: { user_id: user.id, mat_number: user.mat_number },
      callback: (_response: Record<string, unknown>) => {
        setPaying(false);
        setSuccess(true);
        toast.success('Payment confirmed! Your subscription is now active.');
      },
      onClose: () => {
        setPaying(false);
      },
    });

    handler.openIframe();
  };

  if (success) {
    return (
      <Layout>
        <div className="min-h-[70vh] flex items-center justify-center px-4">
          <div className="card-cyber p-8 max-w-md w-full text-center space-y-5">
            <div className="text-5xl">🎉</div>
            <h1 className="text-2xl font-bold text-foreground">You're subscribed!</h1>
            <p className="text-muted-foreground text-sm">
              Your account has been upgraded to <span className="text-primary font-semibold">100 AI messages/day</span>.
              The change will reflect within a minute.
            </p>
            <Link to="/tutor-select" className="btn-cyber block text-center">
              Start Learning →
            </Link>
          </div>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="min-h-[70vh] flex items-center justify-center px-4 py-12">
        <div className="max-w-md w-full space-y-6">

          {/* Header */}
          <div className="text-center">
            <h1 className="text-3xl font-bold text-foreground mb-2">
              CyberMentor <span className="text-primary">Pro</span>
            </h1>
            <p className="text-muted-foreground text-sm">
              Unlimited AI tutoring, every mode, every course — for one low monthly price.
            </p>
          </div>

          {/* Pricing card */}
          <div className="card-cyber p-6 border-primary/40 relative overflow-hidden">
            {/* Glow accent */}
            <div className="absolute top-0 right-0 w-32 h-32 bg-primary/5 rounded-full blur-2xl pointer-events-none" />

            <div className="flex items-end gap-1 mb-1">
              <span className="text-4xl font-bold text-foreground">₦{AMOUNT_NAIRA.toLocaleString()}</span>
              <span className="text-muted-foreground mb-1">/month</span>
            </div>
            <p className="text-xs text-muted-foreground mb-5">Billed monthly. Cancel anytime.</p>

            <ul className="space-y-3 mb-6">
              {[
                ['🤖', '100 AI messages per day', 'vs 20 on the free tier'],
                ['📖', 'All 5 learning modes', 'Learn, Quiz, Exam, Lab, Scenario'],
                ['🎯', 'All courses & career paths', 'Full access to everything'],
                ['📊', 'Personalised learning profile', 'AI adapts to your weak areas'],
                ['⚡', 'Priority AI responses', 'Faster fallback routing'],
              ].map(([icon, title, sub]) => (
                <li key={title} className="flex items-start gap-3">
                  <span className="text-lg flex-shrink-0 mt-0.5">{icon}</span>
                  <div>
                    <p className="text-sm font-medium text-foreground">{title}</p>
                    <p className="text-xs text-muted-foreground">{sub}</p>
                  </div>
                </li>
              ))}
            </ul>

            {isSubscriber && !isExpired ? (
              <div className="text-center py-3 rounded-xl border border-primary/30 bg-primary/5">
                <p className="text-primary font-semibold text-sm">✓ You're already subscribed</p>
                {expiresAt && (
                  <p className="text-xs text-muted-foreground mt-1">
                    Renews {new Date(expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </p>
                )}
              </div>
            ) : (
              <button
                onClick={handleSubscribe}
                disabled={paying || !paystackReady}
                className="w-full py-3.5 rounded-xl bg-primary text-primary-foreground font-bold text-base hover:bg-primary/90 transition-colors disabled:opacity-50 min-h-[52px]"
              >
                {paying ? 'Opening payment…' : !paystackReady ? 'Loading…' : `Subscribe for ₦${AMOUNT_NAIRA.toLocaleString()}/month`}
              </button>
            )}
          </div>

          {/* Free tier comparison */}
          <div className="card-cyber p-4">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Free tier</p>
            <ul className="space-y-2">
              {[
                '10 AI messages per day',
                'Learn mode only (no quiz/exam/lab/scenario)',
                'Limited to basic responses',
              ].map(item => (
                <li key={item} className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="text-destructive">✗</span> {item}
                </li>
              ))}
            </ul>
          </div>

          <p className="text-center text-xs text-muted-foreground">
            Payments processed securely by{' '}
            <span className="text-foreground font-medium">Paystack</span>.
            Your card details are never stored on our servers.
          </p>
        </div>
      </div>
    </Layout>
  );
}
