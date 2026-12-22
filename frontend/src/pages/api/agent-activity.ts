import type { NextApiRequest, NextApiResponse } from "next";

type ActivityRow = {
  event_timestamp: string;
  active_strategy: string;
  aave_rate_bps: string | number | null;
  compound_rate_bps: string | number | null;
  aave_incentive_bps: string | number;
  compound_incentive_bps: string | number;
  decision: string;
  tx_hash: string | null;
  tx_status: string | null;
  error: string | null;
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const vaultAddress = process.env.NEXT_PUBLIC_VAULT_ADDRESS;
  if (!url || !serviceKey || !vaultAddress) return res.status(503).json({ error: "Supabase or vault address is not configured" });
  try {
    const query = new URLSearchParams({
      select: "event_timestamp,active_strategy,aave_rate_bps,compound_rate_bps,aave_incentive_bps,compound_incentive_bps,decision,tx_hash,tx_status,error",
      order: "created_at.desc",
      limit: "30",
    });
    query.set("vault_address", `eq.${vaultAddress}`);
    const response = await fetch(`${url}/rest/v1/agent_activity?${query}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return res.status(502).json({ error: "Could not read agent activity" });
    const rows = await response.json() as ActivityRow[];
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json(rows.reverse().map(row => ({
      timestamp: row.event_timestamp,
      activeStrategy: row.active_strategy,
      aaveAPY: row.aave_rate_bps ?? "—",
      compoundAPY: row.compound_rate_bps ?? "—",
      aaveIncentiveAPY: row.aave_incentive_bps,
      compoundIncentiveAPY: row.compound_incentive_bps,
      decision: row.decision,
      txHash: row.tx_hash,
      txStatus: row.tx_status,
      error: row.error,
    })));
  } catch {
    return res.status(502).json({ error: "Supabase activity query failed" });
  }
}
