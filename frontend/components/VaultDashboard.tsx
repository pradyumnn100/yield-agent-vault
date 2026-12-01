"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount, useBalance, useChainId, useReadContract, useWaitForTransactionReceipt, useWriteContract, useSwitchChain, usePublicClient } from "wagmi";
import { sepolia } from "wagmi/chains";
import { formatEther, formatUnits, parseUnits, parseAbiItem } from "viem";
import { DAI_ADDRESS, VAULT_ADDRESS } from "../lib/addresses";
import { DAI_ABI, VAULT_ABI } from "../lib/vaultAbi";
import styles from "../src/styles/Home.module.css";

type Mode = "deposit" | "withdraw";
type Activity = { timestamp: string; activeStrategy: string; aaveAPY: string; compoundAPY: string; aaveIncentiveAPY?: string; compoundIncentiveAPY?: string; decision: string; txHash?: string; txStatus?: string; error?: string };
const compact = (value?: string) => value ? `${value.slice(0, 6)}…${value.slice(-4)}` : "Not connected";
const display = (value?: bigint) => value === undefined ? "—" : Number(formatUnits(value, 18)).toLocaleString(undefined, { maximumFractionDigits: 5 });
const depositEvent = parseAbiItem("event Deposit(address indexed caller, address indexed owner, uint256 assets, uint256 shares)");
const withdrawEvent = parseAbiItem("event Withdraw(address indexed caller, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)");

export function VaultDashboard() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const onSepolia = chainId === sepolia.id;
  const publicClient = usePublicClient({ chainId: sepolia.id });
  const { switchChain, isPending: switching, error: switchError } = useSwitchChain();
  const [mode, setMode] = useState<Mode>("deposit");
  const [amount, setAmount] = useState("");
  const [inputError, setInputError] = useState("");
  const [pendingLabel, setPendingLabel] = useState("");
  const [activity, setActivity] = useState<Activity[]>([]);
  const [agentActivity, setAgentActivity] = useState<Activity[]>([]);
  const nextDeposit = useRef<bigint | undefined>(undefined);
  const [guidedStep, setGuidedStep] = useState<"idle" | "approving" | "depositing">("idle");
  const parsed = useMemo(() => {
    if (!/^\d+(\.\d*)?$/.test(amount) || Number(amount) <= 0) return undefined;
    try { return parseUnits(amount, 18); } catch { return undefined; }
  }, [amount]);

  const { data: ethBalance } = useBalance({ address, chainId: sepolia.id, query: { enabled: Boolean(address) } });
  const { data: daiBalance, error: daiBalanceError, refetch: refreshDai } = useReadContract({ address: DAI_ADDRESS, abi: DAI_ABI, functionName: "balanceOf", args: address ? [address] : undefined, chainId: sepolia.id, query: { enabled: Boolean(DAI_ADDRESS && address) } });
  const { data: allowance, refetch: refreshAllowance } = useReadContract({ address: DAI_ADDRESS, abi: DAI_ABI, functionName: "allowance", args: address && VAULT_ADDRESS ? [address, VAULT_ADDRESS] : undefined, chainId: sepolia.id, query: { enabled: Boolean(DAI_ADDRESS && VAULT_ADDRESS && address) } });
  const { data: totalAssets, error: assetsError, refetch: refreshAssets } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "totalAssets", chainId: sepolia.id, query: { enabled: Boolean(VAULT_ADDRESS) } });
  const { data: shares, error: sharesError, refetch: refreshShares } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "balanceOf", args: address ? [address] : undefined, chainId: sepolia.id, query: { enabled: Boolean(VAULT_ADDRESS && address) } });
  const { data: maxDeposit } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "maxDeposit", args: address ? [address] : undefined, chainId: sepolia.id, query: { enabled: Boolean(VAULT_ADDRESS && address) } });
  const { data: maxWithdraw } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "maxWithdraw", args: address ? [address] : undefined, chainId: sepolia.id, query: { enabled: Boolean(VAULT_ADDRESS && address) } });
  const { data: activeStrategy } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "activeStrategy", chainId: sepolia.id, query: { enabled: Boolean(VAULT_ADDRESS) } });
  const { writeContract, data: hash, error: writeError, isPending, reset } = useWriteContract();
  const { isLoading: confirming, isSuccess, isError: failed } = useWaitForTransactionReceipt({ hash, chainId: sepolia.id, query: { enabled: Boolean(hash) } });

  const refreshAll = useCallback(() => void Promise.all([refreshDai(), refreshAllowance(), refreshAssets(), refreshShares()]), [refreshDai, refreshAllowance, refreshAssets, refreshShares]);
  useEffect(() => {
    if (!isSuccess) return;
    if (guidedStep === "approving" && nextDeposit.current && address && DAI_ADDRESS && VAULT_ADDRESS) {
      const value = nextDeposit.current;
      setGuidedStep("depositing");
      setPendingLabel("Deposit");
      reset();
      writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "deposit", args: [value, address], chainId: sepolia.id });
      return;
    }
    refreshAll();
    if (guidedStep === "depositing") nextDeposit.current = undefined;
  }, [isSuccess, guidedStep, address, refreshAll, reset, writeContract]); // transaction transitions are keyed to the confirmed receipt

  useEffect(() => {
    let cancelled = false;
    if (!publicClient || !VAULT_ADDRESS) return;
    void (async () => {
      try {
        const latest = await publicClient.getBlockNumber();
        const lookback = BigInt(10_000);
        const fromBlock = latest > lookback ? latest - lookback : BigInt(0);
        const [deposits, withdrawals] = await Promise.all([
          publicClient.getLogs({ address: VAULT_ADDRESS, event: depositEvent, fromBlock, toBlock: "latest" }),
          publicClient.getLogs({ address: VAULT_ADDRESS, event: withdrawEvent, fromBlock, toBlock: "latest" }),
        ]);
        const rows = [...deposits, ...withdrawals].sort((a, b) => (a.blockNumber ?? BigInt(0)) > (b.blockNumber ?? BigInt(0)) ? -1 : 1).slice(0, 6);
        if (!cancelled) setActivity(rows.map((log) => ({ timestamp: `Block ${log.blockNumber}`, activeStrategy: "", aaveAPY: "", compoundAPY: "", decision: log.eventName, txHash: log.transactionHash ?? "" })));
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
      } catch { /* agent activity is optional while its host is offline */ }
    };
    void load();
    const timer = setInterval(load, 30_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  const beginDeposit = () => {
    if (!address || !DAI_ADDRESS || !VAULT_ADDRESS || !parsed || !onSepolia) return;
    setInputError(""); reset(); setPendingLabel("Deposit"); nextDeposit.current = parsed;
    if ((allowance ?? BigInt(0)) < parsed) {
      setGuidedStep("approving");
      writeContract({ address: DAI_ADDRESS, abi: DAI_ABI, functionName: "approve", args: [VAULT_ADDRESS, parsed], chainId: sepolia.id });
    } else {
      setGuidedStep("depositing");
      writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "deposit", args: [parsed, address], chainId: sepolia.id });
    }
  };
  const submit = () => {
    if (!parsed || !address || !VAULT_ADDRESS || !onSepolia) { setInputError("Enter a valid amount and connect on Sepolia."); return; }
    setInputError(""); reset(); setPendingLabel(mode === "deposit" ? "Deposit" : "Withdrawal");
    if (mode === "deposit") { beginDeposit(); return; }
    setGuidedStep("idle");
    writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "withdraw", args: [parsed, address, address], chainId: sepolia.id });
  };
  const maxValue = mode === "deposit"
    ? daiBalance === undefined || maxDeposit === undefined ? undefined : daiBalance < maxDeposit ? daiBalance : maxDeposit
    : maxWithdraw;
  const errorText = writeError?.message.toLowerCase().includes("user rejected") || writeError?.message.toLowerCase().includes("denied")
    ? "You rejected the transaction in your wallet."
    : writeError ? ("shortMessage" in writeError && typeof writeError.shortMessage === "string" ? writeError.shortMessage : writeError.message)
      : failed ? "The transaction reverted on Sepolia." : "";

  if (!VAULT_ADDRESS || !DAI_ADDRESS) return <main className={styles.page}><section className={styles.noticeCard}><h1>Configure the DAI vault</h1><p>Set NEXT_PUBLIC_VAULT_ADDRESS and NEXT_PUBLIC_DAI_ADDRESS to the Sepolia deployment addresses.</p></section></main>;
  return <main className={styles.page}>
    <header className={styles.topbar}><a className={styles.brand} href="#top"><span className={styles.brandMark}>◈</span> Sepolia DAI Yield Vault</a><div className={styles.topbarActions}><span className={`${styles.networkPill} ${onSepolia ? styles.networkReady : styles.networkWarning}`}>{onSepolia ? "Sepolia testnet" : "Wrong network"}</span><ConnectButton /></div></header>
    {!onSepolia && isConnected && <section className={styles.networkBanner}><strong>Switch to Sepolia to use this vault.</strong><button className={styles.primaryButton} onClick={() => switchChain({ chainId: sepolia.id })} disabled={switching} type="button">{switching ? "Switching…" : "Switch to Sepolia"}</button></section>}
    {switchError && <p className={styles.errorText}>Select Sepolia in your wallet.</p>}
    <section className={styles.hero} id="top"><div className={styles.heroText}><p className={styles.eyebrow}>DAI · SEPOLIA TESTNET</p><h1>Put your DAI<br />to work.</h1><p className={styles.heroCopy}>Deposit into the strategy vault and track its position and rebalance decisions on-chain.</p><span className={styles.heroNote}><i /> Connected to Sepolia</span></div><div className={styles.orbitScene} aria-hidden="true"><div className={styles.orbitHalo} /><div className={`${styles.orbitRing} ${styles.orbitRingOne}`} /><div className={`${styles.orbitRing} ${styles.orbitRingTwo}`} /><div className={styles.orbitCore}>◈</div></div></section>
    <div className={styles.dashboardGrid}><section className={styles.mainColumn}>
      <div className={styles.statsGrid}><article className={styles.statCard}><span className={styles.statLabel}>TOTAL VAULT ASSETS</span><strong>{display(totalAssets)} <small>DAI</small></strong><span className={styles.statHint}>{assetsError ? `Read failed: ${assetsError.shortMessage ?? assetsError.message}` : "Across the active strategy and idle balance"}</span></article><article className={styles.statCard}><span className={styles.statLabel}>YOUR SHARES</span><strong>{display(shares)} <small>yvDAI</small></strong><span className={styles.statHint}>{sharesError ? `Read failed: ${sharesError.shortMessage ?? sharesError.message}` : "Redeemable for the vault's current share value"}</span></article></div>
      <section className={styles.panel}><div className={styles.panelHeading}><h2>Wallet</h2></div><div className={styles.detailRows}><div><span>Address</span><strong>{compact(address)}</strong></div><div><span>Your DAI balance</span><strong>{display(daiBalance)} DAI</strong></div><div><span>Active strategy</span><strong>{compact(activeStrategy)}</strong></div><div><span>Sepolia ETH for gas</span><strong>{display(ethBalance?.value)} ETH</strong></div></div>{daiBalanceError && <p className={styles.errorText}>DAI read failed: {daiBalanceError.shortMessage ?? daiBalanceError.message}</p>}{!isConnected && <p className={styles.inlineHint}>Connect a wallet to see your balance.</p>}{isConnected && <button className={styles.secondaryAction} disabled={!onSepolia || isPending || confirming} onClick={() => { reset(); setPendingLabel("Test DAI faucet"); writeContract({ address: DAI_ADDRESS!, abi: DAI_ABI, functionName: "faucet", chainId: sepolia.id }); }} type="button">Get 1,000 test DAI</button>}</section>
      <section className={styles.activityPanel}><div className={styles.activityHeader}><div><p className={styles.eyebrow}>FROM THE CHAIN</p><h2>Recent vault activity</h2></div><span className={styles.liveTag}><i /> LIVE LOGS</span></div>{activity.length ? <div className={styles.activityList}>{activity.map((row, i) => <a className={styles.activityItem} href={`https://sepolia.etherscan.io/tx/${row.txHash}`} target="_blank" rel="noreferrer" key={`${row.txHash}-${i}`}><span className={styles.activityName}><strong>{row.decision}</strong><small>{row.timestamp}</small></span><span className={styles.activityArrow}>↗</span></a>)}</div> : <div className={styles.activityEmpty}><p>No recent vault events found in the latest 10,000 blocks.</p></div>}</section>
    </section><aside className={styles.actionCard}><div className={styles.actionHeading}><h2>Manage DAI</h2></div><div className={styles.modeSwitch}><button className={mode === "deposit" ? styles.modeActive : styles.modeButton} onClick={() => setMode("deposit")} type="button">Deposit</button><button className={mode === "withdraw" ? styles.modeActive : styles.modeButton} onClick={() => setMode("withdraw")} type="button">Withdraw</button></div>
      <label className={styles.amountLabel} htmlFor="vault-amount">Amount</label><div className={styles.amountInputWrap}><input id="vault-amount" inputMode="decimal" placeholder="0.00" value={amount} aria-invalid={Boolean(inputError)} onChange={e => { setAmount(e.target.value); setInputError(""); }} /><span>DAI</span></div>
      <div className={styles.quickAmounts} aria-label="Quick amount"><span>QUICK SET</span>{[25, 50, 75].map(percent => <button key={percent} type="button" disabled={!maxValue} onClick={() => { if (maxValue) { setAmount(formatEther(maxValue * BigInt(percent) / BigInt(100))); setInputError(""); } }}>{percent}%</button>)}<button type="button" disabled={!maxValue} onClick={() => { if (maxValue) setAmount(formatEther(maxValue)); }}>MAX</button></div>
      <div className={styles.balanceLine}><span>{mode === "deposit" ? "Available to deposit" : "Available to withdraw"}</span><span>{display(maxValue)} DAI</span></div>
      {inputError && <p className={styles.errorText} role="alert">{inputError}</p>}{mode === "deposit" && <p className={styles.inlineHint}>The first deposit may ask you to approve DAI, then submit the deposit automatically after approval confirms.</p>}{!isConnected && <p className={styles.inlineHint}>Connect your wallet to continue.</p>}
      <button className={styles.primaryButton} disabled={!isConnected || !onSepolia || !parsed || isPending || confirming} onClick={submit} type="button">{isPending ? "Confirm in wallet…" : confirming ? "Waiting for confirmation…" : guidedStep === "approving" ? "Approving DAI…" : mode === "deposit" ? "Continue deposit" : "Withdraw DAI"}</button>
      {mode === "withdraw" && <button className={styles.secondaryAction} disabled={!isConnected || !onSepolia || !shares || shares === BigInt(0) || isPending || confirming} onClick={() => { if (shares && address && VAULT_ADDRESS) { reset(); setGuidedStep("idle"); setPendingLabel("Redemption"); writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "redeem", args: [shares, address, address], chainId: sepolia.id }); } }} type="button">Redeem all</button>}
      {isSuccess && guidedStep !== "approving" && <p className={styles.successState} role="status">{pendingLabel} confirmed.</p>}{errorText && <p className={styles.errorState} role="alert">{errorText}</p>}{hash && <a className={styles.txLink} href={`https://sepolia.etherscan.io/tx/${hash}`} target="_blank" rel="noreferrer">View transaction ↗</a>}
    </aside></div>
    <section className={styles.activityPanel}><div className={styles.activityHeader}><div><p className={styles.eyebrow}>AUTONOMOUS KEEPER</p><h2>Agent activity</h2></div><span className={styles.liveTag}><i /> REFRESHES EVERY 30S</span></div>{agentActivity.length ? <div className={styles.activityList}>{agentActivity.map((row, i) => <article className={styles.activityItem} key={`${row.timestamp}-${i}`}><span className={styles.activityName}><strong>{row.decision}{row.txStatus ? ` · ${row.txStatus}` : ""}</strong><small>{new Date(row.timestamp).toLocaleString()} · Aave {row.aaveAPY}+{row.aaveIncentiveAPY ?? "0"} / Compound {row.compoundAPY}+{row.compoundIncentiveAPY ?? "0"} bps (base + estimated incentives){row.error ? ` · ${row.error}` : ""}</small></span>{row.txHash && <a className={styles.activityArrow} href={`https://sepolia.etherscan.io/tx/${row.txHash}`} target="_blank" rel="noreferrer">↗</a>}</article>)}</div> : <div className={styles.activityEmpty}><p>No agent decisions are available. The agent host may be offline.</p></div>}</section>
    <footer className={styles.footer}><span>Sepolia testnet only</span><span>Mock DAI · strategy yield is simulated on this deployment</span></footer>
  </main>;
}
