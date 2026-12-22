# ETH Vault Frontend

This Next.js app deposits native Sepolia ETH into the WETH-backed strategy vault. Configure these values in `.env.local`:

- `NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID`
- `NEXT_PUBLIC_SEPOLIA_RPC_URL`
- `NEXT_PUBLIC_VAULT_ADDRESS`
- `SUPABASE_URL` (server-side)
- `SUPABASE_SERVICE_ROLE_KEY` (server-side secret; never prefix with `NEXT_PUBLIC_`)

Apply `../supabase/migrations/202612020001_agent_activity.sql` to the Supabase project before enabling the agent panel. The API route returns activity rows for the configured vault only.

Run locally with `npm run dev`. For Vercel, set Root Directory to `frontend`. The public RPC key is exposed to browsers and should be restricted to the production and preview origins.
