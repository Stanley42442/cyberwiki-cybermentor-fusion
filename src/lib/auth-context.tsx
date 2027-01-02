import { log } from '@/lib/logger';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { UserProfile, Notification } from '@/lib/placeholder-data';
import { toast } from 'sonner';
import posthog from 'posthog-js';

interface AuthContextType {
  user: UserProfile | null;
  notifications: Notification[];
  unreadCount: number;
  loading: boolean;
  login: (matNumber: string, password: string) => Promise<void>;
  signup: (matNumber: string, displayName: string, yearLevel: number, password: string, realEmail: string, termsAcceptedAt: string) => Promise<{ needsVerification: boolean }>;
  logout: () => Promise<void>;
  verifyUser: (userId: string) => void;
  rejectUser: (userId: string, note: string) => void;
  promoteToAdmin: (userId: string) => Promise<void>;
  demoteFromAdmin: (userId: string) => Promise<void>;
  promoteToTrusted: (userId: string) => Promise<void>;
  demoteFromTrusted: (userId: string) => Promise<void>;
  updateUserStats: (matNumber: string, stats: Partial<UserProfile>) => void;
  allUsers: UserProfile[];
  fetchAllUsers: () => Promise<void>;
  markNotificationRead: (id: string) => void;
  addNotification: (n: Omit<Notification, 'id' | 'createdAt'>) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function rowToNotification(row: Record<string, unknown>): Notification {
  return {
    id: row.id as string,
    userId: row.user_id as string,
    type: row.type as Notification['type'],
    message: row.message as string,
    contributionId: row.contribution_id as string,
    read: row.read as boolean,
    createdAt: row.created_at as string,
  };
}

// Surfaces a toast for unread notifications the user hasn't already been
// shown — e.g. when extraction silently fails in the background after
// admin approval, this is what actually gets the "why" in front of the
// student, since the bell icon alone is easy to miss. Each notification ID
// is toasted at most once ever (tracked in localStorage), regardless of how
// many times fetchNotifications re-runs across a session — otherwise every
// auth refresh would re-announce the same still-unread item.
const TOASTED_KEY = 'cw_notif_toasted_ids';
const TOAST_CAP = 3;

function announceNewNotifications(notifications: Notification[]) {
  let toasted: string[] = [];
  try { toasted = JSON.parse(localStorage.getItem(TOASTED_KEY) ?? '[]'); } catch { /* ignore */ }
  const toastedSet = new Set(toasted);

  const fresh = notifications.filter(n => !n.read && !toastedSet.has(n.id));
  if (fresh.length === 0) return;

  const toShow = fresh.slice(0, TOAST_CAP);
  for (const n of toShow) {
    const isGoodNews = n.type === 'ai_accepted' || n.type === 'admin_approved';
    if (isGoodNews) toast.success(n.message);
    else toast.warning(n.message, { duration: 8000 });
  }
  if (fresh.length > TOAST_CAP) {
    toast.info(`+${fresh.length - TOAST_CAP} more notification(s) — check the bell icon.`);
  }

  try {
    localStorage.setItem(TOASTED_KEY, JSON.stringify([...toastedSet, ...fresh.map(n => n.id)].slice(-500)));
  } catch { /* ignore */ }
}

function matToEmail(mat: string) { return `${mat.toLowerCase().replace(/\//g, '')}@student.uniport.edu.ng`; }

function rowToUser(row: Record<string, unknown>): UserProfile {
  return {
    id: row.id as string,
    mat_number: (row.mat_number as string) ?? '',
    display_name: (row.display_name as string) ?? 'Student',
    email: row.email as string | undefined,
    year_level: (row.year_level as number) ?? 1,
    tier: (row.tier as UserProfile['tier']) ?? 'verified_student',
    subscription_expires_at: (row.subscription_expires_at as string | null) ?? null,
    plan_type: (row.plan_type as UserProfile['plan_type']) ?? null,
    status: (row.status as UserProfile['status']) ?? 'verified',
    accuracy_score: Number(row.accuracy_score) || 0,
    reviewed_contributions: (row.reviewed_contributions as number) ?? 0,
    total_contributions: (row.total_contributions as number) ?? 0,
    rejection_note: row.rejection_note as string | undefined,
    created_at: (row.created_at as string) ?? new Date().toISOString(),
    // Tutor personalisation fields — present on full select(*), null on fallback
    career_path: (row.career_path as string | null) ?? null,
    tutor_level: (row.tutor_level as number) ?? 1,
    weak_areas: (row.weak_areas as string[]) ?? [],
    avatar_url: (row.avatar_url as string | null) ?? null,
    terms_accepted_at: (row.terms_accepted_at as string | null) ?? null,
  };
}

// Supabase query with timeout — prevents infinite hang
// 20 s gives cold-start enough headroom to succeed on first attempt instead of
// timing out, logging an error, falling back to cache, and retrying.
// Safe to increase because setLoading(false) fires before loadProfile runs —
// the user already sees the page from cache, so a longer timeout costs them nothing.
// Accept PromiseLike<T> so Supabase PostgREST builders (which only implement .then(),
// not the full Promise interface) are valid arguments.
async function withTimeout<T>(promise: PromiseLike<T>, ms = 20000): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Query timed out after ${ms}ms`)), ms);
  });
  try {
    // Promise.resolve() converts PromiseLike → real Promise so .race() can use it
    return await Promise.race([Promise.resolve(promise), timeout]);
  } finally {
    clearTimeout(timer!);
  }
}

// ── Cache helpers ───────────────────────────────────────────────────────────
const PROFILE_CACHE_KEY = 'cyberwiki-profile-cache';

function getCachedProfile(): UserProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw);
    // Must have at least id + tier to be a valid cache entry
    if (!cached?.id || !cached?.tier) return null;
    return cached as UserProfile;
  } catch { return null; }
}

function setCachedProfile(p: UserProfile) {
  try { localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(p)); } catch { /**/ }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  // Use a generation counter instead of a boolean lock.
  // Each loadProfile call increments it; only the latest call commits its result.
  const profileGenRef = useRef(0);
  // Track last processed auth session to deduplicate onAuthStateChange events
  const lastSessionIdRef = useRef<string | null>(null);
  // Track whether allUsers has been fetched (lazy load)
  const allUsersFetchedRef = useRef(false);

  // Fetch notifications for whichever user just got committed. user_id on
  // the row may be either the auth UUID (admin-targeted notifications) or
  // the mat_number (student-targeted notifications) — match both, same as
  // the RLS policy and Header.tsx's existing filter.
  const fetchNotifications = useCallback(async (profile: UserProfile) => {
    try {
      const ids = [profile.id, profile.mat_number].filter(Boolean) as string[];
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .in('user_id', ids)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      if (data) {
        const parsed = data.map(rowToNotification);
        setNotifications(parsed);
        announceNewNotifications(parsed);
      }
    } catch (e) {
      log.error('auth', 'fetchNotifications failed', { error: String(e) });
    }
  }, []);

  // Fetch and set user profile — never throws, never hangs
  const loadProfile = useCallback(async (
    userId: string,
    email?: string,
    meta?: Record<string, string>
  ) => {
    // Bump the generation so any in-flight older call won't overwrite us
    const myGen = ++profileGenRef.current;

    const commit = (profile: UserProfile) => {
      // Only apply if we are still the most-recent call
      if (profileGenRef.current === myGen) {
        setUser(profile);
        setCachedProfile(profile);
        fetchNotifications(profile);
      }
    };

    try {
      const { data } = await withTimeout(
        supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
      );

      if (data) {
        const profile = rowToUser(data as Record<string, unknown>);
        commit(profile);
        return;
      }

      // No profile yet — create one. Use upsert so it's idempotent.
      const mat = meta?.mat_number ?? (email?.split('@')[0] ?? userId.slice(0, 8));
      const { data: created } = await withTimeout(
        supabase.from('profiles').upsert({
          id: userId,
          mat_number: mat,
          display_name: meta?.display_name ?? mat,
          email: email ?? null,
          year_level: meta?.year_level ? Number(meta.year_level) : 1,
          status: 'verified',
          accuracy_score: 0,
          reviewed_contributions: 0,
          total_contributions: 0,
        }, { onConflict: 'id' }).select().single()
      );
      if (created) commit(rowToUser(created as Record<string, unknown>));

    } catch (e) {
      log.error('auth', 'loadProfile failed', { userId, error: String(e) });

      // Restore from localStorage cache — preserves admin tier across timeouts
      try {
        const cached = JSON.parse(localStorage.getItem('cyberwiki-profile-cache') || '{}');
        if (cached.id === userId && cached.tier) {
          commit({
            id: userId,
            mat_number: cached.mat_number ?? meta?.mat_number ?? '',
            display_name: cached.display_name ?? meta?.display_name ?? 'Student',
            email: email,
            year_level: 1,
            tier: cached.tier,
            status: 'verified',
            accuracy_score: 0,
            reviewed_contributions: 0,
            total_contributions: 0,
            created_at: new Date().toISOString(),
          });

          // Background retry — DB may have been cold. Try again after 5 s.
          // If it succeeds, the profile silently upgrades from cache to the real row.
          setTimeout(async () => {
            try {
              const { data } = await withTimeout(
                supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
                8000
              );
              if (data) commit(rowToUser(data as Record<string, unknown>));
            } catch { /* ignore — cache is already in place */ }
          }, 5000);

          return;
        }
      } catch { /**/ }

      // Final fallback — no cache available
      commit({
        id: userId,
        mat_number: meta?.mat_number ?? '',
        display_name: meta?.display_name ?? 'Student',
        email: email,
        year_level: 1,
        tier: 'verified_student',
        status: 'verified',
        accuracy_score: 0,
        reviewed_contributions: 0,
        total_contributions: 0,
        created_at: new Date().toISOString(),
      });
    }
  }, [fetchNotifications]);
  // Deduplicates: once fetched, won't re-fetch unless force=true.
  const fetchAllUsers = useCallback(async (force = false) => {
    if (allUsersFetchedRef.current && !force) return;
    try {
      const { data } = await withTimeout(supabase.from('profiles').select('*'));
      if (data) {
        setAllUsers(data.map(r => rowToUser(r as Record<string, unknown>)));
        allUsersFetchedRef.current = true;
      }
    } catch (e) { log.error('auth', 'fetchAllUsers failed', { error: String(e) }); }
  }, []);

  useEffect(() => {
    let mounted = true;

    // ── KEY CHANGE ─────────────────────────────────────────────────────────────
    // We no longer call getSession() in boot. getSession() is slow on free-tier
    // and duplicates what onAuthStateChange already does on initialization.
    // onAuthStateChange fires INITIAL_SESSION (or no event) shortly after mount,
    // which is all we need. This eliminates the 15 s boot timeout.
    // ───────────────────────────────────────────────────────────────────────────

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!mounted) return;

      log.info('auth', 'onAuthStateChange', { event, userId: session?.user?.id ?? null });

      if (session?.user) {
        // Deduplicate: skip if we already processed this exact session
        const sid = session.access_token;
        if (lastSessionIdRef.current === sid && event !== 'SIGNED_IN') {
          setLoading(false);
          return;
        }
        lastSessionIdRef.current = sid;

        // Show cached profile INSTANTLY while the network request runs in background
        const cached = getCachedProfile();
        if (cached && cached.id === session.user.id) {
          setUser(cached);
        }

        setLoading(false); // resolve loading immediately on any authenticated event
        const meta = session.user.user_metadata as Record<string, string>;
        // loadProfile refreshes from DB in background — generation counter handles races
        loadProfile(session.user.id, session.user.email ?? undefined, meta);
        // NOTE: loadAllProfiles is now LAZY — pages that need it call fetchAllUsers() themselves
      } else {
        // No session — stop loading and clear user
        setLoading(false);
        lastSessionIdRef.current = null;
        if (event === 'SIGNED_OUT') { setUser(null); setNotifications([]); }
        // INITIAL_SESSION with no user = not logged in
        if (event === 'INITIAL_SESSION') setUser(null);
      }
    });

    return () => { mounted = false; subscription.unsubscribe(); };
  }, [loadProfile]);

  // login() ONLY does signInWithPassword — no blocking profile fetch
  // onAuthStateChange above handles the profile in background
  const login = async (matNumber: string, password: string) => {
    // Look up the real email stored at signup. Fall back to the generated email
    // for legacy accounts created before the real-email requirement.
    const isEmailLogin = matNumber.includes('@');
    const { data: profileRow } = isEmailLogin ? { data: null } : await supabase
      .from('profiles').select('email').eq('mat_number', matNumber).maybeSingle();
    const email = isEmailLogin ? matNumber.trim().toLowerCase() : (profileRow?.email && !profileRow.email.endsWith('@student.uniport.edu.ng'))
      ? profileRow.email
      : matToEmail(matNumber);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      if (error.message.includes('Email not confirmed'))
        throw new Error('Please verify your email before signing in. Check your inbox (and your spam or junk folder) for the verification link.');
      if (error.message.includes('Invalid login credentials'))
        throw new Error('Wrong matriculation number or password.');
      throw new Error(error.message);
    }
    log.info('auth', 'signInWithPassword success', { mat: matNumber });
    // Don't await profile — onAuthStateChange handles it.
    // login() returns here immediately after successful auth.
  };

  const signup = async (
    matNumber: string, displayName: string, yearLevel: number, password: string, realEmail: string, termsAcceptedAt: string
  ): Promise<{ needsVerification: boolean }> => {
    // Pre-flight duplicate checks — must run BEFORE auth.signUp.
    // Supabase silently "succeeds" on duplicate emails when confirmation is ON,
    // and a duplicate mat_number would create a ghost auth user with no profile.
    const [{ data: matRow }, { data: emailRow }] = await Promise.all([
      supabase.from('profiles').select('id').eq('mat_number', matNumber).maybeSingle(),
      supabase.from('profiles').select('id').ilike('email', realEmail).maybeSingle(),
    ]);
    if (matRow)   throw new Error('That matriculation number is already registered. Try signing in instead.');
    if (emailRow) throw new Error('That email address is already in use. Try signing in or use a different email.');

    const { data, error } = await supabase.auth.signUp({
      email: realEmail, password,
      options: {
        data: { mat_number: matNumber, display_name: displayName, year_level: String(yearLevel) },
        // Verification link lands the user on /about with their session
        // already active — that's where new accounts are meant to land.
        emailRedirectTo: `${window.location.origin}/about`,
      },
    });
    if (error) throw new Error(error.message);
    if (!data.user) throw new Error('Signup failed — no user returned. Check Supabase settings.');

    // Upsert profile only if we got a session (email confirmation OFF).
    // When confirmation is ON, Supabase returns no session and the upsert
    // would fail with 401 (anon key blocked by RLS).  The profile will be
    // created via onAuthStateChange → loadProfile once the user verifies.
    if (data.session) {
      try {
        await withTimeout(supabase.from('profiles').upsert({
          id: data.user.id,
          mat_number: matNumber,
          display_name: displayName,
          email: realEmail,
          year_level: yearLevel,
          tier: 'verified_student',
          status: 'verified',
          accuracy_score: 0,
          reviewed_contributions: 0,
          total_contributions: 0,
          terms_accepted_at: termsAcceptedAt,
        }, { onConflict: 'id' }));
      } catch (e) { log.error('auth', 'Signup upsert failed', { error: String(e) }); }
    }

    posthog.capture('user_signed_up', { mat_number: matNumber, year_level: yearLevel });

    // No session means Supabase is waiting for email confirmation
    return { needsVerification: !data.session };
  };

  const logout = async () => { await supabase.auth.signOut(); setUser(null); setNotifications([]); };

  const updateProfileInDB = useCallback(async (userId: string, updates: Record<string, unknown>) => {
    try {
      const safeUpdates = { ...updates };
      delete safeUpdates.tier;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await supabase.from('profiles').update(safeUpdates as any).eq('id', userId);
      await fetchAllUsers(true); // force refresh since we just mutated
      if (user?.id === userId) await loadProfile(userId);
    } catch (e) { log.error('auth', 'updateProfileInDB failed', { error: String(e) }); }
  }, [user, fetchAllUsers, loadProfile]);

  const updateUserTierInDB = useCallback(async (userId: string, tier: 'admin' | 'verified_student' | 'trusted_contributor') => {
    try {
      const { data, error } = await supabase.functions.invoke('admin-action', {
        body: { action: 'update_user_tier', payload: { userId, tier } },
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error ?? 'Tier update failed');
      await fetchAllUsers(true);
      if (user?.id === userId) await loadProfile(userId);
      return true;
    } catch (e) {
      log.error('auth', 'updateUserTierInDB failed', { error: String(e) });
      toast.error('Could not update user tier');
      return false;
    }
  }, [user, fetchAllUsers, loadProfile]);

  const verifyUser = (id: string) => { updateProfileInDB(id, { status: 'verified' }); toast.success('User verified'); };
  const rejectUser = (id: string, n: string) => { updateProfileInDB(id, { status: 'rejected', rejection_note: n }); toast.success('Rejected'); };
  const promoteToAdmin = async (id: string) => { if (await updateUserTierInDB(id, 'admin')) toast.success('Promoted to admin'); };
  const demoteFromAdmin = async (id: string) => { if (await updateUserTierInDB(id, 'verified_student')) toast.success('Demoted'); };
  const promoteToTrusted = async (id: string) => { if (await updateUserTierInDB(id, 'trusted_contributor')) toast.success('Promoted to trusted'); };
  const demoteFromTrusted = async (id: string) => { if (await updateUserTierInDB(id, 'verified_student')) toast.success('Demoted'); };
  const updateUserStats   = (mat: string, stats: Partial<UserProfile>) => {
    const t = allUsers.find(u => u.mat_number === mat);
    if (t) updateProfileInDB(t.id, stats as Record<string, unknown>);
  };

  // Matches Header.tsx's existing filter — a row's user_id may be either
  // the auth UUID or the mat_number, depending on which call site created it.
  const unreadCount = notifications.filter(n => (n.userId === user?.id || n.userId === user?.mat_number) && !n.read).length;

  const markNotificationRead = (id: string) => {
    setNotifications(p => p.map(n => n.id === id ? { ...n, read: true } : n));
    supabase.from('notifications').update({ read: true }).eq('id', id)
      .then(({ error }) => { if (error) log.error('auth', 'markNotificationRead failed', { error: error.message }); });
  };

  const addNotification = (n: Omit<Notification, 'id' | 'createdAt'>) => {
    // Only reflect it in this session's own local state when it's actually
    // for the signed-in user — e.g. notifyAdmins() targeting OTHER admins
    // should never show up in the submitting student's own notification list.
    const isForMe = !!user && (n.userId === user.id || n.userId === user.mat_number);
    if (isForMe) {
      setNotifications(p => [{ ...n, id: crypto.randomUUID(), createdAt: new Date().toISOString() }, ...p]);
    }
    // Persist regardless of who it's for — this is what actually lets the
    // real recipient see it next time their own session fetches notifications.
    supabase.from('notifications').insert({
      user_id: n.userId,
      type: n.type,
      message: n.message,
      contribution_id: n.contributionId || null,
      read: n.read,
    }).then(({ error }) => { if (error) log.error('auth', 'addNotification insert failed', { error: error.message }); });
  };

  return (
    <AuthContext.Provider value={{
      user, notifications, unreadCount, loading, login, signup, logout,
      verifyUser, rejectUser, promoteToAdmin, demoteFromAdmin, promoteToTrusted, demoteFromTrusted,
      updateUserStats, allUsers, fetchAllUsers, markNotificationRead, addNotification,
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
