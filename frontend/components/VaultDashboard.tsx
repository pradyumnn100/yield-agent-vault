"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount, useBalance, useChainId, useReadContract, useWaitForTransactionReceipt, useWriteContract, useSwitchChain, usePublicClient } from "wagmi";
import { sepolia } from "wagmi/chains";
import { formatEther, parseAbiItem, parseEther } from "viem";
import { IS_MOCK_DEPLOYMENT, VAULT_ADDRESS } from "../lib/addresses";
import { VAULT_ABI } from "../lib/vaultAbi";
import styles from "../src/styles/Home.module.css";

type Mode = "deposit" | "withdraw";
type Activity = { timestamp: string; activeStrategy: string; aaveAPY: string; compoundAPY: string; aaveIncentiveAPY?: string; compoundIncentiveAPY?: string; decision: string; txHash?: string; txStatus?: string; error?: string };
const compact = (value?: string) => value ? `${value.slice(0, 6)}…${value.slice(-4)}` : "Not connected";
const display = (value?: bigint) => value === undefined ? "—" : Number(formatEther(value)).toLocaleString(undefined, { maximumFractionDigits: 5 });
const ZERO = BigInt(0);
const BLOCK_LOOKBACK = BigInt(10_000);
const PERCENT_DENOMINATOR = BigInt(100);
const depositEvent = parseAbiItem("event Deposit(address indexed caller, address indexed receiver, uint256 assets, uint256 shares)");
const withdrawEvent = parseAbiItem("event Withdraw(address indexed caller, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)");

export function VaultDashboard() {
  const { address, isConnected } = useAccount();
  const onSepolia = useChainId() === sepolia.id;
  const publicClient = usePublicClient({ chainId: sepolia.id });
  const { switchChain, isPending: switching, error: switchError } = useSwitchChain();
  const [mode, setMode] = useState<Mode>("deposit");
  const [amount, setAmount] = useState("");
  const [inputError, setInputError] = useState("");
  const [pendingLabel, setPendingLabel] = useState("");
  const [activity, setActivity] = useState<Activity[]>([]);
  const [agentActivity, setAgentActivity] = useState<Activity[]>([]);
  const parsed = useMemo(() => {
    if (!/^\d+(\.\d*)?$/.test(amount) || Number(amount) <= 0) return undefined;
    try { return parseEther(amount); } catch { return undefined; }
  }, [amount]);

  const { data: ethBalance, refetch: refreshEth } = useBalance({ address, chainId: sepolia.id, query: { enabled: Boolean(address) } });
  const { data: totalAssets, error: assetsError, refetch: refreshAssets } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "totalAssets", chainId: sepolia.id, query: { enabled: Boolean(VAULT_ADDRESS) } });
  const { data: shares, error: sharesError, refetch: refreshShares } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "balanceOf", args: address ? [address] : undefined, chainId: sepolia.id, query: { enabled: Boolean(VAULT_ADDRESS && address) } });
  const { data: activeStrategy } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "activeStrategy", chainId: sepolia.id, query: { enabled: Boolean(VAULT_ADDRESS) } });
  const { data: capMax } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "maxDeposit", args: address ? [address] : undefined, chainId: sepolia.id, query: { enabled: Boolean(VAULT_ADDRESS && address) } });
  const { data: withdrawMax } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "maxWithdraw", args: address ? [address] : undefined, chainId: sepolia.id, query: { enabled: Boolean(VAULT_ADDRESS && address) } });
  const { writeContract, data: hash, error: writeError, isPending, reset } = useWriteContract();
  const { isLoading: confirming, isSuccess, isError: failed } = useWaitForTransactionReceipt({ hash, chainId: sepolia.id, query: { enabled: Boolean(hash) } });

  const refreshAll = useCallback(() => void Promise.all([refreshEth(), refreshAssets(), refreshShares()]), [refreshEth, refreshAssets, refreshShares]);
  useEffect(() => { if (isSuccess) refreshAll(); }, [isSuccess, refreshAll]);

  useEffect(() => {
    let cancelled = false;
    if (!publicClient || !VAULT_ADDRESS) return;
    void (async () => {
      try {
        const latest = await publicClient.getBlockNumber();
        const fromBlock = latest > BLOCK_LOOKBACK ? latest - BLOCK_LOOKBACK : ZERO;
        const [deposits, withdrawals] = await Promise.all([
          publicClient.getLogs({ address: VAULT_ADDRESS, event: depositEvent, fromBlock, toBlock: "latest" }),
          publicClient.getLogs({ address: VAULT_ADDRESS, event: withdrawEvent, fromBlock, toBlock: "latest" }),
        ]);
        const rows = [...deposits, ...withdrawals].sort((a, b) => (a.blockNumber ?? ZERO) > (b.blockNumber ?? ZERO) ? -1 : 1).slice(0, 6);
        if (!cancelled) setActivity(rows.map(log => ({ timestamp: `Block ${log.blockNumber}`, activeStrategy: "", aaveAPY: "", compoundAPY: "", decision: log.eventName, txHash: log.transactionHash ?? "" })));
      } catch { if (!cancelled) setActivity([]); }
    })();
    return () => { cancelled = true; };
  }, [publicClient, isSuccess]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch("/api/agent-activity", { cache: "no-store" });
        if (!response.ok) return;
        const rows = await response.json() as Activity[];
        if (!cancelled && Array.isArray(rows)) setAgentActivity(rows.slice(-8).reverse());
      } catch { /* DB activity is unavailable until Supabase is configured. */ }
    };
    void load();
    const timer = setInterval(load, 30_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  const gasReserve = parseEther("0.002");
  const walletSpendable = ethBalance?.value === undefined ? undefined : ethBalance.value > gasReserve ? ethBalance.value - gasReserve : ZERO;
  const maxValue = mode === "deposit"
    ? walletSpendable === undefined || capMax === undefined ? undefined : walletSpendable < capMax ? walletSpendable : capMax
    : withdrawMax;
  const transactionError = writeError?.message.toLowerCase().includes("user rejected") || writeError?.message.toLowerCase().includes("denied")
    ? "You rejected the transaction in your wallet."
    : writeError ? ("shortMessage" in writeError && typeof writeError.shortMessage === "string" ? writeError.shortMessage : writeError.message)
      : failed ? "The transaction reverted on Sepolia." : "";

  const submit = () => {
    if (!parsed || !address || !VAULT_ADDRESS || !onSepolia) { setInputError("Enter an amount and connect your wallet to Sepolia."); return; }
    setInputError(""); reset(); setPendingLabel(mode === "deposit" ? "Deposit" : "Withdrawal");
    if (mode === "deposit") {
      writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "depositETH", args: [address], value: parsed, chainId: sepolia.id });
    } else {
      writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "withdrawETH", args: [parsed, address, address], chainId: sepolia.id });
    }
  };

  if (!VAULT_ADDRESS) return <main className={styles.page}><section className={styles.noticeCard}><h1>Configure the ETH vault</h1><p>Set NEXT_PUBLIC_VAULT_ADDRESS to the native ETH vault address.</p></section></main>;
  return <main className={styles.page}>
    <header className={styles.topbar}><a className={styles.brand} href="#top"><span className={styles.brandMark}>Ξ</span> Sepolia ETH Yield Vault</a><div className={styles.topbarActions}><span className={`${styles.networkPill} ${onSepolia ? styles.networkReady : styles.networkWarning}`}>{onSepolia ? "Sepolia testnet" : "Wrong network"}</span><ConnectButton /></div></header>
    {!onSepolia && isConnected && <section className={styles.networkBanner}><strong>Switch to Sepolia to use this vault.</strong><button className={styles.primaryButton} onClick={() => switchChain({ chainId: sepolia.id })} disabled={switching} type="button">{switching ? "Switching…" : "Switch to Sepolia"}</button></section>}
    {switchError && <p className={styles.errorText}>Select Sepolia in your wallet.</p>}
    <section className={styles.hero} id="top"><div className={styles.heroText}><p className={styles.eyebrow}>NATIVE ETH · SEPOLIA TESTNET</p><h1>Put your ETH<br />to work.</h1><p className={styles.heroCopy}>Deposit native ETH. The vault wraps it as WETH for its Aave and Compound strategies, then unwraps it when you exit.</p><span className={styles.heroNote}><i /> Connected to Sepolia</span></div><div className={styles.orbitScene} aria-hidden="true"><div className={styles.orbitHalo} /><div className={`${styles.orbitRing} ${styles.orbitRingOne}`} /><div className={`${styles.orbitRing} ${styles.orbitRingTwo}`} /><div className={styles.orbitCore}>Ξ</div></div></section>
    <div className={styles.dashboardGrid}><section className={styles.mainColumn}>
      <div className={styles.statsGrid}><article className={styles.statCard}><span className={styles.statLabel}>TOTAL VAULT ASSETS</span><strong>{display(totalAssets)} <small>ETH</small></strong><span className={styles.statHint}>{assetsError ? `Read failed: ${assetsError.shortMessage ?? assetsError.message}` : "ETH value held as WETH across the vault and strategy"}</span></article><article className={styles.statCard}><span className={styles.statLabel}>YOUR POSITION</span><strong>{display(shares)} <small>yvETH</small></strong><span className={styles.statHint}>{sharesError ? `Read failed: ${sharesError.shortMessage ?? sharesError.message}` : "Redeemable for native ETH, less any withdrawal fee"}</span></article></div>
      <section className={styles.panel}><div className={styles.panelHeading}><h2>Wallet</h2></div><div className={styles.detailRows}><div><span>Address</span><strong>{compact(address)}</strong></div><div><span>Sepolia ETH balance</span><strong>{display(ethBalance?.value)} ETH</strong></div><div><span>Active strategy</span><strong>{compact(activeStrategy)}</strong></div><div><span>Deposit cap available</span><strong>{display(capMax)} ETH</strong></div></div>{!isConnected && <p className={styles.inlineHint}>Connect your wallet to see your balance.</p>}{IS_MOCK_DEPLOYMENT && <p className={styles.inlineHint}>This demo deployment uses mock markets. Its strategy rates and yield are simulated.</p>}</section>
      <section className={styles.activityPanel}><div className={styles.activityHeader}><div><p className={styles.eyebrow}>FROM THE CHAIN</p><h2>Recent vault activity</h2></div><span className={styles.liveTag}><i /> LIVE LOGS</span></div>{activity.length ? <div className={styles.activityList}>{activity.map((row, i) => <a className={styles.activityItem} href={`https://sepolia.etherscan.io/tx/${row.txHash}`} target="_blank" rel="noreferrer" key={`${row.txHash}-${i}`}><span className={styles.activityName}><strong>{row.decision}</strong><small>{row.timestamp}</small></span><span className={styles.activityArrow}>↗</span></a>)}</div> : <div className={styles.activityEmpty}><p>No recent vault events found in the latest 10,000 blocks.</p></div>}</section>
    </section><aside className={styles.actionCard}><div className={styles.actionHeading}><h2>Manage ETH</h2></div><div className={styles.modeSwitch}><button className={mode === "deposit" ? styles.modeActive : styles.modeButton} onClick={() => setMode("deposit")} type="button">Deposit</button><button className={mode === "withdraw" ? styles.modeActive : styles.modeButton} onClick={() => setMode("withdraw")} type="button">Withdraw</button></div>
      <label className={styles.amountLabel} htmlFor="vault-amount">Amount</label><div className={styles.amountInputWrap}><input id="vault-amount" inputMode="decimal" placeholder="0.00" value={amount} aria-invalid={Boolean(inputError)} onChange={e => { setAmount(e.target.value); setInputError(""); }} /><span>ETH</span></div>
      <div className={styles.quickAmounts} aria-label="Quick amount"><span>QUICK SET</span>{[25, 50, 75].map(percent => <button key={percent} type="button" disabled={!maxValue} onClick={() => { if (maxValue) { setAmount(formatEther(maxValue * BigInt(percent) / PERCENT_DENOMINATOR)); setInputError(""); } }}>{percent}%</button>)}<button type="button" disabled={!maxValue} onClick={() => { if (maxValue) setAmount(formatEther(maxValue)); }}>MAX</button></div>
      <div className={styles.balanceLine}><span>{mode === "deposit" ? "Wallet balance, less gas" : "Available to withdraw"}</span><span>{display(maxValue)} ETH <button type="button" onClick={() => { if (maxValue) { setAmount(formatEther(maxValue)); setInputError(""); } }} disabled={!maxValue}>Max</button></span></div>
      {inputError && <p className={styles.errorText} role="alert">{inputError}</p>}{mode === "deposit" && <p className={styles.inlineHint}>Your wallet needs a small amount of ETH left for gas.</p>}{!isConnected && <p className={styles.inlineHint}>Connect your wallet to continue.</p>}
      <button className={styles.primaryButton} disabled={!isConnected || !onSepolia || !parsed || isPending || confirming} onClick={submit} type="button">{isPending ? "Confirm in wallet…" : confirming ? "Waiting for confirmation…" : mode === "deposit" ? "Deposit ETH" : "Withdraw ETH"}</button>
      {mode === "withdraw" && <button className={styles.secondaryAction} disabled={!isConnected || !onSepolia || !shares || shares === ZERO || isPending || confirming} onClick={() => { if (shares && address && VAULT_ADDRESS) { reset(); setPendingLabel("Redemption"); writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "redeemETH", args: [shares, address, address], chainId: sepolia.id }); } }} type="button">Redeem all</button>}
      {isSuccess && <p className={styles.successState} role="status">{pendingLabel} confirmed.</p>}{transactionError && <p className={styles.errorState} role="alert">{transactionError}</p>}{hash && <a className={styles.txLink} href={`https://sepolia.etherscan.io/tx/${hash}`} target="_blank" rel="noreferrer">View transaction ↗</a>}
    </aside></div>
    <section className={styles.activityPanel}><div className={styles.activityHeader}><div><p className={styles.eyebrow}>AUTONOMOUS KEEPER · SUPABASE</p><h2>Agent activity</h2></div><span className={styles.liveTag}><i /> REFRESHES EVERY 30S</span></div>{agentActivity.length ? <div className={styles.activityList}>{agentActivity.map((row, i) => <article className={styles.activityItem} key={`${row.timestamp}-${i}`}><span className={styles.activityName}><strong>{row.decision}{row.txStatus ? ` · ${row.txStatus}` : ""}</strong><small>{new Date(row.timestamp).toLocaleString()} · Aave {row.aaveAPY}+{row.aaveIncentiveAPY ?? "0"} / Compound {row.compoundAPY}+{row.compoundIncentiveAPY ?? "0"} bps (base + estimated incentives){row.error ? ` · ${row.error}` : ""}</small></span>{row.txHash && <a className={styles.activityArrow} href={`https://sepolia.etherscan.io/tx/${row.txHash}`} target="_blank" rel="noreferrer">↗</a>}</article>)}</div> : <div className={styles.activityEmpty}><p>No agent decisions are in Supabase yet, or the database is not configured.</p></div>}</section>
    <footer className={styles.footer}><span>Sepolia testnet only</span><span>{IS_MOCK_DEPLOYMENT ? "Mock WETH markets · simulated strategy" : "Native ETH · wrapped as WETH for strategy adapters"}</span></footer>
  </main>;
}
