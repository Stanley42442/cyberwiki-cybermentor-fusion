// deno-lint-ignore-file no-import-prefix
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  createLecturerInviteToken,
  hashLecturerInviteToken,
  LECTURER_INVITE_TTL_MS,
  normalizeLecturerInviteEmail,
} from "../_shared/lecturer-invites.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  try {
    const token =
      req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!token) return json({ error: "Unauthorised" }, 401);

    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: { user }, error: authError } = await sb.auth.getUser(token);
    if (authError || !user) return json({ error: "Unauthorised" }, 401);

    const { data: profile, error: profileError } = await sb
      .from("profiles")
      .select("tier,display_name")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (profile?.tier !== "admin") {
      return json({ error: "Admin access required" }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const email = normalizeLecturerInviteEmail(body?.email);
    const rawToken = createLecturerInviteToken();
    const tokenHash = await hashLecturerInviteToken(rawToken);
    const expiresAt = new Date(Date.now() + LECTURER_INVITE_TTL_MS)
      .toISOString();

    const { data: invite, error: insertError } = await sb.from(
      "lecturer_invites",
    ).insert({
      token_hash: tokenHash,
      email,
      expires_at: expiresAt,
      created_by: user.id,
    }).select("id").single();
    if (insertError || !invite) {
      throw insertError ?? new Error("Could not create lecturer invite");
    }

    const { error: auditError } = await sb.from("admin_audit_log").insert({
      admin_id: user.id,
      admin_name: profile.display_name ?? "Admin",
      action: "create_lecturer_invite",
      target_type: "lecturer_invite",
      target_id: invite.id,
      details: { email, expires_at: expiresAt },
    });
    if (auditError) {
      console.warn("[lecturer-invite] audit log failed:", auditError.message);
    }

    return json({ token: rawToken, expiresAt, email });
  } catch (error) {
    console.error("[lecturer-invite] request failed:", error);
    const message = error instanceof Error ? error.message : "";
    if (message === "Enter a valid email address") {
      return json({ error: message }, 400);
    }
    return json({ error: "Could not create lecturer invite" }, 500);
  }
});
