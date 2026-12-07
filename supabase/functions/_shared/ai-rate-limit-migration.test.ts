Deno.test(
  "AI rate limit migration tracks the per-user minute counter and secure RPC",
  () => {
    const migration = Deno.readTextFileSync(
      new URL(
        "../../migrations/20261205010000_ai_rate_limits.sql",
        import.meta.url,
      ),
    );
    const required = [
      /CREATE TABLE IF NOT EXISTS public\.ai_rate_limits/,
      /REFERENCES auth\.users\(id\) ON DELETE CASCADE/,
      /PRIMARY KEY \(user_id, minute_bucket\)/,
      /CHECK \(call_count >= 0\)/,
      /ENABLE ROW LEVEL SECURITY/,
      /USING \(auth\.uid\(\) = user_id\)/,
      /public\.is_admin\(auth\.uid\(\)\)/,
      /SECURITY DEFINER/,
      /SET search_path = pg_catalog, public, pg_temp/,
      /REVOKE ALL ON FUNCTION public\.increment_ai_call_count/,
      /GRANT EXECUTE ON FUNCTION public\.increment_ai_call_count[\s\S]*TO service_role/,
    ];
    for (const pattern of required) {
      if (!pattern.test(migration)) {
        throw new Error(
          "Migration missing required security statement: " + pattern,
        );
      }
    }
    if (
      !migration.includes(
        "REVOKE ALL ON TABLE public.ai_rate_limits FROM anon",
      )
    ) {
      throw new Error("Anonymous access must be revoked");
    }
  },
);
