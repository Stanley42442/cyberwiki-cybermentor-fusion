// src/components/UsageLimitModal.tsx
// Shown once, the moment a free-tier user's message count hits today's
// limit — a deliberate, full-stop moment rather than just another toast,
// since this is the point where they can no longer just keep going.

import { Link } from 'react-router-dom';
import { Lock, Sparkles } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  limit: number;
}

export default function UsageLimitModal({ open, onClose, limit }: Props) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="card-cyber w-full max-w-sm flex flex-col gap-4 p-6 text-center">
        <div
          className="h-12 w-12 rounded-full mx-auto flex items-center justify-center"
          style={{ background: 'hsl(var(--gold) / 0.12)', color: 'hsl(var(--gold))' }}
        >
          <Lock className="h-5 w-5" />
        </div>

        <div>
          <h3 className="text-lg font-bold text-foreground mb-1.5">
            You've used today's {limit} free messages
          </h3>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Your limit resets at midnight. Subscribe to keep chatting now — up to 100
            messages a day, starting at ₦1,500/month.
          </p>
        </div>

        <Link
          to="/subscribe"
          className="inline-flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors"
          style={{ background: 'hsl(var(--primary))', color: 'hsl(var(--primary-foreground))' }}
        >
          <Sparkles className="h-4 w-4" /> Subscribe Now
        </Link>

        <button
          onClick={onClose}
          className="text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          I'll wait until tomorrow
        </button>
      </div>
    </div>
  );
}
