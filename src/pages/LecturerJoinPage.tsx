import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Layout from "@/components/Layout";
import NotFound from "@/pages/NotFound";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
export default function LecturerJoinPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const invitedEmail = params.get("email")?.trim().toLowerCase() ?? "";
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState(invitedEmail);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [createdEmail, setCreatedEmail] = useState<string | null>(null);
  if (!token) return <NotFound />;
  const redeem = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (password.length < 12) { toast.error("Use a password with at least 12 characters."); return; }
    if (password !== confirmPassword) { toast.error("Your passwords do not match."); return; }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("lecturer-redeem", { body: { token, email: normalizedEmail, displayName: displayName.trim(), password } });
      if (error) throw new Error(data?.error ?? error.message);
      if (!data?.ok) throw new Error(data?.error ?? "Could not redeem this invite.");
      setCreatedEmail(normalizedEmail); setPassword(""); setConfirmPassword("");
      toast.success("Lecturer account created. You can now sign in.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not redeem this invite."); }
    finally { setLoading(false); }
  };
  return <Layout><main className="flex-1 flex items-center justify-center px-4 py-10"><section className="card-cyber p-7 sm:p-8 w-full max-w-md">
    {createdEmail ? <div className="text-center space-y-4">
      <div className="mx-auto h-12 w-12 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xl">✓</div>
      <h1 className="text-xl font-bold text-foreground">Your lecturer account is ready</h1>
      <p className="text-sm text-muted-foreground">Sign in with {createdEmail} and the password you just created.</p>
      <Link to="/login" className="inline-flex justify-center w-full rounded-xl bg-primary text-primary-foreground px-4 py-3 text-sm font-semibold">Continue to sign in</Link>
    </div> : <>
      <div className="mb-6"><p className="text-xs uppercase tracking-widest text-primary font-semibold">Invite-only access</p>
        <h1 className="text-2xl font-bold text-foreground mt-2">Create your lecturer account</h1>
        <p className="text-sm text-muted-foreground mt-2">Complete the details below to activate your private lecturer workspace.</p>
      </div>
      <form onSubmit={redeem} className="space-y-4">
        <label className="block text-sm font-medium text-foreground">Full name
          <input required minLength={2} maxLength={100} autoComplete="name" value={displayName} onChange={e => setDisplayName(e.target.value)} className="mt-1.5 w-full rounded-xl border border-border bg-background px-3 py-3 text-sm" />
        </label>
        <label className="block text-sm font-medium text-foreground">Email address
          <input required type="email" autoComplete="email" value={email} readOnly={!!invitedEmail} onChange={e => setEmail(e.target.value)} className="mt-1.5 w-full rounded-xl border border-border bg-background px-3 py-3 text-sm read-only:opacity-75" />
          {invitedEmail && <span className="text-xs text-muted-foreground">This invite is restricted to this email address.</span>}
        </label>
        <label className="block text-sm font-medium text-foreground">Password
          <input required type="password" minLength={12} maxLength={128} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} className="mt-1.5 w-full rounded-xl border border-border bg-background px-3 py-3 text-sm" />
          <span className="text-xs text-muted-foreground">At least 12 characters.</span>
        </label>
        <label className="block text-sm font-medium text-foreground">Confirm password
          <input required type="password" minLength={12} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} className="mt-1.5 w-full rounded-xl border border-border bg-background px-3 py-3 text-sm" />
        </label>
        <button type="submit" disabled={loading || !email.trim() || !displayName.trim() || !password || !confirmPassword} className="w-full rounded-xl bg-primary text-primary-foreground px-4 py-3 text-sm font-semibold disabled:opacity-50">{loading ? "Creating account…" : "Redeem lecturer invite"}</button>
      </form>
    </>}
  </section></main></Layout>;
}
