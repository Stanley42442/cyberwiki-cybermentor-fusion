// src/lib/analytics.ts
// PostHog event tracking wrapper
//
// HOW TO SET UP:
// 1. Run this in your project root (auto-installs SDK + configures env vars):
//    npx -y @posthog/wizard@latest
//
// 2. The wizard adds VITE_PUBLIC_POSTHOG_KEY and VITE_PUBLIC_POSTHOG_HOST
//    to your .env and wires up automatic page view tracking in main.tsx.
//    Add those same env vars to your Vercel project settings.
//
// 3. Use the helpers below for custom event tracking anywhere in the app.
//    PostHog auto-tracks page views — only use these for meaningful actions.

import posthog from 'posthog-js';

// ─── Identify user after login ────────────────────────────────────────────────
// Call this once after a successful login / signup.
export function identifyUser(userId: string, props?: { email?: string; name?: string; tier?: string }) {
  posthog.identify(userId, {
    email      : props?.email,
    name       : props?.name,
    tier       : props?.tier ?? 'free',
  });
}

// ─── Clear identity on logout ─────────────────────────────────────────────────
export function resetAnalytics() {
  posthog.reset();
}

// ─── AI Tutor events ──────────────────────────────────────────────────────────
export function trackTutorSession(props: {
  mode       : 'learn' | 'quiz' | 'exam' | 'lab' | 'scenario';
  tutorType  : 'course' | 'career';
  courseCode?: string;
  topicName? : string;
  careerPath?: string;
}) {
  posthog.capture('tutor_session_started', props);
}

export function trackQuizCompleted(props: {
  score    : number;
  total    : number;
  topicName: string;
  courseCode?: string;
}) {
  posthog.capture('quiz_completed', {
    ...props,
    pct: Math.round((props.score / props.total) * 100),
  });
}

export function trackExamCompleted(props: {
  score    : number;
  grade    : string;
  topicName: string;
  courseCode?: string;
}) {
  posthog.capture('exam_completed', props);
}

// ─── Contribution events ──────────────────────────────────────────────────────
export function trackContributionSubmitted(props: { courseCode: string; topicName: string }) {
  posthog.capture('contribution_submitted', props);
}

// ─── Auth / conversion events ─────────────────────────────────────────────────
export function trackSignup(method: 'email') {
  posthog.capture('user_signed_up', { method });
}

export function trackUpgrade(props: { plan: string; price_ngn: number }) {
  posthog.capture('plan_upgraded', props);
}

// ─── Generic helper for anything not covered above ───────────────────────────
export function track(event: string, props?: Record<string, unknown>) {
  posthog.capture(event, props);
}
