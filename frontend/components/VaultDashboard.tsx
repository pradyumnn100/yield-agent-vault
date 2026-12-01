"use client";

import { useEffect, useMemo, useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount, useBalance, useChainId, useReadContract, useWaitForTransactionReceipt, useWriteContract, useSwitchChain, usePublicClient } from "wagmi";
import { sepolia } from "wagmi/chains";
import { formatEther, parseAbiItem, parseEther } from "viem";
import { VAULT_ADDRESS } from "../lib/addresses";
import { VAULT_ABI } from "../lib/vaultAbi";
import styles from "../src/styles/Home.module.css";

type Mode = "deposit" | "withdraw";
const compact = (value?: string) => value ? `${value.slice(0, 6)}…${value.slice(-4)}` : "Not connected";
const display = (value?: bigint) => value === undefined ? "—" : Number(formatEther(value)).toLocaleString(undefined, { maximumFractionDigits: 5 });
const depositEvent = parseAbiItem("event Deposit(address indexed caller, address indexed receiver, uint256 assets, uint256 shares)");
const withdrawEvent = parseAbiItem("event Withdraw(address indexed caller, address indexed receiver, uint256 assets, uint256 shares)");
type Activity = { kind: "Deposit" | "Withdraw"; amount: bigint; hash: string; block: bigint };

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
  const parsed = useMemo(() => {
    if (!/^\d+(\.\d*)?$/.test(amount) || Number(amount) <= 0) return undefined;
    try { return parseEther(amount); } catch { return undefined; }
  }, [amount]);
  const { data: ethBalance, refetch: refreshEth } = useBalance({ address, chainId: sepolia.id, query: { enabled: Boolean(address) } });
  const { data: totalAssets, refetch: refreshAssets } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "totalAssets", query: { enabled: Boolean(VAULT_ADDRESS) } });
  const { data: shares, refetch: refreshShares } = useReadContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: "balanceOf", args: address ? [address] : undefined, query: { enabled: Boolean(VAULT_ADDRESS && address) } });
  const { writeContract, data: hash, error: writeError, isPending, reset } = useWriteContract();
  const { isLoading: confirming, isSuccess, isError: failed } = useWaitForTransactionReceipt({ hash, query: { enabled: Boolean(hash) } });
  useEffect(() => {
    if (isSuccess) void Promise.all([refreshEth(), refreshAssets(), refreshShares()]);
  }, [isSuccess, refreshEth, refreshAssets, refreshShares]);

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
        const rows: Activity[] = [
          ...deposits.map(log => ({ kind: "Deposit" as const, amount: log.args.assets ?? BigInt(0), hash: log.transactionHash ?? "", block: log.blockNumber ?? BigInt(0) })),
          ...withdrawals.map(log => ({ kind: "Withdraw" as const, amount: log.args.assets ?? BigInt(0), hash: log.transactionHash ?? "", block: log.blockNumber ?? BigInt(0) })),
        ].sort((a, b) => a.block > b.block ? -1 : a.block < b.block ? 1 : 0).slice(0, 6);
        if (!cancelled) setActivity(rows);
      } catch {
        if (!cancelled) setActivity([]);
      }
    })();
    return () => { cancelled = true; };
  }, [publicClient, isSuccess]);

  const act = (label: string, fn: "deposit" | "withdraw" | "redeem", value: bigint) => {
    if (!address || !VAULT_ADDRESS || !onSepolia) return;
    reset(); setPendingLabel(label);
    if (fn === "deposit") writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: fn, args: [address], value });
    else writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: fn, args: [value, address] });
  };
  const feeReserve = parseEther("0.001");
  const maxValue = mode === "deposit"
    ? ethBalance?.value === undefined ? undefined : ethBalance.value > feeReserve ? ethBalance.value - feeReserve : BigInt(0)
    : shares;
  const transactionError = writeError?.message.toLowerCase().includes("insufficient funds")
    ? "Keep some Sepolia ETH aside for gas fees, in addition to the amount you deposit."
    : writeError ? ("shortMessage" in writeError && typeof writeError.shortMessage === "string"
      ? writeError.shortMessage
      : writeError.message)
      : failed ? "The transaction reverted on Sepolia." : "";

  const submitAmount = () => {
    if (!parsed) {
      setInputError("Enter a valid amount greater than zero.");
      return;
    }
    if (mode === "withdraw" && shares !== undefined && parsed > shares) {
      setInputError("The withdrawal amount exceeds your vault shares. Use Max to withdraw your full available balance.");
      return;
    }
    setInputError("");
    act(mode === "deposit" ? "Deposit" : "Withdrawal", mode, parsed);
  };

  if (!VAULT_ADDRESS) return <main className={styles.page}><section className={styles.noticeCard}><h1>Deploy the ETH vault</h1><p>Set NEXT_PUBLIC_ETH_VAULT_ADDRESS to the newly deployed EtherVault address, then restart the frontend.</p></section></main>;
  return <main className={styles.page}>
    <header className={styles.topbar}><a className={styles.brand} href="#top"><span className={styles.brandMark}>Ξ</span> Sepolia ETH Vault</a><div className={styles.topbarActions}><span className={`${styles.networkPill} ${onSepolia ? styles.networkReady : styles.networkWarning}`}>{onSepolia ? "Sepolia testnet" : "Wrong network"}</span><ConnectButton /></div></header>
    {!onSepolia && isConnected && <section className={styles.networkBanner}><div><strong>Switch to Sepolia to use this vault.</strong></div><button className={styles.primaryButton} onClick={() => switchChain({ chainId: sepolia.id })} disabled={switching} type="button">{switching ? "Switching…" : "Switch network"}</button></section>}
    {switchError && <p className={styles.errorText}>Select Sepolia in your wallet.</p>}
    <section className={styles.hero} id="top"><div className={styles.heroText}><p className={styles.eyebrow}>NATIVE ETH · SEPOLIA</p><h1>Make your ETH<br />feel at home.</h1><p className={styles.heroCopy}>A clean, on-chain view of your vault position. Deposit, withdraw, and follow every move.</p><span className={styles.heroNote}><i /> Connected to the Sepolia network</span></div><div className={styles.orbitScene} aria-hidden="true"><div className={styles.orbitHalo} /><div className={`${styles.orbitRing} ${styles.orbitRingOne}`} /><div className={`${styles.orbitRing} ${styles.orbitRingTwo}`} /><div className={styles.orbitCore}>Ξ</div><span className={`${styles.orbitPebble} ${styles.pebbleOne}`}>◆</span><span className={`${styles.orbitPebble} ${styles.pebbleTwo}`}>Ξ</span><span className={`${styles.orbitPebble} ${styles.pebbleThree}`} /></div></section>
    <div className={styles.dashboardGrid}><section className={styles.mainColumn}>
      <div className={styles.statsGrid}><article className={styles.statCard}><span className={styles.statLabel}>VAULT RESERVE</span><strong>{display(totalAssets)} <small>ETH</small></strong><span className={styles.statHint}>Total native ETH held by the vault</span></article><article className={styles.statCard}><span className={styles.statLabel}>YOUR POSITION</span><strong>{display(shares)} <small>yvETH</small></strong><span className={styles.statHint}>Redeemable 1:1 for ETH, less gas</span></article></div>
      <section className={styles.reserveCard}><div className={styles.reserveCopy}><p className={styles.eyebrow}>LIVE ON-CHAIN</p><h2>Vault reserve</h2><p>Assets currently held in this contract.</p><div className={styles.reserveValue}>{display(totalAssets)} <span>ETH</span></div></div><div className={styles.reserveOrb}><div className={styles.reserveOrbit}><span>Ξ</span></div><div className={styles.reserveDot} /></div></section>
      <section className={styles.panel}><div className={styles.panelHeading}><h2>Wallet</h2></div><div className={styles.detailRows}><div><span>Address</span><strong>{compact(address)}</strong></div><div><span>Sepolia ETH balance</span><strong>{display(ethBalance?.value)} ETH</strong></div></div>{!isConnected && <p className={styles.inlineHint}>Connect your wallet to see your balance.</p>}</section>
    </section><aside className={styles.actionCard}><div className={styles.actionHeading}><h2>Manage ETH</h2></div><div className={styles.modeSwitch}><button className={mode === "deposit" ? styles.modeActive : styles.modeButton} onClick={() => setMode("deposit")} type="button">Deposit</button><button className={mode === "withdraw" ? styles.modeActive : styles.modeButton} onClick={() => setMode("withdraw")} type="button">Withdraw</button></div>
      <label className={styles.amountLabel} htmlFor="vault-amount">Amount</label><div className={styles.amountInputWrap}><input id="vault-amount" inputMode="decimal" placeholder="0.00" value={amount} aria-invalid={Boolean(inputError)} onChange={e => { setAmount(e.target.value); setInputError(""); }} /><span>ETH</span></div>
      <div className={styles.quickAmounts} aria-label="Quick amount"><span>QUICK SET</span>{[25, 50, 75].map(percent => <button key={percent} type="button" disabled={!maxValue} onClick={() => { if (maxValue) { setAmount(formatEther(maxValue * BigInt(percent) / BigInt(100))); setInputError(""); } }}>{percent}%</button>)}<button type="button" disabled={!maxValue} onClick={() => { if (maxValue) { setAmount(formatEther(maxValue)); setInputError(""); } }}>MAX</button></div>
      <div className={styles.balanceLine}><span>{mode === "deposit" ? "Wallet balance" : "Vault shares"}</span><span>{display(maxValue)} {mode === "deposit" ? "ETH" : "yvETH"} <button type="button" onClick={() => { if (maxValue) { setAmount(formatEther(maxValue)); setInputError(""); } }} disabled={!maxValue}>Max</button></span></div>
      {inputError && <p className={styles.errorText} role="alert">{inputError}</p>}
      {mode === "deposit" && <p className={styles.inlineHint}>Your wallet also needs a little ETH left to pay the network gas fee.</p>}
      {!isConnected && <p className={styles.inlineHint}>Connect your wallet to continue.</p>}
      <button className={styles.primaryButton} disabled={!isConnected || !onSepolia || !parsed || isPending || confirming} onClick={submitAmount} type="button">{isPending ? "Confirm in wallet…" : confirming ? "Waiting for confirmation…" : mode === "deposit" ? "Deposit ETH" : "Withdraw ETH"}</button>
      {mode === "withdraw" && <button className={styles.secondaryAction} disabled={!isConnected || !onSepolia || !shares || shares === BigInt(0) || isPending || confirming} onClick={() => shares && act("Redeem", "redeem", shares)} type="button">Redeem all</button>}
      {isSuccess && <p className={styles.successState} role="status">{pendingLabel} confirmed.</p>}{transactionError && <p className={styles.errorState} role="alert">{transactionError}</p>}{hash && <a className={styles.txLink} href={`https://sepolia.etherscan.io/tx/${hash}`} target="_blank" rel="noreferrer">View transaction ↗</a>}
    </aside></div>
    <section className={styles.activityPanel}><div className={styles.activityHeader}><div><p className={styles.eyebrow}>FROM THE CHAIN</p><h2>Recent vault activity</h2></div><span className={styles.liveTag}><i /> LIVE LOGS</span></div>{activity.length ? <div className={styles.activityList}>{activity.map((item, i) => <a className={styles.activityItem} href={`https://sepolia.etherscan.io/tx/${item.hash}`} target="_blank" rel="noreferrer" key={`${item.hash}-${i}`}><span className={`${styles.activityIcon} ${item.kind === "Deposit" ? styles.depositIcon : styles.withdrawIcon}`}>{item.kind === "Deposit" ? "↗" : "↙"}</span><span className={styles.activityName}><strong>{item.kind}</strong><small>{compact(item.hash)}</small></span><strong className={styles.activityAmount}>{item.kind === "Deposit" ? "+" : "−"}{display(item.amount)} ETH</strong><span className={styles.activityArrow}>↗</span></a>)}</div> : <div className={styles.activityEmpty}><span>◎</span><p>No recent vault events found in the latest 10,000 blocks.</p></div>}</section>
    <footer className={styles.footer}><span>Sepolia testnet only</span><span>Asset: native ETH · no yield strategy</span></footer>
  </main>;
}
