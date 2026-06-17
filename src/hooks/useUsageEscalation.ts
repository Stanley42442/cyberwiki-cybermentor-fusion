// src/hooks/useUsageEscalation.ts
// Proactively nudges free-tier users as they approach today's AI message
// limit, instead of letting them hit a silent wall and find out only from
// a 429 on their next attempted message. Thresholds are percentage-based
// (50% / 75% / 100%), which works out to 10 / 15 / 20 messages on the
// 20-message free-tier cap — but stays correct if that cap ever changes.
//
// Only fires for free-tier users (limit <= 20, matching AIMessageCounter's
// `isFree` convention) — subscribers/trusted contributors/admins have much
// higher limits and don't need an upsell nudge.
//
// Each threshold is shown at most once per calendar day (tracked in
// localStorage, keyed by today's date), so reloading the tutor chat or
// switching between Course Tutor / Career Tutor doesn't repeat the same
// nudge. The dedupe key naturally resets at midnight since it's date-keyed,
// matching the daily counter it tracks.

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { AIUsage } from '@/components/AIMessageCounter';

const THRESHOLDS = [50, 75] as const;
const STORAGE_PREFIX = 'cw_usage_alert';

function todayKey(): string {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

function alreadyShown(thresholdLabel: string): boolean {
  try {
    return localStorage.getItem(`${STORAGE_PREFIX}_${todayKey()}_${thresholdLabel}`) === '1';
  } catch {
    return false; // localStorage unavailable (e.g. private mode) — fail open, just show it
  }
}

function markShown(thresholdLabel: string) {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}_${todayKey()}_${thresholdLabel}`, '1');
  } catch {
    // ignore — worst case the alert can show again
  }
}

export function useUsageEscalation(usage: AIUsage | null) {
  const [limitReached, setLimitReached] = useState(false);
  const lastCheckedToday = useRef<number | null>(null);

  useEffect(() => {
    if (!usage) return;
    const { today, limit } = usage;
    const isFreeTier = limit <= 20;
    if (!isFreeTier || limit <= 0) return;

    // Only re-evaluate when the count has actually moved — avoids re-checking
    // (harmlessly, but pointlessly) on every unrelated re-render.
    if (lastCheckedToday.current === today) return;
    lastCheckedToday.current = today;

    const remaining = Math.max(0, limit - today);
    const pct = (today / limit) * 100;

    for (const threshold of THRESHOLDS) {
      const label = String(threshold);
      if (pct >= threshold && !alreadyShown(label)) {
        markShown(label);
        if (threshold === 50) {
          toast.info(`You've used ${today}/${limit} free messages today`, {
            description: 'Subscribers get up to 100 messages/day.',
            duration: 6000,
          });
        } else if (threshold === 75) {
          toast.warning(
            `Only ${remaining} message${remaining === 1 ? '' : 's'} left today`,
            {
              description: 'Subscribe for 100/day, starting at ₦1,500/month.',
              duration: 8000,
            },
          );
        }
      }
    }

    if (today >= limit && !alreadyShown('100')) {
      markShown('100');
      setLimitReached(true);
    }
  }, [usage]);

  return { limitReached, dismissLimitReached: () => setLimitReached(false) };
}
