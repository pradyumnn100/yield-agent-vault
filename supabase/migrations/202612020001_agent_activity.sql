create table if not exists public.agent_activity (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  event_timestamp timestamptz not null,
  chain_id bigint not null default 11155111,
  vault_address text not null,
  active_strategy text not null,
  aave_rate_bps numeric(78, 0),
  compound_rate_bps numeric(78, 0),
  aave_incentive_bps numeric(78, 0) not null default 0,
  compound_incentive_bps numeric(78, 0) not null default 0,
  decision text not null check (decision in ('REBALANCE', 'HOLD', 'VETOED_BY_LLM')),
  tx_hash text,
  tx_status text check (tx_status is null or tx_status in ('SUCCESS', 'FAILED')),
  error text,
  llm_assessment jsonb,
  constraint agent_activity_vault_address_format
    check (vault_address ~ '^0x[0-9a-fA-F]{40}$'),
  constraint agent_activity_tx_hash_format
    check (tx_hash is null or tx_hash ~ '^0x[0-9a-fA-F]{64}$')
);

create index if not exists agent_activity_created_at_desc_idx
  on public.agent_activity (created_at desc);
create index if not exists agent_activity_vault_created_at_desc_idx
  on public.agent_activity (vault_address, created_at desc);

alter table public.agent_activity enable row level security;
revoke all on public.agent_activity from anon, authenticated;
grant select, insert on public.agent_activity to service_role;
grant usage, select on sequence public.agent_activity_id_seq to service_role;
-- Reads and inserts are performed only by server-side code using the service-role key.
