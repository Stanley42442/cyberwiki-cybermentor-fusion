# Supabase migration map

Baseline source: `supabase/db-state/baseline-2026-12-20.json`, captured 2026-12-20T02:29:58Z from the live project. The live migration versions below are taken from that snapshot and Section 13 of `BUILD_SPEC.md`; no migration was run by this task.

| Repository migration file (development) | Live migration version / status | Mapping notes |
|---|---|---|
| `20260407000210_6be0f7bb-da02-477d-8c9a-9a047977bd40.sql` | `20260407000210` | Exact version in live baseline |
| `20260412220003_290fe31f-8126-42b0-917d-e1ea039f4fa7.sql` | `20260412220003` | Exact version in live baseline |
| `20260421000000_fusion_merge.sql` | `20260421000000` | Exact version in live baseline |
| `20260506000000_feedback_issues.sql` | `20260506000000` | Exact version in live baseline |
| `20260506000001_system_logs.sql` | `20260506000001` | Exact version in live baseline |
| `20260513000000_subscription.sql` | `20260513000000` | Exact version in live baseline |
| `20260515000000_contribution_dedup.sql` | `20260515000000` | Exact version in live baseline |
| `20260515010000_study_note_tracking.sql` | `20260515010000` | Exact version in live baseline |
| `20260516000000_academic_calendar.sql` | `20260516000000` | Exact version in live baseline |
| `20260516010000_contribution_types.sql` | `20260516010000` | Exact version in live baseline |
| `20260517000000_course_topics.sql` | `20260517000000` | Exact version in live baseline |
| `20260609000000_terms_acceptance.sql` | `20260609000000` | Exact version in live baseline |
| `20260616000000_about_page_content.sql` | `20260616000000` | Exact version in live baseline |
| `20260617000000_extraction_failure_reason.sql` | `20260617000000` | Exact version in live baseline |
| `20260617000001_notifications_table.sql` | `20260617000001` | Exact version in live baseline |
| `20260617000002_about_page_photo_storage.sql` | `20260617000002` | Exact version in live baseline |
| `20260627000000_study_notes_embedding_status.sql` | `20260627000000` | Exact version in live baseline |
| `20261003000000_keep_alive_log.sql` | `20261003000000` | Exact version in live baseline |
| `20261204000000_v2_lesson_cards_bubble_map.sql` | `20261204000000` | Exact version in live baseline |
| `20261205000000_v2_learning_prefs.sql` | `20261207225027` | V2 learning preferences and quota/style/theory were consolidated into one live migration |
| `20261205010000_ai_rate_limits.sql` | `20261207225018` | Live AI rate-limit migration; version differs from repo |
| `20261207000000_profile_tier_protection.sql` | **Applied outside migration history** | Profile-tier protection trigger exists in the live baseline; no matching live history entry |
| `20261208000000_v2_quota_style_theory.sql` | `20261207225027` | Combined live migration also includes quota/style/theory changes |
| `20261208010000_v2_chats_and_memory.sql` | `20261207232405` | Live V2 chats and memory migration; version differs from repo |
| `20261215000000_restrict_notes_topics_writes_to_admin.sql` | `20261215134001` | Copied unchanged from `main`; already applied live under this version |

## Notes and ownership

- The live version column is based on the 2026-12-20 baseline and the migration-history findings recorded in Section 13. Claude should confirm each semantic mapping against the live migration SQL before any future migration-history reconciliation.
- The V2 mappings are not one-to-one: the live history contains combined migrations, while the repository retains separate files.
- This document is an inventory and reconciliation aid only. It does not authorize replaying, repairing, renumbering, or applying migrations.
- Do not run `supabase db push`, `supabase migration repair`, or `supabase db reset`.
