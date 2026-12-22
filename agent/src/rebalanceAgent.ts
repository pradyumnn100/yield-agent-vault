import { ethers } from "ethers";
import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { VAULT_ABI, ADAPTER_ABI } from "./abi";
import { assessRebalanceRisk, RiskAssessment } from "./riskAssessor";
import { APYSnapshot, hasPersistentOutperformance, StrategyName } from "./tradeSignal";

const MIN_APY_DELTA = 50n;
const MIN_LLM_CONFIDENCE = 0.75;
const MAX_LLM_RISK_SCORE = 30;
const MAX_HISTORY = 10;
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS ?? 60_000);
const LOG_PATH = process.env.AGENT_LOG_PATH ?? path.join(__dirname, "..", "logs", "rebalance-log.jsonl");

interface CycleResult {
  timestamp: string;
  activeStrategy: string;
  aaveAPY: string;
  compoundAPY: string;
  aaveIncentiveAPY?: string;
  compoundIncentiveAPY?: string;
  decision: "REBALANCE" | "HOLD" | "VETOED_BY_LLM";
  llmAssessment?: RiskAssessment;
  txHash?: string;
  txStatus?: "SUCCESS" | "FAILED";
  error?: string;
}

async function appendLog(entry: CycleResult) {
  fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
  fs.appendFileSync(LOG_PATH, JSON.stringify(entry) + "\n");

  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return;
  const numeric = (value: string | undefined) => value && /^\d+$/.test(value) ? value : null;
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/agent_activity`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        event_timestamp: entry.timestamp,
        chain_id: 11155111,
        vault_address: process.env.VAULT_ADDRESS,
        active_strategy: entry.activeStrategy,
        aave_rate_bps: numeric(entry.aaveAPY),
        compound_rate_bps: numeric(entry.compoundAPY),
        aave_incentive_bps: numeric(entry.aaveIncentiveAPY) ?? "0",
        compound_incentive_bps: numeric(entry.compoundIncentiveAPY) ?? "0",
        decision: entry.decision,
        tx_hash: entry.txHash ?? null,
        tx_status: entry.txStatus ?? null,
        error: entry.error ?? null,
        llm_assessment: entry.llmAssessment ?? null,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) console.error(`Supabase insert failed (${response.status})`);
  } catch {
    console.error("Supabase insert failed (network error); local decision log retained");
  }
}

function safeErrorCode(err: unknown): string {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string" || typeof code === "number") return String(code).slice(0, 40);
  }
  return "unspecified";
}

async function runOnce(
  vault: ethers.Contract,
  aaveAdapter: ethers.Contract,
  compoundAdapter: ethers.Contract,
  aaveAdapterAddress: string,
  compoundAdapterAddress: string,
  history: APYSnapshot[]
): Promise<CycleResult> {
  const timestamp = new Date().toISOString();

  try {
    const aaveIncentiveAPY = BigInt(process.env.AAVE_INCENTIVE_APY_BPS ?? "0");
    const compoundIncentiveAPY = BigInt(process.env.COMPOUND_INCENTIVE_APY_BPS ?? "0");
    if (aaveIncentiveAPY < 0n || compoundIncentiveAPY < 0n) throw new Error("incentive estimates cannot be negative");
    const [activeStrategy, aaveAPY, compoundAPY] = await Promise.all([
      vault.activeStrategy!(),
      aaveAdapter.currentAPY!(),
      compoundAdapter.currentAPY!(),
    ]);

    console.log(`[${timestamp}] Active: ${activeStrategy} | Aave: ${aaveAPY} | Compound: ${compoundAPY}`);

    const priorHistory = [...history];
    history.push({ timestamp, aaveAPY: aaveAPY.toString(), compoundAPY: compoundAPY.toString(), aaveIncentiveAPY: aaveIncentiveAPY.toString(), compoundIncentiveAPY: compoundIncentiveAPY.toString() });
    if (history.length > MAX_HISTORY) history.shift();

    const isAaveActive = activeStrategy.toLowerCase() === aaveAdapterAddress.toLowerCase();
    const isCompoundActive = activeStrategy.toLowerCase() === compoundAdapterAddress.toLowerCase();
    if (!isAaveActive && !isCompoundActive) {
      throw new Error("active strategy is not one of the configured adapters");
    }
    const aaveEffectiveAPY = aaveAPY + aaveIncentiveAPY;
    const compoundEffectiveAPY = compoundAPY + compoundIncentiveAPY;
    const currentAPY = isAaveActive ? aaveEffectiveAPY : compoundEffectiveAPY;
    const candidateAddress = isAaveActive ? compoundAdapterAddress : aaveAdapterAddress;
    const candidateAPY = isAaveActive ? compoundEffectiveAPY : aaveEffectiveAPY;
    const candidateName: StrategyName = isAaveActive ? "Compound" : "Aave";
    const currentName = isAaveActive ? "Aave" : "Compound";

    const result: CycleResult = {
      timestamp,
      activeStrategy,
      aaveAPY: aaveAPY.toString(),
      compoundAPY: compoundAPY.toString(),
      aaveIncentiveAPY: aaveIncentiveAPY.toString(),
      compoundIncentiveAPY: compoundIncentiveAPY.toString(),
      decision: "HOLD",
    };

    if (candidateAPY > currentAPY + MIN_APY_DELTA) {
      if (!hasPersistentOutperformance(candidateName, priorHistory, MIN_APY_DELTA)) {
        console.log(`[${timestamp}] Decision: HOLD — ${candidateName} has not beaten ${currentName} by the threshold in 3 completed polls`);
      } else {
        console.log(`[${timestamp}] Signal: ${candidateName} has sustained its APY advantage. Consulting trade-risk layer...`);

        const assessment = await assessRebalanceRisk(
          candidateName,
          candidateAPY.toString(),
          currentName,
          currentAPY.toString(),
          priorHistory
        );

        result.llmAssessment = assessment;
        console.log(`[${timestamp}] LLM: ${assessment.recommendation} confidence=${assessment.confidence} risk=${assessment.riskScore}/100 — ${assessment.reasoning}`);

        if (
          assessment.recommendation === "GOOD_TRADE" &&
          assessment.confidence >= MIN_LLM_CONFIDENCE &&
          assessment.riskScore <= MAX_LLM_RISK_SCORE
        ) {
          result.decision = "REBALANCE";
          const tx = await vault.rebalance!(candidateAddress);
          result.txHash = tx.hash;
          console.log(`[${timestamp}] Tx sent: ${tx.hash}`);
          const receipt = await tx.wait();
          result.txStatus = receipt?.status === 1 ? "SUCCESS" : "FAILED";
          console.log(`[${timestamp}] Confirmed: ${result.txStatus}`);
        } else {
          result.decision = "VETOED_BY_LLM";
          console.log(`[${timestamp}] Decision: HOLD — trade assessment did not meet approval thresholds`);
        }
      }
    } else {
      console.log(`[${timestamp}] Decision: HOLD`);
    }

    await appendLog(result);
    return result;
  } catch (err: any) {
    const errorResult: CycleResult = {
      timestamp,
      activeStrategy: "unknown",
      aaveAPY: "unknown",
      compoundAPY: "unknown",
      decision: "HOLD",
      error: `cycle failed (${safeErrorCode(err)})`,
    };
    console.error(`[${timestamp}] Cycle failed (${safeErrorCode(err)})`);
    await appendLog(errorResult);
    return errorResult;
  }
}

async function main() {
  const rpcUrl = process.env.SEPOLIA_RPC_URL;
  const agentKey = process.env.AGENT_PRIVATE_KEY;
  const vaultAddress = process.env.VAULT_ADDRESS;
  const aaveAdapterAddress = process.env.AAVE_ADAPTER_ADDRESS;
  const compoundAdapterAddress = process.env.COMPOUND_ADAPTER_ADDRESS;

  if (!rpcUrl || !agentKey || !vaultAddress || !aaveAdapterAddress || !compoundAdapterAddress) {
    throw new Error("Missing required .env values");
  }
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("Missing GEMINI_API_KEY in .env");
  }
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  if (!Number.isSafeInteger(POLL_INTERVAL_MS) || POLL_INTERVAL_MS <= 0) {
    throw new Error("POLL_INTERVAL_MS must be a positive integer");
  }

  const normalizedVaultAddress = ethers.getAddress(vaultAddress);
  const normalizedAaveAdapterAddress = ethers.getAddress(aaveAdapterAddress);
  const normalizedCompoundAdapterAddress = ethers.getAddress(compoundAdapterAddress);

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const network = await provider.getNetwork();
  if (network.chainId !== 11_155_111n) {
    throw new Error(`Configured RPC is on unexpected chain ${network.chainId}`);
  }
  const agentWallet = new ethers.Wallet(agentKey, provider);
  const vault = new ethers.Contract(normalizedVaultAddress, VAULT_ABI, agentWallet);
  const aaveAdapter = new ethers.Contract(normalizedAaveAdapterAddress, ADAPTER_ABI, provider);
  const compoundAdapter = new ethers.Contract(normalizedCompoundAdapterAddress, ADAPTER_ABI, provider);

  console.log(`Agent wallet: ${agentWallet.address}`);
  console.log(`Polling every ${POLL_INTERVAL_MS / 1000}s. Logs: ${LOG_PATH}`);

  const history: APYSnapshot[] = [];
  let running = false;

  const tick = async () => {
    if (running) {
      console.log("Previous cycle still in flight, skipping this tick.");
      return;
    }
    running = true;
    try {
      await runOnce(vault, aaveAdapter, compoundAdapter, normalizedAaveAdapterAddress, normalizedCompoundAdapterAddress, history);
    } catch (err) {
      console.error(`Polling cycle could not be logged (${safeErrorCode(err)})`);
    } finally {
      running = false;
    }
  };

  await tick();
  const interval = setInterval(tick, POLL_INTERVAL_MS);

  process.on("SIGINT", () => {
    console.log("\nShutting down agent...");
    clearInterval(interval);
    process.exit(0);
  });
}

main().catch((err) => {
  console.error(`Agent failed to start (${safeErrorCode(err)})`);
  process.exit(1);
});
