export interface APYSnapshot {
  timestamp: string;
  aaveAPY: string;
  compoundAPY: string;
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

  try {
    return history.slice(-minObservations).every((snapshot) => {
      if (!/^\d+$/.test(snapshot[candidateKey]) || !/^\d+$/.test(snapshot[otherKey])) return false;
      return BigInt(snapshot[candidateKey]) >= BigInt(snapshot[otherKey]) + minDeltaBps;
    });
  } catch {
    return false;
  }
}
