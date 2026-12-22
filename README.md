# ETH Yield Agent Vault

Sepolia demonstration of a native ETH vault with WETH-backed Aave and Compound adapters, an off-chain rebalance agent, and Supabase activity storage. The included deployment script uses **MockWETH and mock markets**; this is an integration demo, does not earn real protocol yield, and must not hold real funds.

## Asset flow

1. A user sends native ETH to `EtherVault.depositETH`.
2. The vault wraps the ETH as WETH and deposits that WETH into its active strategy adapter.
3. Aave and Compound adapters supply WETH to their configured markets.
4. On exit, the vault withdraws WETH, unwraps it, and sends native ETH to the user.

The ERC-4626 share accounting asset is WETH (18 decimals), so all `totalAssets` and share values are ETH-denominated. Direct WETH ERC-4626 calls remain inherited for compatibility, while the frontend uses native ETH entry and exit functions.

## Repo components

- `contracts/src/EtherVault.sol`: native ETH entry and exit over the hardened ERC-4626 WETH vault.
- `contracts/src/Vault.sol`: access control, pause, timelocked strategy approval, deposit cap, rebalance limit/cooldown/loss bound, withdrawal fee, and high-water-mark performance fee.
- `contracts/src/AaveAdapter.sol` and `CompoundAdapter.sol`: WETH-compatible strategy adapters with live base rate reads and an explicit test-only mock-rate flag.
- `frontend/`: native ETH dashboard, wallet network switch, max/quick amounts, transaction refresh, chain activity, and Supabase-backed agent activity.
- `agent/`: rate polling and rebalance agent. It writes its decision log locally and inserts each decision into Supabase.
- `supabase/migrations/`: database schema. The server route and agent access it with a private service-role key; it is not sent to the browser.

## Environment setup

Copy `contracts/.env.example`, `agent/.env.example`, and `frontend/.env.example` to their corresponding ignored `.env` files. Do not reuse private keys exposed in screenshots or git history.

The frontend needs `NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID`, `NEXT_PUBLIC_SEPOLIA_RPC_URL`, and `NEXT_PUBLIC_VAULT_ADDRESS`. The RPC URL is included in browser code, so restrict it to your app domains. The Next API route needs server-only `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

The agent needs its RPC URL, private signer key, vault and adapter addresses, Gemini key, plus server-only `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Never use `NEXT_PUBLIC_` for a secret. Set the wallet project’s allowed origins to your Vercel domains.

## Supabase

Create a Supabase project and apply [`supabase/migrations/202612020001_agent_activity.sql`](supabase/migrations/202612020001_agent_activity.sql). Add the project URL and service-role key to `agent/.env` and to Vercel’s **server-side** environment for the frontend. The API route filters reads to `NEXT_PUBLIC_VAULT_ADDRESS`; RLS is enabled and there are no public table policies.

See [`supabase/README.md`](supabase/README.md) for setup and key handling.

## Sepolia mock deployment

`DeployEtherVault.s.sol` defaults to deploying MockWETH and mock pools. Use newly generated Sepolia wallets and run from `contracts/`:

```sh
source .env
forge script script/DeployEtherVault.s.sol:DeployEtherVault --rpc-url "$SEPOLIA_RPC_URL" --broadcast
```

Save the printed MockWETH, vault, and adapter addresses in ignored environment files. The initial Aave adapter is approved during bootstrap. Wait at least one hour, then approve the proposed Compound adapter:

```sh
forge script script/ApproveStrategies.s.sol:ApproveStrategies --rpc-url "$SEPOLIA_RPC_URL" --broadcast
```

The mock deploy defaults to a 50 bps withdrawal fee, 1,000 bps performance fee, 100,000 ETH deposit cap, one-hour rebalance cooldown, and 100 bps maximum rebalance loss. `USE_MOCK_APY=true` enables configured mock rates; never present them as market rates. Users can fund the demo by depositing Sepolia ETH directly.

For a real market configuration, set `USE_MOCK_MARKETS=false` and provide `WETH_ADDRESS`, `AAVE_POOL_ADDRESS`, `AWETH_ADDRESS`, and `COMPOUND_COMET_ADDRESS`. Deployment checks that the Comet base token matches WETH and the Aave reserve reports the supplied aToken. Verify protocol support and liquidity for the same WETH on the chosen chain before broadcasting. Set Vercel's `NEXT_PUBLIC_IS_MOCK_DEPLOYMENT=false` only for a deployment configured with real markets.

Set the new vault address in `frontend/.env.local`, `agent/.env`, and Vercel. Set the WETH-backed adapter addresses in `agent/.env`. The database migration must be applied before the agent starts. For Vercel use Root Directory `frontend`; set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` as server-only variables. Do not put the agent or deployer private key in the frontend project.

The broadcast files in `contracts/broadcast/` are historical deployment records and still include the previous DAI deployment. Do not reuse those addresses for this ETH deployment.

## Verification and remaining market work

Run `forge test` in `contracts/`, `npm test && npm run build` in `agent/`, and `npm run lint && npm run build` in `frontend/`.

The demo pools are mocks and cannot accrue real yield. A real deployment must use a WETH address supported by both selected markets on the target chain; confirm Comet’s base token matches the vault’s WETH, verify Aave’s WETH reserve/aToken, and run the opt-in fork tests against those exact addresses. Incentive APY inputs are operator estimates, not verified rewards. Complete the threat model, fork tests, and independent audit before any real funds are used.
