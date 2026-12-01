import assert from "node:assert/strict";
import { test } from "node:test";
import { APYSnapshot, hasPersistentOutperformance } from "./tradeSignal";

const stableAdvantage: APYSnapshot[] = [
  { timestamp: "1", aaveAPY: "400", compoundAPY: "300" },
  { timestamp: "2", aaveAPY: "410", compoundAPY: "300" },
  { timestamp: "3", aaveAPY: "420", compoundAPY: "350" },
];

test("accepts a threshold advantage sustained across the required observations", () => {
  assert.equal(hasPersistentOutperformance("Aave", stableAdvantage, 50n), true);
});

test("rejects insufficient history and a one-sample spike", () => {
  assert.equal(hasPersistentOutperformance("Aave", stableAdvantage.slice(1), 50n), false);
  assert.equal(hasPersistentOutperformance("Aave", [
    { timestamp: "1", aaveAPY: "300", compoundAPY: "300" },
    { timestamp: "2", aaveAPY: "300", compoundAPY: "300" },
    { timestamp: "3", aaveAPY: "900", compoundAPY: "300" },
  ], 50n), false);
});

test("checks the selected candidate in either strategy direction", () => {
  const compoundAdvantage = stableAdvantage.map(({ timestamp, aaveAPY, compoundAPY }) => ({ timestamp, aaveAPY: compoundAPY, compoundAPY: aaveAPY }));
  assert.equal(hasPersistentOutperformance("Compound", compoundAdvantage, 50n), true);
});

test("includes supplied incentive estimates when comparing effective APY", () => {
  const withIncentives: APYSnapshot[] = [1, 2, 3].map((n) => ({
    timestamp: String(n),
    aaveAPY: "300",
    compoundAPY: "400",
    aaveIncentiveAPY: "150",
    compoundIncentiveAPY: "0",
  }));
  assert.equal(hasPersistentOutperformance("Aave", withIncentives, 50n), true);
  assert.equal(hasPersistentOutperformance("Aave", withIncentives.map(({ timestamp, aaveAPY, compoundAPY }) => ({ timestamp, aaveAPY, compoundAPY })), 50n), false);
});

test("fails closed on malformed APY values or invalid configuration", () => {
  assert.equal(hasPersistentOutperformance("Aave", [{ timestamp: "1", aaveAPY: "1e3", compoundAPY: "1" }], 0n), false);
  assert.equal(hasPersistentOutperformance("Aave", stableAdvantage, -1n), false);
  assert.equal(hasPersistentOutperformance("Aave", stableAdvantage, 50n, 0), false);
});
