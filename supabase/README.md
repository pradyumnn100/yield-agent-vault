# Supabase setup

1. Create a Supabase project and run `migrations/202612020001_agent_activity.sql` in its SQL editor (or apply it with the Supabase CLI).
2. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `agent/.env` and the Vercel project environment for `frontend/`. Both are server-side variables; never prefix them with `NEXT_PUBLIC_`.
3. The agent inserts rebalance decisions into `public.agent_activity`. The Next.js `/api/agent-activity` route reads the newest 30 rows and returns only fields needed by the dashboard.
4. Rotate the service-role key if it is ever exposed. Keep it out of browser bundles, build logs, screenshots, and git history.

RLS is enabled with no `anon` or `authenticated` policies. The app server and agent use the service role. If direct browser reads are added later, add a narrow read policy and use only the anon key; do not weaken the service-role boundary.
