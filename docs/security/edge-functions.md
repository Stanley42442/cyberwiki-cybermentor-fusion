# Edge Function authorization review

Reviewed on 4 December 2026. This document records the changes on `security/fix-edge-function-authorization`.

## Contribution ownership

The `public.contributions` schema defines `author_id` as the authenticated user's UUID. Its RLS policies restrict ordinary users to their own records and permit administrators through the project's admin policy.

The `extract-concepts` function uses the Supabase service-role client, which bypasses RLS. The function now therefore:
- verifies the bearer JWT with Supabase Auth;
- loads the contribution by ID from the database;
- permits only the stored `author_id` or a profile with `tier = 'admin'`;
- takes the title and content from the stored contribution, not request-body content;
- bounds the extraction batch offset and size before slicing;
- allows extraction for valid pending/rejected contributions and approved contributions owned by the caller; performs privileged updates only after those checks.

The `validate-contribution` function now verifies the caller, loads any referenced contribution, checks the same author/admin condition, and uses the stored title/content for validation and persisted status changes. Requests without a contribution ID may still validate transient content, but do not persist a contribution status update.

## Diagnostic logging

- Removed the Gemini proxy diagnostic that printed bearer and service-role token lengths and suffixes.
- Changed `test-ai-providers.mjs` so it reports only whether a key exists, never an API-key prefix.

## Verification still required

Static source review confirms the authorization checks and safe logging changes are present. Before merge/deploy, test:
1. unauthenticated request -> 401;
2. authenticated owner -> permitted processing/update;
3. authenticated non-owner -> 403 and no writes;
4. authenticated admin -> permitted processing/update;
5. unknown contribution ID -> 404;
6. invalid batch offset -> 400;
7. extraction/validation failure paths do not write another user's record.

Run the Deno/Supabase Edge Function test suite and verify the deployed functions still have JWT verification enabled. CORS remains permissive in these functions; wildcard CORS is not authentication and should be tightened separately if browser-origin restrictions are required.
