"use client";

import { useEffect, useMemo, useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount, useBalance, useChainId, useReadContract, useWaitForTransactionReceipt, useWriteContract, useSwitchChain } from "wagmi";
import { sepolia } from "wagmi/chains";
import { formatEther, parseEther } from "viem";
import { VAULT_ADDRESS } from "../lib/addresses";
import { VAULT_ABI } from "../lib/vaultAbi";
import styles from "../src/styles/Home.module.css";

type Mode = "deposit" | "withdraw";
const compact = (value?: string) => value ? `${value.slice(0, 6)}…${value.slice(-4)}` : "Not connected";
const display = (value?: bigint) => value === undefined ? "—" : Number(formatEther(value)).toLocaleString(undefined, { maximumFractionDigits: 5 });

export function VaultDashboard() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const onSepolia = chainId === sepolia.id;
  const { switchChain, isPending: switching, error: switchError } = useSwitchChain();
  const [mode, setMode] = useState<Mode>("deposit");
  const [amount, setAmount] = useState("");
  const [pendingLabel, setPendingLabel] = useState("");
  const [message, setMessage] = useState("");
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

  const act = (label: string, fn: "deposit" | "withdraw" | "redeem", value: bigint) => {
    if (!address || !VAULT_ADDRESS || !onSepolia) return;
    reset(); setMessage(""); setPendingLabel(label);
    if (fn === "deposit") writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: fn, args: [address], value });
    else writeContract({ address: VAULT_ADDRESS, abi: VAULT_ABI, functionName: fn, args: [value, address] });
  };
  const feeReserve = parseEther("0.001");
  const maxValue = mode === "deposit"
    ? ethBalance?.value === undefined ? undefined : ethBalance.value > feeReserve ? ethBalance.value - feeReserve : BigInt(0)
    : shares;
  const transactionError = writeError?.message.includes("insufficient funds")
    ? "Keep some Sepolia ETH aside for gas fees, in addition to the amount you deposit."
    : writeError ? `Could not submit ${pendingLabel.toLowerCase()}. Check the Sepolia network and try again.`
      : failed ? "The transaction reverted on Sepolia." : "";

  if (!VAULT_ADDRESS) return <main className={styles.page}><section className={styles.noticeCard}><h1>Deploy the ETH vault</h1><p>Set NEXT_PUBLIC_ETH_VAULT_ADDRESS to the newly deployed EtherVault address, then restart the frontend.</p></section></main>;
  return <main className={styles.page}>
    <header className={styles.topbar}><a className={styles.brand} href="#top"><span className={styles.brandMark}>Ξ</span> Sepolia ETH Vault</a><div className={styles.topbarActions}><span className={`${styles.networkPill} ${onSepolia ? styles.networkReady : styles.networkWarning}`}>{onSepolia ? "Sepolia testnet" : "Wrong network"}</span><ConnectButton /></div></header>
    {!onSepolia && isConnected && <section className={styles.networkBanner}><div><strong>Switch to Sepolia to use this vault.</strong></div><button className={styles.primaryButton} onClick={() => switchChain({ chainId: sepolia.id })} disabled={switching} type="button">{switching ? "Switching…" : "Switch network"}</button></section>}
    {switchError && <p className={styles.errorText}>Select Sepolia in your wallet.</p>}
    <section className={styles.hero} id="top"><div><p className={styles.eyebrow}>NATIVE ETH VAULT</p><h1>Deposit Sepolia ETH</h1><p className={styles.heroCopy}>Deposit ETH directly. No DAI and no token approval required. This prototype vault does not generate yield.</p></div></section>
    <div className={styles.dashboardGrid}><section className={styles.mainColumn}>
      <div className={styles.statsGrid}><article className={styles.statCard}><span className={styles.statLabel}>Vault assets</span><strong>{display(totalAssets)} <small>ETH</small></strong></article><article className={styles.statCard}><span className={styles.statLabel}>Your shares</span><strong>{display(shares)} <small>yvETH</small></strong></article></div>
      <section className={styles.panel}><div className={styles.panelHeading}><h2>Wallet</h2></div><div className={styles.detailRows}><div><span>Address</span><strong>{compact(address)}</strong></div><div><span>Sepolia ETH balance</span><strong>{display(ethBalance?.value)} ETH</strong></div></div>{!isConnected && <p className={styles.inlineHint}>Connect your wallet to see your balance.</p>}</section>
    </section><aside className={styles.actionCard}><div className={styles.actionHeading}><h2>Manage ETH</h2></div><div className={styles.modeSwitch}><button className={mode === "deposit" ? styles.modeActive : styles.modeButton} onClick={() => setMode("deposit")} type="button">Deposit</button><button className={mode === "withdraw" ? styles.modeActive : styles.modeButton} onClick={() => setMode("withdraw")} type="button">Withdraw</button></div>
      <label className={styles.amountLabel} htmlFor="vault-amount">Amount</label><div className={styles.amountInputWrap}><input id="vault-amount" inputMode="decimal" placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)} /><span>ETH</span></div>
      <div className={styles.balanceLine}><span>{mode === "deposit" ? "Wallet balance" : "Vault shares"}</span><span>{display(maxValue)} {mode === "deposit" ? "ETH" : "yvETH"} <button type="button" onClick={() => maxValue && setAmount(formatEther(maxValue))} disabled={!maxValue}>Max</button></span></div>
      {mode === "deposit" && <p className={styles.inlineHint}>Your wallet also needs a little ETH left to pay the network gas fee.</p>}
      {!isConnected && <p className={styles.inlineHint}>Connect your wallet to continue.</p>}
      <button className={styles.primaryButton} disabled={!isConnected || !onSepolia || !parsed || isPending || confirming} onClick={() => parsed && act(mode === "deposit" ? "Deposit" : "Withdrawal", mode, parsed)} type="button">{isPending ? "Confirm in wallet…" : confirming ? "Waiting for confirmation…" : mode === "deposit" ? "Deposit ETH" : "Withdraw ETH"}</button>
      {mode === "withdraw" && <button className={styles.secondaryAction} disabled={!isConnected || !onSepolia || !shares || shares === BigInt(0) || isPending || confirming} onClick={() => shares && act("Redeem", "redeem", shares)} type="button">Redeem all</button>}
      {isSuccess && <p className={styles.successState} role="status">{pendingLabel} confirmed.</p>}{transactionError && <p className={styles.errorState} role="alert">{transactionError}</p>}{hash && <a className={styles.txLink} href={`https://sepolia.etherscan.io/tx/${hash}`} target="_blank" rel="noreferrer">View transaction ↗</a>}
    </aside></div><footer className={styles.footer}><span>Sepolia testnet only</span><span>Asset: native ETH · No yield strategy</span></footer>
  </main>;
}
