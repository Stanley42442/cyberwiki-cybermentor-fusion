import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';

/** Re-sends the signup verification email, with a 60s cooldown. */
const ResendVerification = ({ email: fixed }: { email?: string }) => {
  const [typed, setTyped] = useState('');
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);
  const email = (fixed ?? typed).trim().toLowerCase();

  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const resend = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast.error('Enter the email you signed up with'); return; }
    setSending(true);
    const { error } = await supabase.auth.resend({
      type: 'signup', email,
      options: { emailRedirectTo: `${window.location.origin}/about` },
    });
    setSending(false);
    if (error) { toast.error(error.message); return; }
    setWait(60);
    toast.success('If that account still needs verification, a new email is on its way.');
  };

  return (
    <div className="mt-4 space-y-2">
      {!fixed && (
        <input type="email" value={typed} onChange={e => setTyped(e.target.value)} placeholder="Email you signed up with"
          className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground text-sm" />
      )}
      <button type="button" onClick={resend} disabled={sending || wait > 0}
        className="w-full py-3 rounded-xl border border-primary text-primary font-semibold text-sm disabled:opacity-50">
        {sending ? 'Sending…' : wait ? `Resend again in ${wait}s` : 'Resend verification email'}
      </button>
    </div>
  );
};

export default ResendVerification;
