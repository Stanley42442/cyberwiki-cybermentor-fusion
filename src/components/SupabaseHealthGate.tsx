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
    // ANY HTTP response means the server is up and responding.
    // Only a network error or timeout means the project is paused/down.
    // We do NOT check res.ok — a 401 (bad/missing key) still means Supabase is alive.
    await fetch(`${SUPABASE_URL}/rest/v1/`, {
      headers: { apikey: SUPABASE_KEY },
      signal: AbortSignal.timeout(8000),
    });
    return true;
  } catch {
    return false;
  }
}

// ── Waking-up screen ────────────────────────────────────────────────────────

function WakingUpScreen({ attempt }: { attempt: number }) {
  const ellipsis = ['   ', '.  ', '.. ', '...'][attempt % 4];
  const elapsedSeconds = attempt * (POLL_INTERVAL_MS / 1000);
  const showExtraNote = elapsedSeconds >= 60;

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
      textAlign: 'center',
      gap: '1.25rem',
    }}>
      {/* Spinner */}
      <div style={{ position: 'relative', width: 72, height: 72, marginBottom: '0.25rem' }}>
        <div style={{
          position: 'absolute', inset: 0,
          borderRadius: '50%',
          border: '2px solid hsl(192, 100%, 50%)',
          opacity: 0.15,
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
          fontSize: '1.75rem',
        }}>
          ⚡
        </div>
      </div>

      {/* Heading */}
      <h1 style={{
        fontSize: '1.3rem',
        letterSpacing: '0.06em',
        color: 'hsl(192, 100%, 50%)',
        margin: 0,
      }}>
        We're waking up{ellipsis}
      </h1>

      {/* Apology */}
      <p style={{
        color: 'hsl(210, 25%, 75%)',
        maxWidth: 400,
        fontSize: '0.9rem',
        lineHeight: 1.7,
        margin: 0,
      }}>
        We're really sorry for the wait. CyberWiki went to sleep after a period
        of inactivity and is now starting back up. This usually takes{' '}
        <span style={{ color: 'hsl(192, 100%, 70%)', fontWeight: 600 }}>
          less than a minute
        </span>
        {' '}— we appreciate your patience.
      </p>

      {/* Extra note after 60 seconds */}
      {showExtraNote && (
        <p style={{
          color: 'hsl(38, 92%, 65%)',
          maxWidth: 400,
          fontSize: '0.82rem',
          lineHeight: 1.6,
          margin: 0,
          padding: '0.75rem 1rem',
          border: '1px solid hsl(38, 92%, 35%)',
          borderRadius: '0.5rem',
          background: 'hsl(38, 92%, 8%)',
        }}>
          Still starting up — this is taking a little longer than usual.
          Please don't close the tab; we'll get you in as soon as possible.
        </p>
      )}

      {/* Manual refresh */}
      <button
        onClick={() => window.location.reload()}
        style={{
          background: 'transparent',
          border: '1px solid hsl(192, 100%, 30%)',
          borderRadius: '0.4rem',
          color: 'hsl(192, 100%, 60%)',
          cursor: 'pointer',
          fontSize: '0.8rem',
          padding: '0.4rem 1rem',
          margin: 0,
        }}
      >
        Refresh now
      </button>

      {/* Retry indicator */}
      <p style={{
        color: 'hsl(215, 20%, 40%)',
        fontSize: '0.75rem',
        margin: 0,
      }}>
        Checking again automatically{ellipsis}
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

  if (health === 'checking') return (
    <div style={{
      minHeight: '100vh',
      background: 'hsl(217, 62%, 8%)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    }}>
      <div style={{
        width: 36, height: 36,
        borderRadius: '50%',
        border: '2px solid transparent',
        borderTopColor: 'hsl(192, 100%, 50%)',
        animation: 'spin 1s linear infinite',
      }} />
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
  if (health === 'waking') return <WakingUpScreen attempt={attempt} />;
  return <>{children}</>;
}
