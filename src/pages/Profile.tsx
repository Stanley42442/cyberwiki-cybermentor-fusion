import { AI_V2 } from '@/lib/featureFlags';
import { useState, useRef, useCallback, useEffect } from "react";
import { FONT_SIZES, type FontSizeKey, getSavedFontSize, applyFontSize } from "@/lib/font-size";
import AvatarCropModal from "@/components/AvatarCropModal";
import Layout from "@/components/Layout";
import LearningProfile from "@/components/LearningProfile";
import StudentMemorySettings from "@/components/StudentMemorySettings";
import { useAuth } from "@/lib/auth-context";
import { useContributions } from "@/lib/contributions-context";
import { supabase } from "@/integrations/supabase/client";
import { Link, Navigate } from "react-router-dom";
import { toast } from "sonner";

const Profile = () => {
  const { user, updateUserStats } = useAuth();
  const { contributions } = useContributions();

  // Email state
  const [newEmail, setNewEmail] = useState("");
  const [emailLoading, setEmailLoading] = useState(false);

  // Display name state
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState("");
  const [nameLoading, setNameLoading] = useState(false);

  // Font size state
  const [fontSize, setFontSizeState] = useState<FontSizeKey>(getSavedFontSize);
  const handleFontSize = (key: FontSizeKey) => {
    applyFontSize(key);
    setFontSizeState(key);
  };

  // Avatar state
  const [avatarLoading, setAvatarLoading] = useState(false);
  const [cropSrc, setCropSrc] = useState<string | null>(null);   // object URL shown in modal
  const fileInputRef = useRef<HTMLInputElement>(null);

  // handleCropConfirm must be declared before any early return (Rules of Hooks)
  const handleCropConfirm = useCallback(async (blob: Blob) => {
    if (blob.size > 2 * 1024 * 1024) {
      toast.error('Cropped image exceeds 2 MB — try a smaller source image');
      setCropSrc(null);
      return;
    }
    setCropSrc(null);
    setAvatarLoading(true);
    try {
      const userId = user?.id ?? '';
      const matNumber = user?.mat_number ?? '';
      const path = `${userId}/avatar.webp`;
      const { error: uploadErr } = await supabase.storage
        .from('avatars')
        .upload(path, blob, { upsert: true, contentType: 'image/webp' });
      if (uploadErr) throw new Error(uploadErr.message);

      const { data: urlData } = supabase.storage.from('avatars').getPublicUrl(path);
      const publicUrl = `${urlData.publicUrl}?t=${Date.now()}`;

      const { error: dbErr } = await supabase
        .from('profiles')
        .update({ avatar_url: publicUrl })
        .eq('id', userId);
      if (dbErr) throw new Error(dbErr.message);

      updateUserStats(matNumber, { avatar_url: publicUrl });
      toast.success('Profile picture updated!');
    } catch (err: unknown) {
      toast.error((err as Error).message || 'Failed to upload image');
    }
    setAvatarLoading(false);
  }, [user?.id, user?.mat_number, updateUserStats]);

  if (!user) return <Navigate to="/login" />;

  const hasRealEmail = user.email && !user.email.endsWith('@student.uniport.edu.ng');

  // ── Handlers ──────────────────────────────────────────────────────────

  const handleEmailUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
      toast.error('Enter a valid email address');
      return;
    }
    setEmailLoading(true);
    try {
      const { error: authErr } = await supabase.auth.updateUser({ email: newEmail.trim().toLowerCase() });
      if (authErr) throw new Error(authErr.message);
      await supabase.from('profiles').update({ email: newEmail.trim().toLowerCase() }).eq('id', user.id);
      toast.success('Email updated! Use this email for future password resets.');
      setNewEmail('');
    } catch (err) {
      toast.error((err as Error).message || 'Failed to update email');
    }
    setEmailLoading(false);
  };

  const handleNameUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || trimmed.length < 2) {
      toast.error('Name must be at least 2 characters');
      return;
    }
    if (trimmed.length > 50) {
      toast.error('Name must be 50 characters or less');
      return;
    }
    setNameLoading(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ display_name: trimmed })
        .eq('id', user.id);
      if (error) throw new Error(error.message);
      // Update the in-memory user so the UI reflects the change immediately
      updateUserStats(user.mat_number, { display_name: trimmed });
      toast.success('Name updated!');
      setEditingName(false);
      setNewName('');
    } catch (err) {
      toast.error((err as Error).message || 'Failed to update name');
    }
    setNameLoading(false);
  };

  // Step 1: file selected → open crop modal
  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      toast.error('Only JPEG, PNG, WebP, or GIF images are allowed');
      return;
    }
    // Revoke any previous object URL to avoid memory leaks
    if (cropSrc) URL.revokeObjectURL(cropSrc);
    setCropSrc(URL.createObjectURL(file));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Step 2: user confirmed crop → handled by handleCropConfirm (declared above early return)

  const handleCropCancel = () => {
    if (cropSrc) URL.revokeObjectURL(cropSrc);
    setCropSrc(null);
  };

  // ── Stats ──────────────────────────────────────────────────────────────

  const userContribs = contributions.filter(c => c.authorMatNumber === user.mat_number);
  const approved = userContribs.filter(c => c.status === 'admin_approved');
  const reviewed = userContribs.filter(c => c.reviewOutcome);
  const acceptedAsIs = reviewed.filter(c => c.reviewOutcome === 'accepted_as_is').length;
  const acceptedWithEdits = reviewed.filter(c => c.reviewOutcome === 'accepted_with_edits').length;
  const eligible = reviewed.length >= 3;
  const score = reviewed.length > 0 ? ((acceptedAsIs * 1.0 + acceptedWithEdits * 0.5) / reviewed.length) * 100 : 0;

  const tierBadge: Record<string, string> = {
    admin: '👑 Admin',
    trusted_contributor: '⭐ Trusted Contributor',
    verified_student: '✓ Verified Student',
    guest: 'Guest',
  };

  return (
    <Layout>
      <div className="container mx-auto px-4 py-8 max-w-2xl overflow-x-hidden">
        <h1 className="text-3xl font-bold text-foreground mb-6">Profile</h1>

        {/* ── Alert for existing users without a real email ── */}
        {!hasRealEmail && (
          <div className="mb-6 p-4 rounded-xl border border-amber-400/40 bg-amber-400/8 flex items-start gap-3">
            <span className="text-amber-400 text-lg flex-shrink-0">⚠️</span>
            <div>
              <p className="text-sm font-semibold text-amber-400">Add your email address</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Your account was created without a real email. Without one, password reset won't work.
                Add it below — it only takes a second.
              </p>
            </div>
          </div>
        )}

        {/* ── Profile card ── */}
        <div className="card-cyber p-6 mb-6">
          <div className="flex items-center gap-4 mb-4">

            {/* Avatar with upload button */}
            <div className="relative flex-shrink-0">
              <div className="h-16 w-16 rounded-full bg-primary/20 border border-primary/30 overflow-hidden flex items-center justify-center">
                {user.avatar_url ? (
                  <img
                    src={user.avatar_url}
                    alt={user.display_name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-primary text-2xl font-bold">
                    {user.display_name.charAt(0).toUpperCase()}
                  </span>
                )}
              </div>
              {/* Upload overlay */}
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={avatarLoading}
                className="absolute inset-0 rounded-full bg-black/50 flex items-center justify-center opacity-0 hover:opacity-100 transition-opacity disabled:opacity-50 cursor-pointer"
                title="Change profile picture"
              >
                {avatarLoading ? (
                  <span className="text-white text-xs">…</span>
                ) : (
                  <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                )}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={handleFileSelected}
              />
            </div>

            {/* Name + mat number */}
            <div className="flex-1 min-w-0">
              {editingName ? (
                <form onSubmit={handleNameUpdate} className="flex gap-2 mb-1">
                  <input
                    type="text"
                    value={newName}
                    onChange={e => setNewName(e.target.value)}
                    placeholder={user.display_name}
                    autoFocus
                    className="flex-1 px-3 py-1.5 rounded-lg bg-background border border-primary text-foreground text-sm focus:outline-none min-w-0"
                  />
                  <button
                    type="submit"
                    disabled={nameLoading}
                    className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-50 flex-shrink-0"
                  >
                    {nameLoading ? '…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setEditingName(false); setNewName(''); }}
                    className="px-3 py-1.5 rounded-lg bg-secondary text-muted-foreground text-xs flex-shrink-0"
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2 mb-0.5">
                  <h2 className="text-xl font-bold text-foreground truncate">{user.display_name}</h2>
                  <button
                    onClick={() => { setEditingName(true); setNewName(user.display_name); }}
                    className="text-muted-foreground hover:text-primary transition-colors flex-shrink-0"
                    title="Edit name"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                  </button>
                </div>
              )}
              <p className="text-sm text-muted-foreground">{user.mat_number}</p>
              {hasRealEmail && (
                <p className="text-xs text-muted-foreground font-mono mt-0.5 truncate">{user.email}</p>
              )}
              <div className="flex items-center gap-2 mt-1 flex-wrap">
                <span className="badge-code">{tierBadge[user.tier]}</span>
                <span className={`badge-semester ${user.status === 'verified' ? 'text-primary' : user.status === 'rejected' ? 'text-destructive' : ''}`}>
                  {user.status}
                </span>
              </div>
            </div>
          </div>

          {/* Stats */}
          <div className="grid grid-cols-3 gap-4 text-center border-t border-border pt-4">
            <div>
              <p className="text-2xl font-bold text-foreground truncate">{userContribs.length}</p>
              <p className="text-xs text-muted-foreground">Total</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-primary">{approved.length}</p>
              <p className="text-xs text-muted-foreground">Approved</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-foreground">{eligible ? `${score.toFixed(0)}%` : 'N/A'}</p>
              <p className="text-xs text-muted-foreground">Accuracy</p>
            </div>
          </div>
        </div>

        {AI_V2 && <LearningProfile userId={user.id} />}
        {AI_V2 && <StudentMemorySettings userId={user.id} />}

        {/* ── Accessibility ── */}
        <div className="card-cyber p-6 mb-6">
          <h2 className="text-lg font-bold text-foreground mb-1">Accessibility</h2>
          <p className="text-xs text-muted-foreground mb-4">
            Adjust the text size across the entire website. Saved in your browser.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {FONT_SIZES.map(({ key, label, px }) => (
              <button
                key={key}
                onClick={() => handleFontSize(key)}
                className={`flex flex-col items-center px-4 py-2.5 rounded-xl border text-sm font-medium transition-all w-full ${
                  fontSize === key
                    ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                    : 'bg-background border-border text-muted-foreground hover:border-primary/40 hover:text-foreground'
                }`}
              >
                <span style={{ fontSize: `${px}px`, lineHeight: 1 }} className="font-bold mb-0.5">A</span>
                <span className="text-[10px] opacity-80">{label}</span>
              </button>
            ))}
          </div>
          {fontSize !== 'default' && (
            <p className="text-xs text-muted-foreground mt-3 flex items-center gap-1.5">
              <span className="text-primary">✓</span>
              Larger text is active. Select Default to restore the original size.
            </p>
          )}
        </div>

        {/* ── Email & Security ── */}
        <div className="card-cyber p-6 mb-6">
          <h2 className="text-lg font-bold text-foreground mb-1">
            {hasRealEmail ? 'Update Email' : 'Add Email Address'}
          </h2>
          <p className="text-xs text-muted-foreground mb-4">
            {hasRealEmail
              ? 'Change the email used for password recovery.'
              : 'Required for password reset. Your personal email — not a school address.'}
          </p>
          <form onSubmit={handleEmailUpdate} className="flex gap-2">
            <input
              type="email"
              placeholder={hasRealEmail ? 'New email address' : 'e.g. chidi@gmail.com'}
              value={newEmail}
              onChange={e => setNewEmail(e.target.value)}
              className="flex-1 min-w-0 px-4 py-2.5 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors text-sm"
            />
            <button
              type="submit"
              disabled={emailLoading}
              className="px-5 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50 min-h-[44px] flex-shrink-0"
            >
              {emailLoading ? 'Saving…' : 'Save'}
            </button>
          </form>
        </div>


        {/* ── Legal ── */}
        <div className="card-cyber p-6 mt-6">
          <h2 className="text-lg font-bold text-foreground mb-1">Legal</h2>
          <p className="text-xs text-muted-foreground mb-4">
            Review the policies that govern your use of CyberWiki.
            {user?.terms_accepted_at && (
              <span className="block mt-1">
                Accepted on {new Date(user.terms_accepted_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.
              </span>
            )}
          </p>
          <div className="flex flex-col sm:flex-row gap-3">
            <Link
              to="/terms"
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border text-sm text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors"
            >
              <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
              </svg>
              Terms of Service
            </Link>
            <Link
              to="/privacy"
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border text-sm text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors"
            >
              <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z" />
              </svg>
              Privacy Policy
            </Link>
          </div>
        </div>

        {/* ── Contributions ── */}
        <h2 className="text-lg font-bold text-foreground mb-3 mt-12">Your Contributions</h2>
        {userContribs.length === 0 ? (
          <div className="card-cyber p-8 text-center text-muted-foreground text-sm">
            No contributions yet.{' '}
            <Link to="/contribute" className="text-primary hover:underline">Start contributing</Link>
          </div>
        ) : (
          <div className="space-y-3">
            {userContribs.map(c => (
              <Link key={c.id} to={`/course/${c.courseId}`} className="card-cyber p-4 block">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-foreground">{c.title}</h3>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${
                    c.status === 'admin_approved' ? 'bg-primary/15 text-primary' :
                    c.status.includes('rejected') ? 'bg-destructive/15 text-destructive' :
                    'bg-secondary text-muted-foreground'
                  }`}>
                    {c.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">{new Date(c.submittedAt).toLocaleDateString()}</p>
              </Link>
            ))}
          </div>
        )}
      </div>
      {/* ── Avatar crop modal ── */}
      {cropSrc && (
        <AvatarCropModal
          imageSrc={cropSrc}
          onConfirm={handleCropConfirm}
          onCancel={handleCropCancel}
        />
      )}
      {AI_V2 && (
        <div className="container mx-auto px-4 pb-8 text-center">
          <Link to="/placement" className="text-sm text-primary hover:underline">Tutor personalisation settings</Link>
        </div>
      )}
    </Layout>
  );
};

export default Profile;
