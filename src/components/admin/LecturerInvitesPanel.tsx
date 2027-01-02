import { useState } from "react";
import { Copy, Link2, MailPlus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
export default function LecturerInvitesPanel() {
  const [email, setEmail] = useState("");
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const createInvite = async (event: React.FormEvent) => {
    event.preventDefault(); setCreating(true); setInviteUrl(null); setExpiresAt(null);
    try {
      const normalized = email.trim().toLowerCase();
      const { data, error } = await supabase.functions.invoke("lecturer-invite", { body: { email: normalized || null } });
      if (error) throw new Error(data?.error ?? error.message);
      if (!data?.token || !data?.expiresAt) throw new Error(data?.error ?? "Invite was not created.");
      const url = new URL("/lecturer/join", window.location.origin);
      url.searchParams.set("token", data.token);
      if (data.email) url.searchParams.set("email", data.email);
      setInviteUrl(url.toString()); setExpiresAt(data.expiresAt); setEmail("");
      toast.success("Invite created. Copy the link now; it will not be shown again.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not create lecturer invite."); }
    finally { setCreating(false); }
  };
  const copyInvite = async () => {
    if (!inviteUrl) return;
    try { await navigator.clipboard.writeText(inviteUrl); toast.success("Invite link copied."); }
    catch { toast.error("Could not copy automatically. Select and copy the link manually."); }
  };
  return <section className="card-cyber p-5 sm:p-6 max-w-3xl">
    <div className="flex items-center gap-3 mb-2"><div className="rounded-xl bg-primary/10 text-primary p-2"><MailPlus className="w-5 h-5" /></div>
      <div><h2 className="font-semibold text-foreground">Create lecturer invite</h2><p className="text-xs text-muted-foreground">Private, single-use access. Every invite expires after 7 days.</p></div>
    </div>
    <form onSubmit={createInvite} className="mt-5 space-y-3">
      <label className="block text-sm font-medium text-foreground">Restrict to an email address <span className="text-muted-foreground font-normal">(optional)</span>
        <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="lecturer@university.edu" className="mt-1.5 w-full rounded-xl border border-border bg-background px-3 py-3 text-sm" />
      </label>
      <button type="submit" disabled={creating} className="inline-flex items-center gap-2 rounded-xl bg-primary text-primary-foreground px-4 py-2.5 text-sm font-semibold disabled:opacity-50"><MailPlus className="w-4 h-4" />{creating ? "Creating…" : "Generate invite link"}</button>
    </form>
    {inviteUrl && <div className="mt-5 rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-3">
      <p className="text-sm font-semibold text-foreground">Copy this link now</p>
      <p className="text-xs text-muted-foreground">The token is stored only as a SHA-256 hash and this link is shown only once in this admin session.</p>
      <div className="flex gap-2"><input readOnly value={inviteUrl} aria-label="Lecturer invite link" className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-xs" />
        <button type="button" onClick={copyInvite} className="inline-flex items-center gap-1 rounded-lg bg-primary text-primary-foreground px-3 text-xs font-semibold"><Copy className="w-3.5 h-3.5" />Copy</button>
      </div>
      {expiresAt && <p className="text-xs text-muted-foreground">Expires {new Date(expiresAt).toLocaleString()}.</p>}
      <p className="text-xs text-muted-foreground flex items-center gap-1"><Link2 className="w-3.5 h-3.5" />Do not post this link publicly.</p>
    </div>}
  </section>;
}
