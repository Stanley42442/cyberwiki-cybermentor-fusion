// deno-lint-ignore-file no-import-prefix
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  hashLecturerInviteToken,
  isLecturerInviteToken,
  normalizeLecturerInviteEmail,
  sha256Hex,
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

  let createdUserId: string | null = null;
  try {
    const body = await req.json().catch(() => null);
    const token = body?.token;
    const email = normalizeLecturerInviteEmail(body?.email);
    const displayName = typeof body?.displayName === "string"
      ? body.displayName.trim()
      : "";
    const password = typeof body?.password === "string" ? body.password : "";

    if (!isLecturerInviteToken(token)) {
      return json(
        { error: "This invite is invalid, expired or already used." },
        400,
      );
    }
    if (displayName.length < 2 || displayName.length > 100) {
      return json({ error: "Enter your name (2–100 characters)." }, 400);
    }
    if (!email) return json({ error: "Enter your email address." }, 400);
    if (password.length < 12 || password.length > 128) {
      return json({ error: "Password must be 12–128 characters." }, 400);
    }

    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const now = new Date().toISOString();
    const ip = (req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip")?.trim() || "unknown").slice(0, 256);
    const ipKey = await sha256Hex("lecturer-redeem:ip:" + ip);
    const ipLimit = await sb.rpc("consume_lecturer_redeem_attempt", {
      p_attempt_key: ipKey,
      p_now: now,
      p_limit: 8,
      p_window_seconds: 900,
    });
    if (ipLimit.error) throw ipLimit.error;
    if (ipLimit.data !== true) {
      return json({
        error: "Too many attempts. Please try again in 15 minutes.",
      }, 429);
    }

    const tokenHash = await hashLecturerInviteToken(token);
    const tokenKey = await sha256Hex("lecturer-redeem:token:" + tokenHash);
    const tokenLimit = await sb.rpc("consume_lecturer_redeem_attempt", {
      p_attempt_key: tokenKey,
      p_now: now,
      p_limit: 6,
      p_window_seconds: 900,
    });
    if (tokenLimit.error) throw tokenLimit.error;
    if (tokenLimit.data !== true) {
      return json({
        error: "Too many attempts for this invite. Please try again later.",
      }, 429);
    }

    const { data: invite, error: inviteError } = await sb.from(
      "lecturer_invites",
    ).select("id,email,expires_at,used_at")
      .eq("token_hash", tokenHash)
      .maybeSingle();
    if (inviteError) throw inviteError;
    if (
      !invite || invite.used_at ||
      new Date(invite.expires_at).getTime() <= Date.now() ||
      (invite.email && invite.email.toLowerCase() !== email)
    ) {
      return json(
        { error: "This invite is invalid, expired or already used." },
        400,
      );
    }

    const matNumber = "LECTURER-" +
      crypto.randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase();
    const { data: created, error: createError } = await sb.auth.admin
      .createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          mat_number: matNumber,
          display_name: displayName,
          year_level: "1",
        },
      });
    if (createError || !created.user) {
      return json({
        error:
          "Could not create the account. The email may already be registered.",
      }, 409);
    }
    createdUserId = created.user.id;

    // Consume and promote in one transaction. A concurrent loser remains a
    // student and is deleted before this endpoint returns.
    const { data: finalized, error: finalizeError } = await sb.rpc(
      "finalize_lecturer_invite",
      {
        p_token_hash: tokenHash,
        p_user_id: created.user.id,
        p_email: email,
      },
    );
    if (finalizeError) throw finalizeError;
    if (finalized !== true) {
      const { error: cleanupError } = await sb.auth.admin.deleteUser(
        created.user.id,
      );
      if (cleanupError) {
        console.error(
          "[lecturer-redeem] losing account cleanup failed:",
          cleanupError,
        );
      }
      createdUserId = null;
      return json(
        { error: "This invite is invalid, expired or already used." },
        409,
      );
    }

    createdUserId = null;
    return json({ ok: true, email });
  } catch (error) {
    if (createdUserId) {
      const sb = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      );
      const { error: cleanupError } = await sb.auth.admin.deleteUser(
        createdUserId,
      );
      if (cleanupError) {
        console.error(
          "[lecturer-redeem] incomplete account cleanup failed:",
          cleanupError,
        );
      }
    }
    console.error("[lecturer-redeem] request failed:", error);
    const message = error instanceof Error ? error.message : "";
    if (message === "Enter a valid email address") {
      return json({ error: message }, 400);
    }
    return json({
      error:
        "Could not redeem this invite. Please try again or contact an administrator.",
    }, 500);
  }
});
