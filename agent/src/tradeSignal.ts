export interface APYSnapshot {
  timestamp: string;
  aaveAPY: string;
  compoundAPY: string;
  aaveIncentiveAPY?: string;
  compoundIncentiveAPY?: string;
}

export type StrategyName = "Aave" | "Compound";

/** Require a meaningful APY advantage over multiple previous polls before asking AI to approve a rebalance. */
export function hasPersistentOutperformance(
  candidate: StrategyName,
  history: readonly APYSnapshot[],
  minDeltaBps: bigint,
  minObservations = 3,
): boolean {
  if (!Number.isSafeInteger(minObservations) || minObservations < 1 || minDeltaBps < 0n) return false;
  if (history.length < minObservations) return false;

  const candidateKey = candidate === "Aave" ? "aaveAPY" : "compoundAPY";
  const otherKey = candidate === "Aave" ? "compoundAPY" : "aaveAPY";
  const candidateRewardsKey = candidate === "Aave" ? "aaveIncentiveAPY" : "compoundIncentiveAPY";
  const otherRewardsKey = candidate === "Aave" ? "compoundIncentiveAPY" : "aaveIncentiveAPY";

  try {
    return history.slice(-minObservations).every((snapshot) => {
      if (!/^\d+$/.test(snapshot[candidateKey]) || !/^\d+$/.test(snapshot[otherKey])) return false;
      const candidateRewards = snapshot[candidateRewardsKey] ?? "0";
      const otherRewards = snapshot[otherRewardsKey] ?? "0";
      if (!/^\d+$/.test(candidateRewards) || !/^\d+$/.test(otherRewards)) return false;
      return BigInt(snapshot[candidateKey]) + BigInt(candidateRewards) >= BigInt(snapshot[otherKey]) + BigInt(otherRewards) + minDeltaBps;
    });
  } catch {
    return false;
  }
}
