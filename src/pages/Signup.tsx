import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Layout from "@/components/Layout";
import { useAuth } from "@/lib/auth-context";
import { toast } from "sonner";
import ResendVerification from "@/components/ResendVerification";

const Signup = () => {
  const [name,     setName]     = useState("");
  const [matric,   setMatric]   = useState("");
  const [email,    setEmail]    = useState("");
  const [password, setPassword] = useState("");
  const [year,     setYear]     = useState("");
  const [loading,  setLoading]  = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);

  // After successful signup, if email verification is required we show
  // a confirmation screen instead of navigating away.
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);

  const { signup } = useAuth();
  const navigate   = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !matric || !email || !password || !year) {
      toast.error("Please fill in all fields"); return;
    }
    if (!termsAccepted) {
      toast.error("You must accept the Terms of Service and Privacy Policy to continue"); return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast.error("Enter a valid email address"); return;
    }
    // UNIPORT matric format: optional prefix letters, 2–4-digit year, slash, 4–8 digits
    // e.g. U2021/5555555, 2021/555555, CSC/2021/123456
    if (!/^[A-Za-z]{0,4}[0-9]{2,4}\/[0-9]{4,8}$/.test(matric.trim())) {
      toast.error("Enter a valid UNIPORT matric number (e.g. U2021/5555555)"); return;
    }
    if (password.length < 8) {
      toast.error("Password must be at least 8 characters"); return;
    }
    setLoading(true);
    try {
      const result = await signup(matric, name, Number(year), password, email.toLowerCase().trim(), new Date().toISOString());
      if (result.needsVerification) {
        // Email confirmation is ON — show the "check your inbox" screen
        setPendingEmail(email.toLowerCase().trim());
      } else {
        // Email confirmation is OFF — log in immediately as before
        toast.success("Account created! Welcome to CyberWiki.");
        navigate("/about");
      }
    } catch (err) {
      toast.error((err as Error).message || "Signup failed");
    }
    setLoading(false);
  };

  // ── Email verification pending screen ──────────────────────────────────────
  if (pendingEmail) {
    return (
      <Layout>
        <div className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="card-cyber p-8 w-full max-w-sm text-center">
            {/* Icon */}
            <div className="flex items-center justify-center w-16 h-16 rounded-full border-2 border-primary mx-auto mb-5 glow-green">
              <svg className="w-7 h-7 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="M21.75 9v.906a2.25 2.25 0 0 1-1.183 1.981l-6.478 3.488M2.25 9v.906a2.25 2.25 0 0 0 1.183 1.981l6.478 3.488m8.839 2.51-4.66-2.51m0 0-1.023-.55a2.25 2.25 0 0 0-2.134 0l-1.022.55m0 0-4.661 2.51m16.5 1.615a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V8.844a2.25 2.25 0 0 1 1.183-1.981l7.5-4.039a2.25 2.25 0 0 1 2.134 0l7.5 4.04a2.25 2.25 0 0 1 1.183 1.98V19.5Z"
                />
              </svg>
            </div>

            <h2 className="text-xl font-bold text-foreground mb-2">Check your email</h2>
            <p className="text-sm text-muted-foreground leading-relaxed mb-1">
              We sent a verification link to
            </p>
            <p className="font-mono text-sm text-primary font-semibold mb-5 break-all">
              {pendingEmail}
            </p>
            <p className="text-sm text-muted-foreground leading-relaxed mb-6">
              Click the link in that email to activate your account, then come back here to sign in.
            </p>

            <Link
              to="/login"
              className="block w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors text-center"
            >
              Go to Sign In
            </Link>
            <ResendVerification email={pendingEmail} />

            <div className="mt-5 rounded-xl border border-border bg-background/60 p-4 text-left">
              <p className="text-xs font-semibold text-foreground mb-2">Can't find the email?</p>
              <ul className="text-xs text-muted-foreground leading-relaxed space-y-1.5 list-disc pl-4">
                <li>Check your <strong>Spam</strong> or <strong>Junk</strong> folder. Verification emails often land there.</li>
                <li>On Gmail, also look in the <strong>Promotions</strong>, <strong>Updates</strong> and <strong>All Mail</strong> tabs.</li>
                <li>Search your mailbox for "verify" or "confirm".</li>
                <li>Wait a few minutes. Delivery can be slow on some networks.</li>
                <li>Double-check that <span className="font-mono text-primary break-all">{pendingEmail}</span> is spelled correctly.</li>
              </ul>
              <p className="text-xs text-muted-foreground mt-2">
                If it was in spam, mark it as "Not spam" so future emails reach your inbox.
              </p>
            </div>
          </div>
        </div>
      </Layout>
    );
  }

  // ── Sign up form ───────────────────────────────────────────────────────────
  return (
    <Layout>
      <div className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="card-cyber p-8 w-full max-w-sm">
          <div className="text-center mb-6">
            <div className="h-10 w-10 rounded-full border-2 border-primary flex items-center justify-center mx-auto mb-3 glow-green">
              <div className="h-3 w-3 rounded-full bg-primary" />
            </div>
            <h2 className="text-xl font-bold text-foreground">Create Account</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Join the CyberWiki × CyberMentor community
            </p>
            <Link to="/about" className="text-xs text-[hsl(var(--cyan))] hover:underline mt-1.5 inline-block">
              Curious who's behind this? Read our story →
            </Link>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="text-sm font-medium text-foreground block mb-1.5">Full Name</label>
              <input
                type="text"
                placeholder="e.g. Chidi Okonkwo"
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
              />
            </div>

            <div>
              <label className="text-sm font-medium text-foreground block mb-1.5">
                Matriculation Number
              </label>
              <input
                type="text"
                placeholder="e.g. U2021/1234567"
                value={matric}
                onChange={e => setMatric(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors font-mono text-sm"
              />
            </div>

            <div>
              <label className="text-sm font-medium text-foreground block mb-1.5">
                Email Address
              </label>
              <input
                type="email"
                placeholder="your@email.com"
                value={email}
                onChange={e => setEmail(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                A verification link will be sent here. If it doesn't show up in your inbox, check your spam or junk folder.
              </p>
            </div>

            <div>
              <label className="text-sm font-medium text-foreground block mb-1.5">Year of Study</label>
              <select
                value={year}
                onChange={e => setYear(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:border-primary transition-colors"
              >
                <option value="">Select year…</option>
                <option value="1">Year 1</option>
                <option value="2">Year 2</option>
                <option value="3">Year 3</option>
                <option value="4">Year 4</option>
              </select>
            </div>

            <div>
              <label className="text-sm font-medium text-foreground block mb-1.5">Password</label>
              <input
                type="password"
                placeholder="Min. 6 characters"
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
              />
            </div>

            {/* Terms acceptance */}
            <label className="flex items-start gap-3 cursor-pointer group">
              <div className="relative flex-shrink-0 mt-0.5">
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={e => setTermsAccepted(e.target.checked)}
                  className="sr-only"
                />
                <div className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
                  termsAccepted
                    ? 'bg-primary border-primary'
                    : 'bg-transparent border-border group-hover:border-primary/60'
                }`}>
                  {termsAccepted && (
                    <svg className="w-3 h-3 text-primary-foreground" viewBox="0 0 12 12" fill="none">
                      <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  )}
                </div>
              </div>
              <span className="text-xs text-muted-foreground leading-relaxed">
                I have read and agree to CyberWiki’s{" "}
                <Link
                  to="/terms"
                  target="_blank"
                  className="text-primary hover:underline font-medium"
                  onClick={e => e.stopPropagation()}
                >
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link
                  to="/privacy"
                  target="_blank"
                  className="text-primary hover:underline font-medium"
                  onClick={e => e.stopPropagation()}
                >
                  Privacy Policy
                </Link>
                . I confirm this matric number is mine.
              </span>
            </label>

            <button
              type="submit"
              disabled={loading || !termsAccepted}
              className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed min-h-[48px] border-glow"
            >
              {loading ? "Creating account…" : "Create Account"}
            </button>
          </form>

          <p className="text-center text-sm text-muted-foreground mt-5">
            Already have an account?{" "}
            <Link to="/login" className="text-primary hover:underline font-medium">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </Layout>
  );
};

export default Signup;
