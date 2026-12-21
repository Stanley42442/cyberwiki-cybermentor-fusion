# CyberWiki / CyberMentor Fusion

A community learning platform for cybersecurity students: browse course material and study notes, ask an AI tutor, contribute and review notes, and track progress. It is an independent student-built project made for cybersecurity students at the University of Port Harcourt. It is not affiliated with or endorsed by the university or any of its departments.

## Features

- **Learn:** browse courses by year level, study notes, past questions and search.
- **AI tutor:** course-aware tutor sessions backed by retrieval over contributed material, with several AI providers behind a single edge function.
- **Contribute:** students submit notes, which are validated automatically (concept extraction and quality checks) and reviewed by admins. Submissions have a status and a leaderboard.
- **Community:** notifications, an issues page, a leaderboard and profiles.
- **Subscriptions:** optional paid tier through Paystack, verified server-side by webhook signature.
- **Admin tools:** an admin dashboard for reviewing contributions and managing users, performed through an authenticated edge function.
- **Exports:** study material export to PDF.

## Tech stack

- Vite, React 18, TypeScript
- Tailwind CSS and shadcn/ui, React Router, TanStack Query
- Supabase: Postgres with Row Level Security, Auth and Edge Functions (Deno)
- Vitest for unit tests and Playwright configuration for end-to-end tests
- Deployed to Vercel (`vercel.json` sets security headers)

## Getting started

Requirements: Node.js 20 or newer and npm. The repository contains several lockfiles; use one consistently (npm is assumed below).

```bash
git clone https://github.com/Stanley42442/cyberwiki-cybermentor-fusion.git
cd cyberwiki-cybermentor-fusion
cp .env.example .env     # then fill in your own values
npm install
npm run dev
```

Scripts: `npm run dev`, `npm run build`, `npm run preview`, `npm run lint`, `npm test` (Vitest) and `npm run test:watch`.

### Backend setup

You need your own Supabase project.

1. Create a Supabase project and put its URL and publishable (anon) key in `.env`.
2. Apply the SQL in `supabase/migrations/` in order (`supabase db push` with the Supabase CLI, after `supabase link --project-ref <your-project-ref>`).
3. Set the edge function secrets listed below (`supabase secrets set NAME=value`).
4. Deploy the functions in `supabase/functions/` (`supabase functions deploy`).
5. Sign up in the app, then promote your own account to admin once, in the Supabase SQL editor:

   ```sql
   update public.profiles set tier = 'admin', status = 'verified' where email = 'you@example.com';
   ```

Review the Row Level Security policies in the migrations for your own deployment before accepting real users. See [docs/security/edge-functions.md](docs/security/edge-functions.md) for how the edge functions authenticate callers.

## Configuration

Names only. Never commit real values.

Frontend (`.env`, exposed to the browser, so only public keys belong here):

| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable (anon) key |
| `VITE_PAYSTACK_PUBLIC_KEY` | Paystack public key (optional, for subscriptions) |
| `VITE_PAYSTACK_PLAN_MONTHLY` / `VITE_PAYSTACK_PLAN_ANNUAL` | Paystack plan codes (optional) |
| `VITE_PUBLIC_POSTHOG_KEY` | PostHog project key (optional analytics) |

Edge function secrets (server side only):

| Secret | Purpose |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase access from functions |
| `GEMINI_API_KEYS` (or `GEMINI_API_KEY`) | Gemini keys, comma-separated for rotation |
| `GROQ_API_KEY` | Groq |
| `NVIDIA_API_KEYS` | NVIDIA, comma-separated |
| `OPENROUTER_API_KEYS` | OpenRouter, comma-separated |
| `PAYSTACK_SECRET_KEY` | Verifies Paystack webhooks |
| `BOT_EMAIL`, `BOT_PASSWORD` | Account used by the keep-alive function |

You only need the AI providers you intend to use.

## Project structure

```text
├── src/                    # React app (pages, components, lib)
├── supabase/
│   ├── functions/          # Edge functions (AI proxy, validation, admin, payments, ...)
│   └── migrations/         # Database schema and RLS policies
├── docs/security/          # Edge function authentication notes
├── .github/workflows/      # Edge function security tests, scheduled keep-alive
├── public/
└── vercel.json             # Security headers for Vercel
```

## Testing and CI

`npm test` runs the Vitest suite. GitHub Actions runs the edge function authorization tests on pull requests, and a scheduled keep-alive workflow pings the project so a free-tier Supabase database does not pause.

## Limitations

- AI tutor answers can be wrong or out of date. Verify anything important against your course material.
- Some features depend on third-party services (Supabase, AI providers, Paystack) that you must configure yourself.
- The AI tutor is under active development; the main branch may lag behind work in progress on other branches.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Do not open public issues for security problems.

## Licence

Released under the [MIT License with Anthropic/Claude Exclusion](LICENSE). See [NOTICE.md](NOTICE.md) for attribution and disclaimers.
