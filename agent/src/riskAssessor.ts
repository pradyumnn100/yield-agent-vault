import { GoogleGenAI } from "@google/genai";

export interface RiskAssessment {
  recommendation: "GOOD_TRADE" | "BAD_TRADE";
  confidence: number;
  riskScore: number;
  reasoning: string;
}

export function parseRiskAssessment(raw: string): RiskAssessment {
  try {
    const cleaned = raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi, "").trim();
    const parsed: unknown = JSON.parse(cleaned);
    if (typeof parsed !== "object" || parsed === null) throw new Error("response is not an object");

    const value = parsed as Record<string, unknown>;
    if (
      (value.recommendation !== "GOOD_TRADE" && value.recommendation !== "BAD_TRADE") ||
      typeof value.confidence !== "number" ||
      !Number.isFinite(value.confidence) ||
      value.confidence < 0 ||
      value.confidence > 1 ||
      typeof value.riskScore !== "number" ||
      !Number.isFinite(value.riskScore) ||
      value.riskScore < 0 ||
      value.riskScore > 100 ||
      typeof value.reasoning !== "string" ||
      value.reasoning.trim().length === 0 ||
      value.reasoning.length > 500
    ) {
      throw new Error("response fields have invalid types or values");
    }

    return {
      recommendation: value.recommendation,
      confidence: value.confidence,
      riskScore: value.riskScore,
      reasoning: value.reasoning.trim(),
    };
  } catch {
    return {
      recommendation: "BAD_TRADE",
      confidence: 0,
      riskScore: 100,
      reasoning: "Trade assessment response was invalid",
    };
  }
}

interface APYSnapshot {
  timestamp: string;
  aaveAPY: string;
  compoundAPY: string;
  aaveIncentiveAPY?: string;
  compoundIncentiveAPY?: string;
}

export async function assessRebalanceRisk(
  candidateName: string,
  candidateAPY: string,
  currentName: string,
  currentAPY: string,
  history: APYSnapshot[]
): Promise<RiskAssessment> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set in .env");
  const ai = new GoogleGenAI({ apiKey });

  const historyText = history
    .map((h) => `${h.timestamp}: Aave base=${h.aaveAPY}bps + incentives=${h.aaveIncentiveAPY ?? "0"}bps, Compound base=${h.compoundAPY}bps + incentives=${h.compoundIncentiveAPY ?? "0"}bps`)
    .join("\n");

  const prompt = `You are the trade-quality and risk analyst for a DeFi yield-rebalancing agent. Decide whether moving from the current strategy to the candidate is a GOOD_TRADE or BAD_TRADE. Do not assume higher displayed APY means higher realized profit, and do not promise returns.

Current position: ${currentName} at ${currentAPY} bps
Candidate: ${candidateName} at ${candidateAPY} bps

Recent APY history (most recent last):
${historyText || "No history yet (first cycle)"}

Incentive figures are operator-supplied estimates, not verified on-chain rewards. Treat them as uncertain and discount them if their source or duration is unclear.

Evaluate the APY advantage in basis points, how long it has persisted, the direction and volatility of both strategies in the supplied history, whether the advantage is a one-sample spike, and whether the expected benefit appears meaningful after operational/gas costs. Treat missing history as uncertainty, not proof of safety. A sudden jump or unstable advantage should raise risk. When evidence is weak, recommend BAD_TRADE. Keep the explanation specific to the supplied data; do not invent protocol facts.

Respond with ONLY valid JSON, no other text, in exactly this shape:
{"recommendation":"GOOD_TRADE"|"BAD_TRADE","confidence":number between 0 and 1,"riskScore":integer from 0 (low risk) to 100 (high risk),"reasoning":"one to two concise sentences"}`;

  const interaction = await ai.interactions.create({
    model: "gemini-3.6-flash",
    input: prompt,
  });

  return parseRiskAssessment(interaction.output_text ?? "");
}
