// src/components/AIMessageCounter.tsx
// Shows how many AI messages the user has used today and their tier limit.
// Renders a compact pill in the tutor chat input bar.

import { Link } from 'react-router-dom';

interface AIUsage {
  today: number;
  limit: number;
}

interface Props {
  usage: AIUsage | null;
  tier?: string;
  subscriptionExpiresAt?: string | null;
}

export default function AIMessageCounter({ usage, tier, subscriptionExpiresAt }: Props) {
  if (!usage) return null;

  const { today, limit } = usage;
  const remaining = Math.max(0, limit - today);
  const pct = Math.min(100, (today / limit) * 100);
  const isFree = limit <= 20;
  const isNearLimit = remaining <= 2;
  const isAtLimit = remaining === 0;

  // Is the subscription about to expire (within 3 days)?
  const expiringSoon = subscriptionExpiresAt
    ? new Date(subscriptionExpiresAt).getTime() - Date.now() < 3 * 24 * 60 * 60 * 1000
    : false;

  const barColor = isAtLimit
    ? 'bg-destructive'
    : isNearLimit
    ? 'bg-amber-400'
    : 'bg-primary';

  return (
    <div className="flex items-center gap-2 px-1 py-1">
      {/* Usage bar + count */}
      <div className="flex items-center gap-1.5 flex-1 min-w-0">
        {/* Track */}
        <div className="flex-1 h-1 rounded-full bg-border overflow-hidden max-w-[80px]">
          <div
            className={`h-full rounded-full transition-all ${barColor}`}
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Text */}
        <span
          className={`text-[10px] font-mono whitespace-nowrap flex-shrink-0 ${
            isAtLimit
              ? 'text-destructive'
              : isNearLimit
              ? 'text-amber-400'
              : 'text-muted-foreground'
          }`}
        >
          {today}/{limit} msgs
        </span>
      </div>

      {/* CTA — only shown to free-tier users or expiring subscribers */}
      {(isFree || expiringSoon) && (
        <Link
          to="/subscribe"
          className={`text-[10px] font-mono px-2 py-0.5 rounded-md border flex-shrink-0 transition-colors ${
            isFree
              ? 'border-primary/40 text-primary bg-primary/8 hover:bg-primary/15'
              : 'border-amber-400/40 text-amber-400 bg-amber-400/8 hover:bg-amber-400/15'
          }`}
        >
          {isFree ? '↑ Upgrade' : 'Renew'}
        </Link>
      )}

      {/* Tier badge for subscribers/admins — subtle */}
      {!isFree && !expiringSoon && tier && tier !== 'verified_student' && (
        <span className="text-[10px] font-mono text-muted-foreground/50 flex-shrink-0">
          {tier === 'admin' ? '👑' : tier === 'trusted_contributor' ? '⭐' : '✓ sub'}
        </span>
      )}
    </div>
  );
}

export type { AIUsage };
