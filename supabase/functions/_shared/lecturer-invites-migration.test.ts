function assertStringIncludes(actual: string, expected: string): void {
  if (!actual.includes(expected)) {
    throw new Error("Expected SQL to include: " + expected);
  }
}

Deno.test(
  "lecturer invite migration is private, expiring and atomically single-use",
  async () => {
    const sql = await Deno.readTextFile(
      "supabase/migrations/20270102160000_lecturer_invites.sql",
    );
    const expected = [
      "token_hash text NOT NULL UNIQUE",
      "expires_at > now()",
      "used_at IS NULL",
      "used_by = p_user_id",
      "email IS NULL OR email = v_email",
      "SET tier = 'lecturer', status = 'verified'",
      "REVOKE ALL ON TABLE public.lecturer_invites FROM PUBLIC, anon, authenticated",
      "GRANT ALL ON TABLE public.lecturer_invites TO service_role",
      "GRANT EXECUTE ON FUNCTION public.finalize_lecturer_invite(text, uuid, text)",
      "request.jwt.claims",
      "service_role",
      "BEFORE INSERT OR UPDATE",
      "NEW.tier := 'verified_student'",
      "NEW.status := 'pending'",
      "NEW.tier := OLD.tier",
      "IF NOT public.is_admin(auth.uid()) THEN",
    ];
    for (const item of expected) {
      assertStringIncludes(sql, item);
    }
  },
);

Deno.test(
  "lecturer redeem rate limits are atomic and service-role-only",
  async () => {
    const sql = await Deno.readTextFile(
      "supabase/migrations/20270102160000_lecturer_invites.sql",
    );
    const expected = [
      "CREATE TABLE public.lecturer_redeem_rate_limits",
      "ON CONFLICT (attempt_key) DO UPDATE",
      "RETURN v_count <= p_limit",
      "REVOKE ALL ON FUNCTION public.consume_lecturer_redeem_attempt",
      "TO service_role",
    ];
    for (const item of expected) {
      assertStringIncludes(sql, item);
    }
  },
);
