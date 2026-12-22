# Threat model and audit preparation

## Scope

This review covers the ERC-4626 vault, adapter boundary, off-chain keeper, and web dashboard in this repository. The current Sepolia deployment script creates MockWETH and mock markets; this document is not an audit and does not establish production safety.

## Assets and trust boundaries

- Deposited native ETH (wrapped to WETH), vault shares, and accrued strategy balances.
- Fee collector proceeds and administrator-controlled parameters.
- Agent signer funds and its `AGENT_ROLE` authority.
- RPC, Gemini assessment, optional incentive estimates, and the local JSONL log and Supabase activity table.
- Wallet-signed frontend transactions; frontend values and displayed rates are not authoritative.

## Roles and privileged actions

- `DEFAULT_ADMIN_ROLE`: proposes/approves strategies, chooses the initial strategy before shares exist, sets fee and safety parameters, and controls role grants.
- `PAUSER_ROLE`: can stop deposits, minting, and rebalances; withdrawals and redemptions remain available so a pause does not trap user exits. Admin receives the role at deployment and may delegate it.
- `AGENT_ROLE`: can rebalance only to an approved adapter, subject to cooldown, amount, and loss checks.
- Adapter deployer: controls only the adapter's explicit mock APY switch and value. A real deployment should keep mock mode disabled and minimize this authority.

Use separate operational identities, a multisig for admin, and a tightly funded signer for the agent. Compromise of the admin can still replace configuration and grant roles. Compromise of the agent can select any timelock-approved strategy.

## Main threats and existing controls

- Reentrancy or malicious ERC-20/adapter callbacks: vault entry points use `ReentrancyGuard`; token transfers use `SafeERC20`. All deployed adapters and tokens still require code and behavior review.
- Malicious/incorrect strategy: strategy code, asset, and vault binding are checked; new strategies require a one-hour timelock; bootstrap changes stop once shares exist. Rebalance verifies that requested assets return and enforces a maximum loss threshold.
- Keeper mistake or rapid churn: agent role restriction, persistent APY advantage, LLM risk veto, on-chain cooldown, maximum rebalance amount, and slippage/loss bound. LLM output is advisory and not a security boundary.
- Excessive user exposure: deposit cap and pause controls. An unset cap (`0`) means uncapped; verify deployment parameters on-chain.
- Fee/accounting abuse: flat withdrawal fee is capped; performance fee is charged only above a per-share high-water mark and is capped. Fee code needs independent review for rounding, losses, deposits, partial exits, direct donations, and strategy losses.
- Oracle/rate manipulation: current Aave and Comet reads are protocol rate fields, but rates can move and omit reward emissions. Manual incentive estimates may be stale or false. Agent decisions must fail closed if rate calls or history validation fail.
- Secret or activity-log exposure: browser bundle contains public RPC and WalletConnect identifiers only. Agent, deployer, and Supabase service-role keys must remain server-side. The API route returns recent decision data for only the configured vault.

## Known limitations and residual risks

- Included deployment is mock-only and yields no real protocol interest. MockWETH is backed by the native ETH deposited in this demo.
- Compound adapter accounting uses Comet `balanceOf`, which reflects the Comet base asset position. Verify the selected market's base asset matches the vault asset before deployment; collateral-token positions need different accounting.
- Incentive APY is an operator estimate, not live emissions accounting. The UI/agent must label it as estimated.
- Vault loss checks cannot prevent loss from a compromised protocol, token depeg, pause/admin compromise, chain failure, or a malicious approved adapter that stays within the configured tolerance.
- The one-hour timelock is not a substitute for monitoring, multisig controls, or an audit.

## Pre-audit / pre-funds checklist

- Confirm roles, fee collector, caps, cooldown, slippage, adapter asset/vault bindings, and mock flags from deployed bytecode and on-chain reads.
- Test fee and share invariants under donations, strategy loss/gain, multiple deposits, full/partial withdrawal, and rounding boundaries.
- Run fork tests against the exact production Aave reserve and Comet market; test deposit, withdrawal, rebalance, rate units, decimals, and reward source.
- Review access control, timelock cancellation, emergency pause authority, upgrade/deployment assumptions, and incident recovery.
- Obtain an independent security review, remediate findings, monitor admin/keeper events, and rehearse key rotation and pausing.
