// src/pages/SubscribePage.tsx
// Three-plan subscription page: Monthly (recurring), Semester (one-time), Annual (recurring)
//
// Required Vercel environment variables:
//   VITE_PAYSTACK_PUBLIC_KEY       — pk_live_... or pk_test_...
//   VITE_PAYSTACK_PLAN_MONTHLY     — Paystack plan code for ₦1,500/month recurring
//   VITE_PAYSTACK_PLAN_ANNUAL      — Paystack plan code for ₦7,500/year recurring
//
// Semester is a one-time ₦4,000 charge (no plan code needed) — the webhook
// reads plan_type from metadata and sets expiry to +5 months.

import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '@/lib/auth-context';
import Layout from '@/components/Layout';
import { toast } from 'sonner';
import { Check, Sparkles } from 'lucide-react';

declare global {
  interface Window {
    PaystackPop: {
      setup(options: Record<string, unknown>): { openIframe(): void };
    };
  }
}

const PAYSTACK_KEY = import.meta.env.VITE_PAYSTACK_PUBLIC_KEY as string;
const PLAN_MONTHLY = import.meta.env.VITE_PAYSTACK_PLAN_MONTHLY as string;
const PLAN_ANNUAL  = import.meta.env.VITE_PAYSTACK_PLAN_ANNUAL  as string;

type PlanId = 'monthly' | 'semester' | 'annual';

interface Plan {
  id: PlanId;
  label: string;
  price: number;
  perMonth: number;
  interval: string;
  saving: string | null;
  badge: string | null;
  highlight: boolean;
  billingNote: string;
  recurring: boolean;
}

const PLANS: Plan[] = [
  {
    id: 'monthly', label: 'Monthly', price: 1500, perMonth: 1500,
    interval: '/month', saving: null, badge: null, highlight: false,
    billingNote: 'Auto-renews monthly. Cancel anytime.', recurring: true,
  },
  {
    id: 'semester', label: 'Semester', price: 4000, perMonth: 800,
    interval: '/semester', saving: '47% off monthly', badge: '⭐ Most Popular', highlight: true,
    billingNote: 'One-time payment. Covers a full 5-month semester.', recurring: false,
  },
  {
    id: 'annual', label: 'Annual', price: 7500, perMonth: 625,
    interval: '/year', saving: '58% off monthly', badge: 'Best Value', highlight: false,
    billingNote: 'Auto-renews yearly. Best long-term rate.', recurring: true,
  },
];

const FEATURES: [string, string, string][] = [
  ['🤖', '100 AI messages per day',      'vs 20 on the free tier'],
  ['📖', 'All 5 learning modes',          'Learn, Quiz, Exam, Lab, Scenario'],
  ['🎯', 'All courses & career paths',    'Full access to everything'],
  ['📊', 'Personalised learning profile', 'AI adapts to your weak areas'],
  ['⚡', 'Priority AI responses',         'Faster fallback routing'],
];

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
  const navigate  = useNavigate();
  const paystackReady = usePaystackScript();
  const [paying,      setPaying]      = useState(false);
  const [activePlan,  setActivePlan]  = useState<PlanId | null>(null);
  const [success,     setSuccess]     = useState(false);
  const [successPlan, setSuccessPlan] = useState<Plan | null>(null);
  const [emailGate,   setEmailGate]   = useState(false);

  const isSubscriber = user?.tier === 'subscriber';
  const expiresAt    = user?.subscription_expires_at ?? null;
  const currentPlan  = user?.plan_type ?? null;
  const isActive     = isSubscriber && expiresAt ? new Date(expiresAt) > new Date() : false;

  const handleSubscribe = (plan: Plan) => {
    if (!user) { navigate('/login'); return; }
    if (!PAYSTACK_KEY) { toast.error('Payment is not configured yet. Contact the admin.'); return; }
    if (!paystackReady) { toast.error('Payment script is still loading. Try again in a moment.'); return; }

    const email = user.email && !user.email.endsWith('@student.uniport.edu.ng') ? user.email : null;
    if (!email) {
      setEmailGate(true);
      return;
    }

    setPaying(true);
    setActivePlan(plan.id);

    const planCode = plan.id === 'monthly' ? PLAN_MONTHLY : plan.id === 'annual' ? PLAN_ANNUAL : undefined;

    const options: Record<string, unknown> = {
      key: PAYSTACK_KEY, email, currency: 'NGN',
      metadata: { user_id: user.id, mat_number: user.mat_number, plan_type: plan.id },
      callback: (_res: Record<string, unknown>) => {
        setPaying(false); setActivePlan(null);
        setSuccessPlan(plan); setSuccess(true);
        toast.success('Payment confirmed! Your subscription is now active.');
      },
      onClose: () => { setPaying(false); setActivePlan(null); },
    };

    if (planCode) {
      options.plan = planCode;        // recurring — Paystack uses plan's amount
    } else {
      options.amount = plan.price * 100; // one-time in kobo
    }

    window.PaystackPop.setup(options).openIframe();
  };

  if (success && successPlan) {
    return (
      <Layout>
        <div className="min-h-[70vh] flex items-center justify-center px-4">
          <div className="card-cyber p-8 max-w-md w-full text-center space-y-5">
            <div className="text-5xl">🎉</div>
            <h1 className="text-2xl font-bold text-foreground">You're subscribed!</h1>
            <p className="text-muted-foreground text-sm">
              Your <span className="text-primary font-semibold">{successPlan.label} Pro</span> plan
              is now active — <span className="text-primary font-semibold">100 AI messages/day</span> and all modes unlocked.
              The change will reflect within a minute.
            </p>
            <Link to="/tutor" className="btn-cyber block text-center">Start Learning →</Link>
          </div>
        </div>
      </Layout>
    );
  }

  if (emailGate) {
    return (
      <Layout>
        <div className="min-h-[70vh] flex items-center justify-center px-4">
          <div className="max-w-md w-full text-center space-y-6">
            <div className="w-16 h-16 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto">
              <span className="text-3xl">✉️</span>
            </div>
            <div>
              <h2 className="text-xl font-semibold text-foreground mb-2">Personal email required</h2>
              <p className="text-muted-foreground text-sm leading-relaxed">
                Paystack sends your payment receipt and subscription confirmation to your personal email — not your UNIPORT address.
                You need to add one before you can subscribe.
              </p>
            </div>
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-400 text-left space-y-1">
              <p className="font-medium">Why can’t I use my UNIPORT email?</p>
              <p className="text-amber-400/80">
                Student addresses are university-controlled and may be revoked after graduation. Your subscription needs to survive beyond your time at UNIPORT.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <button
                onClick={() => navigate('/profile', { state: { focusPersonalEmail: true } })}
                className="px-5 py-2.5 rounded-lg bg-[hsl(var(--gold))] text-black font-medium text-sm hover:opacity-90 transition-opacity"
              >
                Add personal email → Profile
              </button>
              <button
                onClick={() => setEmailGate(false)}
                className="px-5 py-2.5 rounded-lg border border-border text-muted-foreground text-sm hover:text-foreground transition-colors"
              >
                Go back
              </button>
            </div>
          </div>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="min-h-[70vh] px-4 py-12 max-w-5xl mx-auto">

        {/* Header */}
        <div className="text-center mb-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-mono mb-4">
            <Sparkles className="h-3 w-3" /> CyberMentor Pro
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-foreground mb-3">Choose Your Plan</h1>
          <p className="text-muted-foreground text-sm max-w-md mx-auto">
            All plans include the same full Pro features — pick the billing period that works for you.
          </p>
          <Link to="/about" className="text-xs text-[hsl(var(--cyan))] hover:underline mt-2 inline-block">
            Built by a UNIPORT Cybersecurity student — read why →
          </Link>
        </div>

        {/* Active subscription banner */}
        {isActive && (
          <div className="mb-8 p-4 rounded-xl border border-primary/30 bg-primary/5 text-center max-w-lg mx-auto">
            <p className="text-primary font-semibold text-sm">
              ✓ You're on the {currentPlan ? currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1) : 'Pro'} plan
            </p>
            {expiresAt && (
              <p className="text-xs text-muted-foreground mt-1">
                {currentPlan === 'monthly' || currentPlan === 'annual' ? 'Next renewal: ' : 'Access until: '}
                {new Date(expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            )}
          </div>
        )}

        {/* Plan cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-10">
          {PLANS.map(plan => (
            <div
              key={plan.id}
              className={`card-cyber p-6 flex flex-col relative overflow-hidden ${
                plan.highlight ? 'border-primary/60 shadow-lg shadow-primary/10' : 'border-border/60'
              }`}
            >
              {plan.highlight && (
                <div className="absolute top-0 right-0 w-40 h-40 bg-primary/8 rounded-full blur-2xl pointer-events-none" />
              )}

              {/* Badge */}
              {plan.badge ? (
                <div className={`self-start mb-3 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                  plan.highlight
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-muted-foreground border border-border'
                }`}>
                  {plan.badge}
                </div>
              ) : <div className="mb-6" />}

              {/* Label */}
              <p className="text-xs font-mono text-muted-foreground tracking-widest uppercase mb-3">{plan.label}</p>

              {/* Price */}
              <div className="mb-1">
                <span className="text-4xl font-bold text-foreground">₦{plan.price.toLocaleString()}</span>
                <span className="text-muted-foreground text-sm ml-1">{plan.interval}</span>
              </div>
              <p className="text-xs text-muted-foreground mb-1">
                ₦{plan.perMonth.toLocaleString()}/month effective
              </p>

              {/* Saving */}
              {plan.saving ? (
                <span className="self-start mb-4 text-[11px] font-mono text-primary bg-primary/10 px-2 py-0.5 rounded-full border border-primary/20">
                  {plan.saving}
                </span>
              ) : <div className="mb-4" />}

              <p className="text-[11px] text-muted-foreground/70 mb-6 leading-relaxed">{plan.billingNote}</p>

              {/* CTA */}
              <div className="mt-auto">
                {isActive && currentPlan === plan.id ? (
                  <div className="w-full py-3 rounded-xl border border-primary/30 bg-primary/5 text-center text-primary text-sm font-semibold">
                    ✓ Current Plan
                  </div>
                ) : (
                  <button
                    onClick={() => handleSubscribe(plan)}
                    disabled={paying || !paystackReady}
                    className={`w-full py-3 rounded-xl font-semibold text-sm transition-all min-h-[48px] disabled:opacity-50 ${
                      plan.highlight
                        ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                        : 'border border-primary/40 text-primary hover:bg-primary/8'
                    }`}
                  >
                    {paying && activePlan === plan.id ? 'Opening payment…'
                      : !paystackReady ? 'Loading…'
                      : isActive ? `Switch to ${plan.label}`
                      : `Get ${plan.label} Pro`}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Features — same for all plans */}
        <div className="max-w-lg mx-auto">
          <p className="text-center text-xs font-mono text-muted-foreground tracking-widest uppercase mb-5">
            Everything included in all plans
          </p>
          <div className="card-cyber p-5 space-y-4 mb-4">
            {FEATURES.map(([icon, title, sub]) => (
              <div key={title} className="flex items-start gap-3">
                <span className="text-lg flex-shrink-0 mt-0.5">{icon}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground">{title}</p>
                  <p className="text-xs text-muted-foreground">{sub}</p>
                </div>
                <Check className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
              </div>
            ))}
          </div>

          {/* Free tier */}
          <div className="card-cyber p-4 mb-6">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Free tier</p>
            <ul className="space-y-1.5">
              {[
                '20 AI messages per day',
                'Learn mode only — no Quiz, Exam, Lab or Scenario',
                'No personalised learning profile',
              ].map(item => (
                <li key={item} className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="text-destructive flex-shrink-0">✗</span> {item}
                </li>
              ))}
            </ul>
          </div>

          <p className="text-center text-xs text-muted-foreground">
            Payments processed securely by <span className="text-foreground font-medium">Paystack</span>.
            Your card details are never stored on our servers.
            Monthly and Annual plans auto-renew and can be cancelled via your Paystack portal.
          </p>
        </div>
      </div>
    </Layout>
  );
}
