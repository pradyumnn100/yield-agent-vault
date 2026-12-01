# Yield Agent Vault

Sepolia testnet demonstration of an ERC-4626 DAI vault, Aave and Compound strategy adapters, and an off-chain rebalance agent. The included deployment script deploys **mock DAI and mock markets**. It is for testing the end-to-end flow only; it does not produce real protocol yield and must not hold real funds.

## Current architecture

- `contracts/src/Vault.sol` is the DAI ERC-4626 vault. It has role-gated pausing for deposits, minting, and rebalances while allowing exits, an early-user deposit cap, rebalance amount and cooldown limits, an asset-loss check around rebalances, withdrawal fees, and a gain-only performance fee with a high-water mark.
- The initial adapter is whitelisted by `setStrategy()` only while the vault has no shares. Later adapters use the proposal and one-hour timelock flow.
- `AaveAdapter` reads Aave's reserve liquidity rate (ray, converted to annualized basis points). `CompoundAdapter` reads Comet's supply rate (per-second rate, annualized to basis points). Adapter mock APY values are disabled by default and can be enabled by the adapter deployer for tests.
- `frontend/` is the Sepolia DAI dashboard. Deposits check allowance and guide the user through approval when needed. The mock DAI faucet gives 1,000 DAI once per wallet per day.
- `agent/` polls rates, keeps a rolling history, asks Gemini for a risk assessment, and appends decisions to JSONL. Optional incentive APY estimates are operator-supplied and are not verified on-chain. Its `/activity` endpoint serves recent log entries; the Next.js API route proxies it same-origin.

## Local setup

Copy `agent/.env.example` to `agent/.env`, `frontend/.env.example` to `frontend/.env.local`, and `contracts/.env.example` to `contracts/.env`. Never commit those files. Install dependencies in `agent/` and `frontend/`; Foundry dependencies are in `contracts/lib`.

Frontend variables:

- `NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID`
- `NEXT_PUBLIC_SEPOLIA_RPC_URL` (use an Alchemy Sepolia URL with an origin/referrer restriction for the production domain)
- `NEXT_PUBLIC_VAULT_ADDRESS`
- `NEXT_PUBLIC_DAI_ADDRESS`
- `AGENT_ACTIVITY_URL` (server-only URL ending in `/activity`; do not use a `NEXT_PUBLIC_` prefix)

The wallet project must allow the Vercel production and preview origins. Never put `GEMINI_API_KEY`, `AGENT_PRIVATE_KEY`, or a deployer key in Vercel frontend environment variables.

## Sepolia mock deployment

The current `DeployPhase3.s.sol` deploys mock assets and pool contracts. Use newly generated, funded Sepolia test wallets; do not reuse keys that were exposed in screenshots or git history. Configure the contract and agent environment from the `.env.example` files, then run from `contracts/`:

```sh
source .env
forge script script/DeployPhase3.s.sol:DeployPhase3 --rpc-url "$SEPOLIA_RPC_URL" --broadcast
```

Save the printed DAI, vault, and adapter addresses in the ignored local environment files. Wait at least one hour before approving the newly proposed adapters:

```sh
forge script script/ApproveStrategies.s.sol:ApproveStrategies --rpc-url "$SEPOLIA_RPC_URL" --broadcast
```

The deployment script defaults to a 50 bps withdrawal fee, a 1,000 bps performance fee, a 100,000 DAI cap, a one-hour rebalance cooldown, and 100 bps maximum loss on rebalance. `FEE_COLLECTOR`, `WITHDRAWAL_FEE_BPS`, and `PERFORMANCE_FEE_BPS` may be configured. Assign `AGENT_ROLE` to a newly generated agent wallet. `USE_MOCK_APY=true` enables explicitly configured mock rates; do not represent these as market rates.

After deployment, set `NEXT_PUBLIC_VAULT_ADDRESS` and `NEXT_PUBLIC_DAI_ADDRESS` in `frontend/.env.local` and Vercel. Set the agent's addresses in `agent/.env`. Deploy `frontend/` from Vercel with Root Directory `frontend`. Deploy `agent/` to an always-on host and set its activity URL as the Vercel server-side `AGENT_ACTIVITY_URL`. Check the frontend on the deployed domain: connect a Sepolia wallet, use the faucet, deposit through the approval flow, confirm updated totals, withdraw/redeem, inspect the activity panel, and confirm network switching/errors.

The RPC contract artifacts and addresses in `contracts/broadcast/` describe previous deployments. They are historical records, not the addresses to publish for a redeployment. Build the always-on keeper from `agent/Dockerfile`; mount persistent storage and set `AGENT_LOG_PATH` if the host has ephemeral disks.

## Production readiness work

Before any real funds are considered:

1. Replace mock token and pools with verified real market contracts on the selected chain. Check token compatibility, Comet base asset semantics, decimals, rate units, and reward emission sources.
2. Configure incentive estimates from a monitored, auditable source; the current agent fields are manual estimates and must not be treated as verified rewards.
3. Run the opt-in fork checks with real addresses and RPC access, add protocol-specific transaction tests, and reconcile adapter accounting against the live protocols.
4. Complete the threat model in `docs/threat-model.md`, obtain an independent audit, and fix findings.
5. Use a multisig for admin roles and a managed or hardware-backed agent signer. Add monitoring, key rotation, and spending alerts.

Do not deploy the mock script to mainnet or use it for real funds.
