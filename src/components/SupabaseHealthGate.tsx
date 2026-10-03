// src/components/SupabaseHealthGate.tsx
// Probes Supabase on app mount. If the project is paused or unreachable,
// renders a "waking up" screen and polls until it recovers — users never
// see a broken loading spinner or a raw network error.

import { useState, useEffect, useCallback, useRef } from 'react';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
const POLL_INTERVAL_MS = 15_000;

type HealthState = 'checking' | 'alive' | 'waking';

async function probeSupabase(): Promise<boolean> {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/`, {
      headers: { apikey: SUPABASE_KEY },
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── Waking-up screen ────────────────────────────────────────────────────────

function WakingUpScreen({ attempt }: { attempt: number }) {
  const dots = '.'.repeat((attempt % 3) + 1).padEnd(3, '\u00a0');

  return (
    <div style={{
      minHeight: '100vh',
      background: 'hsl(217, 62%, 8%)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '2rem',
      fontFamily: "'JetBrains Mono', 'Space Grotesk', monospace",
      color: 'hsl(192, 100%, 50%)',
      textAlign: 'center',
      gap: '1rem',
    }}>
      {/* Animated pulse ring */}
      <div style={{ position: 'relative', width: 64, height: 64, marginBottom: '0.5rem' }}>
        <div style={{
          position: 'absolute', inset: 0,
          borderRadius: '50%',
          border: '2px solid hsl(192, 100%, 50%)',
          opacity: 0.25,
        }} />
        <div style={{
          position: 'absolute', inset: 4,
          borderRadius: '50%',
          border: '2px solid transparent',
          borderTopColor: 'hsl(192, 100%, 50%)',
          animation: 'spin 1s linear infinite',
        }} />
        <div style={{
          position: 'absolute', inset: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: '1.5rem',
        }}>
          ⚡
        </div>
      </div>

      <h1 style={{
        fontSize: '1.25rem',
        letterSpacing: '0.06em',
        color: 'hsl(192, 100%, 50%)',
        margin: 0,
      }}>
        Waking up{dots}
      </h1>

      <p style={{
        color: 'hsl(210, 25%, 70%)',
        maxWidth: 380,
        fontSize: '0.875rem',
        lineHeight: 1.6,
        margin: 0,
      }}>
        CyberWiki is starting up after a period of inactivity.
        This usually takes under a minute — hang tight.
      </p>

      <p style={{
        color: 'hsl(215, 20%, 45%)',
        fontSize: '0.75rem',
        margin: 0,
      }}>
        Retrying automatically{dots}
      </p>

      <style>{`
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}

// ── Gate ────────────────────────────────────────────────────────────────────

export function SupabaseHealthGate({ children }: { children: React.ReactNode }) {
  const [health, setHealth] = useState<HealthState>('checking');
  const [attempt, setAttempt] = useState(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const check = useCallback(async () => {
    const alive = await probeSupabase();
    if (alive) {
      if (intervalRef.current) clearInterval(intervalRef.current);
      setHealth('alive');
    } else {
      setHealth('waking');
      setAttempt(a => a + 1);
    }
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  useEffect(() => {
    if (health === 'waking') {
      intervalRef.current = setInterval(check, POLL_INTERVAL_MS);
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [health, check]);

  if (health === 'checking') return null; // brief flash before first probe resolves
  if (health === 'waking')   return <WakingUpScreen attempt={attempt} />;
  return <>{children}</>;
}
