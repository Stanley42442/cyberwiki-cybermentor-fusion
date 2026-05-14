import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import Layout from "@/components/Layout";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

const ResetPassword = () => {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);   // true once Supabase confirms recovery session
  const [expired, setExpired] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    // Supabase fires PASSWORD_RECOVERY when it parses the #access_token=...&type=recovery
    // hash fragment from the reset email link.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setReady(true);
      }
    });

    // Also check immediately in case the event already fired before the listener attached
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) setReady(true);
    });

    // If nothing happens after 8 seconds, the link is expired or invalid
    const timeout = setTimeout(() => {
      setExpired(true);
    }, 8000);

    return () => {
      subscription.unsubscribe();
      clearTimeout(timeout);
    };
  }, []);

  // Once ready is set, cancel the expired timer
  useEffect(() => {
    if (ready) setExpired(false);
  }, [ready]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || !confirm) {
      toast.error("Please fill in both fields");
      return;
    }
    if (password.length < 8) {
      toast.error("Password must be at least 8 characters");
      return;
    }
    if (password !== confirm) {
      toast.error("Passwords do not match");
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw new Error(error.message);
      toast.success("Password updated! Please sign in.");
      // Sign out so they go through the normal login flow cleanly
      await supabase.auth.signOut();
      navigate("/login");
    } catch (err) {
      toast.error((err as Error).message || "Failed to update password");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Layout>
      <div className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="card-cyber p-8 w-full max-w-sm">

          {/* Loading state — waiting for Supabase to parse the hash */}
          {!ready && !expired && (
            <div className="text-center space-y-4">
              <div className="flex gap-1 justify-center">
                <span className="dot-pulse" />
                <span className="dot-pulse" />
                <span className="dot-pulse" />
              </div>
              <p className="text-sm text-muted-foreground">Verifying reset link…</p>
            </div>
          )}

          {/* Expired / invalid link */}
          {expired && !ready && (
            <div className="text-center space-y-4">
              <div className="h-10 w-10 rounded-full border-2 border-destructive flex items-center justify-center mx-auto">
                <span className="text-destructive font-bold text-lg">✕</span>
              </div>
              <h2 className="text-xl font-bold text-foreground">Link Expired</h2>
              <p className="text-sm text-muted-foreground">
                This reset link is no longer valid. Reset links expire after 1 hour and can only be used once.
              </p>
              <button
                onClick={() => navigate("/login")}
                className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors min-h-[48px]"
              >
                Request a New Link
              </button>
            </div>
          )}

          {/* Reset form — only shown once Supabase confirms the recovery session */}
          {ready && (
            <>
              <div className="text-center mb-6">
                <div className="h-10 w-10 rounded-full border-2 border-primary flex items-center justify-center mx-auto mb-3 glow-green">
                  <div className="h-3 w-3 rounded-full bg-primary" />
                </div>
                <h2 className="text-xl font-bold text-foreground">Set New Password</h2>
                <p className="text-sm text-muted-foreground mt-1">
                  Choose a strong password for your account.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1.5">
                    New Password
                  </label>
                  <input
                    type="password"
                    placeholder="At least 8 characters"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1.5">
                    Confirm Password
                  </label>
                  <input
                    type="password"
                    placeholder="Repeat your password"
                    value={confirm}
                    onChange={e => setConfirm(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors disabled:opacity-50 min-h-[48px] border-glow"
                >
                  {loading ? "Updating…" : "Update Password"}
                </button>
              </form>
            </>
          )}

        </div>
      </div>
    </Layout>
  );
};

export default ResetPassword;
