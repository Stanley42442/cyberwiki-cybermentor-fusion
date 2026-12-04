// Shown once to signed-in students who have not chosen yet (covers new signups after verification).
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/auth-context';
import { getPrefs, savePrefs } from '@/lib/conceptMemory';

const PlacementPrompt = () => {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [show, setShow] = useState(false);

  useEffect(() => {
    setShow(false);
    if (!user || pathname === '/placement') return;
    let live = true;
    getPrefs(user.id).then(p => { if (live) setShow(p === null); });
    return () => { live = false; };
  }, [user?.id, pathname]);

  if (!show || !user) return null;
  return (
    <div role="dialog" aria-label="Personalise your tutor" className="fixed bottom-4 left-4 right-4 sm:left-auto sm:max-w-sm z-50 rounded-xl border border-primary bg-card p-4 shadow-lg">
      <p className="text-sm font-semibold">Personalise your tutor?</p>
      <p className="text-xs text-muted-foreground mt-1">A short optional test helps it focus on your weak areas. Without it, lessons are the same for everyone.</p>
      <div className="flex gap-3 mt-3 items-center">
        <Link to="/placement" className="rounded-lg bg-primary text-primary-foreground px-3 py-1.5 text-xs font-semibold">See options</Link>
        <button className="text-xs text-muted-foreground" onClick={() => { setShow(false); savePrefs(user.id, { monitoring: false, placement_status: 'skipped' }).catch(() => {}); }}>Skip</button>
      </div>
    </div>
  );
};

export default PlacementPrompt;
