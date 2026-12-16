# CyberWiki: security write-up

*Draft by Gillespie B. M. Tobechukwu. It covers controls and fixes found in the code; it is not a penetration test.*

## What is protected
Student accounts and tiers, course content, and a metered AI service.

## Trust boundaries
Browser (untrusted) → Supabase API with row-level security → Edge Functions holding the service-role and model keys.

## Findings and fixes
| Finding | Risk | Fix |
|---|---|---|
| Usage-counter function was callable by anyone | Exhaust another student's daily AI limit | Execute revoked; service role only (applied) |
| Quota was checked, then counted later | Parallel requests exceed the limit | Locked reserve-and-refund function, on the `tutor-v2` path |
| Tier protection existed only in the hosted database | A rebuilt database allows self-promotion | Trigger captured in a migration |
| Card regeneration could delete approved lessons | Loss of reviewed content | Approved cards cannot be regenerated |

## Design choices
- AI-drafted exam answers are invisible to students until an admin approves them.
- Chat input and output checks are rule-based. They are a backstop, not a guarantee against prompt injection.

## Lessons
Database function grants default to everyone. Revoke explicitly, and keep every live object in migrations.
