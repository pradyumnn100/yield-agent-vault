import type { NextApiRequest, NextApiResponse } from "next";

export default async function handler(_req: NextApiRequest, res: NextApiResponse) {
  const upstream = process.env.AGENT_ACTIVITY_URL;
  if (!upstream) return res.status(503).json({ error: "Agent activity endpoint is not configured" });
  try {
    const response = await fetch(upstream, { cache: "no-store", signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return res.status(502).json({ error: "Agent activity host unavailable" });
    const rows = await response.json();
    if (!Array.isArray(rows)) return res.status(502).json({ error: "Invalid agent activity response" });
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(200).json(rows.slice(-30));
  } catch {
    return res.status(502).json({ error: "Agent activity host unavailable" });
  }
}
