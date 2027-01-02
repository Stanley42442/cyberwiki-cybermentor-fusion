import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import Layout from "@/components/Layout";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import ResendVerification from "@/components/ResendVerification";

const Login = () => {
  const [matric, setMatric] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [awaitingUser, setAwaitingUser] = useState(false);
  const [needsVerify, setNeedsVerify] = useState(false);

  // Forgot password state
  const [showReset, setShowReset] = useState(false);
  const [resetMatric, setResetMatric] = useState("");
  const [resetLoading, setResetLoading] = useState(false);

  const { login, user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  // Navigate once user is set in context after login
  useEffect(() => {
    if (awaitingUser && user) {
      setAwaitingUser(false);
      navigate(user?.tier === 'lecturer' ? '/lecturer' : '/');
    }
  }, [awaitingUser, user, navigate]);

  // Already logged in — redirect immediately
  useEffect(() => {
    if (!authLoading && user) navigate(user.tier === 'lecturer' ? '/lecturer' : '/');
  }, [authLoading, user, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matric || !password) { toast.error('Please fill in all fields'); return; }
    setLoading(true);
    try {
      await login(matric, password);
      toast.success('Welcome back!');
      setAwaitingUser(true);
    } catch (err) {
      toast.error((err as Error).message || 'Login failed');
      if ((err as Error).message?.includes('verify your email')) setNeedsVerify(true);
      setLoading(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetMatric.trim()) { toast.error('Enter your matriculation number or lecturer email'); return; }
    setResetLoading(true);
    try {
      // Lecturer accounts can reset directly by email; students still resolve via matric number.
      const resetInput = resetMatric.trim();
      const { data: profile } = resetInput.includes('@') ? { data: null } : await supabase
        .from('profiles').select('email').eq('mat_number', resetInput).maybeSingle();
      const email = resetInput.includes('@') ? resetInput.toLowerCase() : profile?.email;
      if (!email || email.endsWith('@student.uniport.edu.ng')) {
        toast.error('No email on file. Log in and visit your Profile page to add one first.');
        setResetLoading(false);
        return;
      }
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw new Error(error.message);
      toast.success('Password reset link sent! Check your inbox.');
      setShowReset(false);
      setResetMatric('');
    } catch (err) {
      toast.error((err as Error).message || 'Failed to send reset email');
    } finally {
      setResetLoading(false);
    }
  };

  // Don't flash the form while checking auth
  if (authLoading) {
    return (
      <Layout>
        <div className="flex-1 flex items-center justify-center">
          <div className="flex gap-1">
            <span className="dot-pulse" />
            <span className="dot-pulse" />
            <span className="dot-pulse" />
          </div>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="card-cyber p-8 w-full max-w-sm">

          {showReset ? (
            /* ── Forgot Password ───────────────────────── */
            <>
              <div className="text-center mb-6">
                <h2 className="text-xl font-bold text-foreground">Reset Password</h2>
                <p className="text-sm text-muted-foreground mt-1">
                  Enter your mat number — we'll send a reset link to your registered email.
                </p>
              </div>
              <form onSubmit={handlePasswordReset} className="space-y-4">
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1.5">
                    Matriculation Number or Lecturer Email
                  </label>
                  <input
                    type="text"
                    placeholder="Matriculation number or lecturer email"
                    value={resetMatric}
                    onChange={e => setResetMatric(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors font-mono text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={resetLoading}
                  className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors disabled:opacity-50 min-h-[48px]"
                >
                  {resetLoading ? 'Sending…' : 'Send Reset Link'}
                </button>
              </form>
              <button
                onClick={() => setShowReset(false)}
                className="w-full text-center text-sm text-muted-foreground hover:text-foreground mt-4 transition-colors"
              >
                ← Back to Sign In
              </button>
            </>
          ) : (
            /* ── Sign In ───────────────────────────────── */
            <>
              <div className="text-center mb-6">
                <div className="h-10 w-10 rounded-full border-2 border-primary flex items-center justify-center mx-auto mb-3 glow-green">
                  <div className="h-3 w-3 rounded-full bg-primary" />
                </div>
                <h2 className="text-xl font-bold text-foreground">Welcome Back</h2>
                <p className="text-sm text-muted-foreground mt-1">
                  Sign in with your matriculation number or lecturer email
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1.5">
                    Matriculation Number
                  </label>
                  <input
                    type="text"
                    placeholder="Matriculation number or lecturer email"
                    value={matric}
                    onChange={e => setMatric(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors font-mono text-sm"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-sm font-medium text-foreground">Password</label>
                    <button
                      type="button"
                      onClick={() => setShowReset(true)}
                      className="text-xs text-primary hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <input
                    type="password"
                    placeholder="••••••••"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading || awaitingUser}
                  className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors disabled:opacity-50 min-h-[48px] border-glow"
                >
                  {awaitingUser ? 'Loading profile…' : loading ? 'Signing in...' : 'Sign In'}
                </button>
              </form>

              {needsVerify && <ResendVerification />}

              <p className="text-center text-sm text-muted-foreground mt-5">
                Don't have an account?{' '}
                <Link to="/signup" className="text-primary hover:underline font-medium">
                  Sign up
                </Link>
              </p>
            </>
          )}
        </div>
      </div>
    </Layout>
  );
};

export default Login;
