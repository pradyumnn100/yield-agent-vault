"use client";

import { useEffect, useMemo, useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import {
  useAccount,
  useChainId,
  useReadContract,
  useWaitForTransactionReceipt,
  useWriteContract,
  useSwitchChain,
} from "wagmi";
import { sepolia } from "wagmi/chains";
import { formatUnits, parseUnits } from "viem";
import { DAI_ADDRESS, VAULT_ADDRESS } from "../lib/addresses";
import { DAI_ABI, VAULT_ABI } from "../lib/vaultAbi";
import styles from "../src/styles/Home.module.css";

type PageTab = "vault" | "portfolio";
type ActionMode = "deposit" | "withdraw";

function compactAddress(address?: string) {
  return address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "Not connected";
}

function getWalletErrorMessage(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : "";
  if (code === "4001" || code === "ACTION_REJECTED") return "You rejected the approval in your wallet. No transaction was sent.";
  if (code === "INSUFFICIENT_FUNDS") return "Your wallet does not have enough Sepolia ETH to pay the transaction fee.";
  if (code === "CALL_EXCEPTION" || code === "EXECUTION_REVERTED") return "The DAI contract rejected the approval. Check that the configured token address is the deployed DAI token.";
  return "The wallet could not submit the approval. Check that it is connected to Sepolia and try again.";
}

function formatted(value: bigint | undefined, decimals: number | undefined, digits = 4) {
  if (value === undefined || decimals === undefined) return "—";
  const [whole, fraction = ""] = formatUnits(value, decimals).split(".");
  const groupedWhole = BigInt(whole || "0").toLocaleString();
  const visibleFraction = fraction.slice(0, digits).replace(/0+$/, "");
  return visibleFraction ? `${groupedWhole}.${visibleFraction}` : groupedWhole;
}

export function VaultDashboard() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { switchChain, isPending: switchingChain, error: switchError } = useSwitchChain();
  const [pageTab, setPageTab] = useState<PageTab>("vault");
  const [actionMode, setActionMode] = useState<ActionMode>("deposit");
  const [amount, setAmount] = useState("");
  const [inputError, setInputError] = useState("");
  const [localMessage, setLocalMessage] = useState("");
  const [pendingLabel, setPendingLabel] = useState("");

  const configured = Boolean(VAULT_ADDRESS && DAI_ADDRESS);
  const onSepolia = chainId === sepolia.id;

  const { data: decimalsValue, error: decimalsError, refetch: refreshDecimals } = useReadContract({
    address: DAI_ADDRESS,
    abi: DAI_ABI,
    functionName: "decimals",
    query: { enabled: Boolean(DAI_ADDRESS) },
  });
  const decimals = decimalsValue === undefined ? undefined : Number(decimalsValue);

  const { data: totalAssets, refetch: refreshTotalAssets } = useReadContract({
    address: VAULT_ADDRESS,
    abi: VAULT_ABI,
    functionName: "totalAssets",
    query: { enabled: Boolean(VAULT_ADDRESS) },
  });
  const { data: activeStrategy, refetch: refreshStrategy } = useReadContract({
    address: VAULT_ADDRESS,
    abi: VAULT_ABI,
    functionName: "activeStrategy",
    query: { enabled: Boolean(VAULT_ADDRESS) },
  });
  const { data: userShares, refetch: refreshShares } = useReadContract({
    address: VAULT_ADDRESS,
    abi: VAULT_ABI,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(VAULT_ADDRESS && address) },
  });
  const { data: portfolioValue, refetch: refreshPortfolioValue } = useReadContract({
    address: VAULT_ADDRESS,
    abi: VAULT_ABI,
    functionName: "previewRedeem",
    args: userShares !== undefined ? [userShares] : undefined,
    query: { enabled: Boolean(VAULT_ADDRESS && userShares !== undefined) },
  });
  const { data: maxWithdraw, refetch: refreshMaxWithdraw } = useReadContract({
    address: VAULT_ADDRESS,
    abi: VAULT_ABI,
    functionName: "maxWithdraw",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(VAULT_ADDRESS && address) },
  });
  const { data: daiBalance, error: daiBalanceError, refetch: refreshDaiBalance } = useReadContract({
    address: DAI_ADDRESS,
    abi: DAI_ABI,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(DAI_ADDRESS && address) },
  });
  const { data: allowance, error: allowanceError, refetch: refreshAllowance } = useReadContract({
    address: DAI_ADDRESS,
    abi: DAI_ABI,
    functionName: "allowance",
    args: address && VAULT_ADDRESS ? [address, VAULT_ADDRESS] : undefined,
    query: { enabled: Boolean(DAI_ADDRESS && VAULT_ADDRESS && address) },
  });

  const { writeContract, data: transactionHash, error: writeError, isPending, reset } = useWriteContract();
  const {
    isLoading: confirming,
    isSuccess: transactionSucceeded,
    isError: transactionFailed,
  } = useWaitForTransactionReceipt({
    hash: transactionHash,
    query: { enabled: Boolean(transactionHash) },
  });

  const parsedAmount = useMemo(() => {
    if (decimals === undefined || !/^\d+(\.\d*)?$/.test(amount) || Number(amount) <= 0) return undefined;
    try {
      return parseUnits(amount, decimals);
    } catch {
      return undefined;
    }
  }, [amount, decimals]);

  const hasEnoughAllowance = parsedAmount !== undefined && allowance !== undefined && allowance >= parsedAmount;
  const tokenReadError = decimalsError || daiBalanceError || allowanceError;
  const tokenReadProblem = decimalsError
    ? "Could not read decimals() from the configured DAI contract. Check the Sepolia RPC and DAI address."
    : daiBalanceError
      ? "Could not read balanceOf() for your wallet. DAI approval can still be submitted, but deposits stay disabled until this read works."
      : allowanceError
        ? "Could not read allowance() for this vault. DAI approval can still be submitted; retry the allowance read before depositing."
        : undefined;

  useEffect(() => {
    if (!transactionSucceeded) return;
    void Promise.all([
      refreshDecimals(),
      refreshTotalAssets(),
      refreshStrategy(),
      refreshShares(),
      refreshPortfolioValue(),
      refreshMaxWithdraw(),
      refreshDaiBalance(),
      refreshAllowance(),
    ]);
  }, [
    transactionSucceeded,
    pendingLabel,
    refreshDecimals,
    refreshTotalAssets,
    refreshStrategy,
    refreshShares,
    refreshPortfolioValue,
    refreshMaxWithdraw,
    refreshDaiBalance,
    refreshAllowance,
  ]);

  const parseInput = (forApproval = false) => {
    if (decimalsError) {
      setInputError("DAI precision could not be read. Check the Sepolia RPC and configured DAI address.");
      return undefined;
    }
    if (decimals === undefined) {
      setInputError("Token precision is still loading. Try again in a moment.");
      return undefined;
    }
    if (!parsedAmount) {
      setInputError(`Enter an amount greater than zero with up to ${decimals} decimal places.`);
      return undefined;
    }
    if (!forApproval && actionMode === "deposit" && daiBalanceError) {
      setInputError("Your DAI balance could not be read. Refresh the token data before depositing.");
      return undefined;
    }
    if (!forApproval && actionMode === "deposit" && daiBalance !== undefined && parsedAmount > daiBalance) {
      setInputError("This is more than your wallet balance.");
      return undefined;
    }
    if (actionMode === "withdraw" && maxWithdraw !== undefined && parsedAmount > maxWithdraw) {
      setInputError("This is more than your available withdrawal amount.");
      return undefined;
    }
    setInputError("");
    return parsedAmount;
  };

  const sendAction = (label: string, action: Parameters<typeof writeContract>[0]) => {
    reset();
    setLocalMessage("");
    setPendingLabel(label);
    writeContract(action);
  };

  const approveAmount = () => {
    const value = parseInput(true);
    if (!value || !DAI_ADDRESS || !VAULT_ADDRESS || !onSepolia) return;
    sendAction("Approval", {
      address: DAI_ADDRESS,
      abi: DAI_ABI,
      functionName: "approve",
      args: [VAULT_ADDRESS, value],
    });
  };

  const depositAmount = () => {
    const value = parseInput();
    if (!value || !address || !VAULT_ADDRESS || !onSepolia) return;
    if (!hasEnoughAllowance) {
      setLocalMessage("Approve this amount before depositing.");
      return;
    }
    sendAction("Deposit", {
      address: VAULT_ADDRESS,
      abi: VAULT_ABI,
      functionName: "deposit",
      args: [value, address],
    });
  };

  const withdrawAmount = () => {
    const value = parseInput();
    if (!value || !address || !VAULT_ADDRESS || !onSepolia) return;
    sendAction("Withdrawal", {
      address: VAULT_ADDRESS,
      abi: VAULT_ABI,
      functionName: "withdraw",
      args: [value, address, address],
    });
  };

  const redeemAll = () => {
    if (!address || !VAULT_ADDRESS || !userShares || userShares === BigInt(0) || !onSepolia) return;
    sendAction("Redeem", {
      address: VAULT_ADDRESS,
      abi: VAULT_ABI,
      functionName: "redeem",
      args: [userShares, address, address],
    });
  };

  const refreshAll = () => {
    setLocalMessage("Refreshing vault data…");
    void Promise.all([
      refreshDecimals(),
      refreshTotalAssets(),
      refreshStrategy(),
      refreshShares(),
      refreshPortfolioValue(),
      refreshMaxWithdraw(),
      refreshDaiBalance(),
      refreshAllowance(),
    ]).then(() => setLocalMessage("Vault data is up to date."));
  };

  const setMaxAmount = () => {
    const value = actionMode === "deposit" ? daiBalance : maxWithdraw;
    if (value === undefined || decimals === undefined || value === BigInt(0)) return;
    setAmount(formatUnits(value, decimals));
    setInputError("");
  };

  const transactionMessage = writeError
    ? getWalletErrorMessage(writeError)
    : transactionFailed
      ? "The transaction failed on chain. Your wallet balance was not updated."
      : localMessage;

  if (!configured) {
    return (
      <main className={styles.page}>
        <header className={styles.topbar}>
          <span className={styles.brand}><span className={styles.brandMark}>Y</span> Yield Vault</span>
          <ConnectButton />
        </header>
        <section className={styles.noticeCard}>
          <h1>Connect the vault</h1>
          <p>Set <code>NEXT_PUBLIC_VAULT_ADDRESS</code> and <code>NEXT_PUBLIC_DAI_ADDRESS</code> in the frontend environment.</p>
        </section>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <header className={styles.topbar}>
        <a className={styles.brand} href="#top" aria-label="Yield Vault home">
          <span className={styles.brandMark}>Y</span> Yield Vault
        </a>
        <div className={styles.topbarActions}>
          <span className={`${styles.networkPill} ${onSepolia ? styles.networkReady : styles.networkWarning}`}>
            <span className={styles.statusDot} /> {onSepolia ? "Sepolia testnet" : "Wrong network"}
          </span>
          <ConnectButton />
        </div>
      </header>

      <section className={styles.hero} id="top">
        <div>
          <p className={styles.eyebrow}>TESTNET VAULT</p>
          <h1>Your stablecoin portfolio, at a glance.</h1>
          <p className={styles.heroCopy}>Deposit DAI, track your vault shares, and withdraw whenever you need.</p>
        </div>
        <button className={styles.secondaryButton} onClick={refreshAll} type="button">↻ Refresh</button>
      </section>

      {!onSepolia && isConnected && (
        <section className={styles.networkBanner} role="status">
          <div><strong>Switch to Sepolia to use this test vault.</strong><span>Wallet transactions are disabled on other networks.</span></div>
          <button className={styles.primaryButton} onClick={() => switchChain({ chainId: sepolia.id })} disabled={switchingChain} type="button">
            {switchingChain ? "Switching…" : "Switch network"}
          </button>
        </section>
      )}
      {switchError && <p className={styles.errorText}>Could not switch network. Select Sepolia in your wallet.</p>}

      <nav className={styles.tabs} aria-label="Dashboard sections">
        <button className={pageTab === "vault" ? styles.activeTab : styles.tab} onClick={() => setPageTab("vault")} type="button">Vault</button>
        <button className={pageTab === "portfolio" ? styles.activeTab : styles.tab} onClick={() => setPageTab("portfolio")} type="button">Portfolio</button>
      </nav>

      {pageTab === "vault" ? (
        <div className={styles.dashboardGrid}>
          <section className={styles.mainColumn}>
            <div className={styles.statsGrid}>
              <article className={styles.statCard}>
                <span className={styles.statLabel}>Total vault assets</span>
                <strong>{formatted(totalAssets, decimals)} <small>DAI</small></strong>
                <span className={styles.statHint}>Across the active strategy</span>
              </article>
              <article className={styles.statCard}>
                <span className={styles.statLabel}>Your portfolio</span>
                <strong>{formatted(portfolioValue, decimals)} <small>DAI</small></strong>
                <span className={styles.statHint}>Estimated redeem value</span>
              </article>
            </div>

            <section className={styles.panel}>
              <div className={styles.panelHeading}>
                <div><p className={styles.eyebrow}>YOUR POSITION</p><h2>Portfolio summary</h2></div>
                <span className={styles.assetBadge}>DAI</span>
              </div>
              <div className={styles.detailRows}>
                <div><span>Wallet</span><strong>{compactAddress(address)}</strong></div>
                <div><span>Wallet balance</span><strong>{formatted(daiBalance, decimals)} DAI</strong></div>
                <div><span>Vault shares</span><strong>{formatted(userShares, decimals)}</strong></div>
                <div><span>Active strategy</span><strong>{activeStrategy ? compactAddress(activeStrategy) : "Loading…"}</strong></div>
              </div>
              {!isConnected && <div className={styles.inlineHint}>Connect your wallet to see your personal balance and position.</div>}
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeading}>
                <div><p className={styles.eyebrow}>HOW IT WORKS</p><h2>Simple, transparent actions</h2></div>
              </div>
              <div className={styles.steps}>
                <div><span>1</span><p><strong>Approve</strong><small>Allow the vault to use the DAI amount you enter.</small></p></div>
                <div><span>2</span><p><strong>Deposit</strong><small>Receive vault shares representing your position.</small></p></div>
                <div><span>3</span><p><strong>Withdraw</strong><small>Withdraw an amount or redeem all your shares.</small></p></div>
              </div>
            </section>
          </section>

          <aside className={styles.actionCard}>
            <div className={styles.actionHeading}><div><p className={styles.eyebrow}>VAULT ACTIONS</p><h2>Manage DAI</h2></div></div>
            <div className={styles.modeSwitch} role="tablist" aria-label="Choose vault action">
              <button className={actionMode === "deposit" ? styles.modeActive : styles.modeButton} onClick={() => { setActionMode("deposit"); setInputError(""); }} type="button">Deposit</button>
              <button className={actionMode === "withdraw" ? styles.modeActive : styles.modeButton} onClick={() => { setActionMode("withdraw"); setInputError(""); }} type="button">Withdraw</button>
            </div>

            <label className={styles.amountLabel} htmlFor="vault-amount">{actionMode === "deposit" ? "You deposit" : "You withdraw"}</label>
            <div className={styles.amountInputWrap}>
              <input
                id="vault-amount"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={amount}
                onChange={(event) => { setAmount(event.target.value); setInputError(""); }}
                aria-invalid={Boolean(inputError)}
              />
              <span>DAI</span>
            </div>
            {decimals === undefined && !tokenReadError && DAI_ADDRESS && onSepolia && (
              <p className={styles.inlineHint} role="status">Loading DAI token data…</p>
            )}
            {tokenReadProblem && (
              <p className={styles.errorText} role="alert">{tokenReadProblem}</p>
            )}
            <div className={styles.balanceLine}>
              <span>{actionMode === "deposit" ? "Wallet balance" : "Available to withdraw"}</span>
              <span>{formatted(actionMode === "deposit" ? daiBalance : maxWithdraw, decimals)} DAI <button type="button" onClick={setMaxAmount} disabled={(actionMode === "deposit" ? daiBalance : maxWithdraw) === undefined}>Max</button></span>
            </div>

            {inputError && <p className={styles.errorText} role="alert">{inputError}</p>}
            {!isConnected && <div className={styles.inlineHint}>Connect a wallet to continue.</div>}
            {isConnected && !onSepolia && <div className={styles.inlineHint}>Switch your wallet to Sepolia before approving DAI.</div>}

            {actionMode === "deposit" ? (
              <div className={styles.buttonStack}>
                <button className={styles.primaryButton} onClick={approveAmount} disabled={!isConnected || !onSepolia || !parsedAmount || Boolean(decimalsError) || isPending || confirming} type="button">
                  {isPending && pendingLabel === "Approval" ? "Confirm in wallet…" : confirming && pendingLabel === "Approval" ? "Waiting for confirmation…" : "Approve DAI"}
                </button>
                <button className={styles.secondaryAction} onClick={depositAmount} disabled={!isConnected || !onSepolia || !parsedAmount || !hasEnoughAllowance || isPending || confirming} type="button">
                  {isPending && pendingLabel === "Deposit" ? "Depositing…" : "Deposit to vault"}
                </button>
                {parsedAmount !== undefined && allowance !== undefined && !hasEnoughAllowance && <p className={styles.inlineHint}>Approve this amount first. Approval is limited to the amount entered.</p>}
              </div>
            ) : (
              <div className={styles.buttonStack}>
                <button className={styles.primaryButton} onClick={withdrawAmount} disabled={!isConnected || !onSepolia || !parsedAmount || isPending || confirming} type="button">
                  {isPending && pendingLabel === "Withdrawal" ? "Withdrawing…" : "Withdraw amount"}
                </button>
                <button className={styles.secondaryAction} onClick={redeemAll} disabled={!isConnected || !onSepolia || !userShares || userShares === BigInt(0) || isPending || confirming} type="button">
                  {isPending && pendingLabel === "Redeem" ? "Redeeming…" : "Redeem all shares"}
                </button>
              </div>
            )}

            {(isPending || confirming) && <div className={styles.transactionState} role="status">{isPending ? "Confirm this transaction in your wallet…" : "Waiting for network confirmation…"}</div>}
            {transactionSucceeded && <div className={styles.successState} role="status">{localMessage || `${pendingLabel} confirmed.`}</div>}
            {(writeError || transactionFailed) && <div className={styles.errorState} role="alert">{transactionMessage}</div>}
            {localMessage && !transactionSucceeded && !writeError && !transactionFailed && !isPending && !confirming && (
              <div className={styles.inlineHint} role="status">{localMessage}</div>
            )}
            {transactionHash && <a className={styles.txLink} href={`https://sepolia.etherscan.io/tx/${transactionHash}`} target="_blank" rel="noreferrer">View transaction ↗</a>}
            <p className={styles.disclaimer}>Sepolia testnet only. Token balances and yield are test data.</p>
          </aside>
        </div>
      ) : (
        <section className={styles.portfolioPage}>
          <div className={styles.portfolioTitle}><div><p className={styles.eyebrow}>PORTFOLIO</p><h2>Your vault position</h2><p>Live balances read from your connected Sepolia wallet.</p></div><span className={styles.assetBadge}>DAI / Sepolia</span></div>
          <div className={styles.portfolioCards}>
            <article className={styles.portfolioCard}><span>Estimated portfolio value</span><strong>{formatted(portfolioValue, decimals)} <small>DAI</small></strong><p>Value returned by the vault&apos;s redeem preview.</p></article>
            <article className={styles.portfolioCard}><span>Vault shares</span><strong>{formatted(userShares, decimals)}</strong><p>Shares held by {compactAddress(address)}.</p></article>
            <article className={styles.portfolioCard}><span>Wallet balance</span><strong>{formatted(daiBalance, decimals)} <small>DAI</small></strong><p>Available for a new deposit.</p></article>
          </div>
          <div className={styles.portfolioActions}>
            <button className={styles.primaryButton} onClick={() => { setPageTab("vault"); setActionMode("deposit"); }} type="button">Deposit DAI</button>
            <button className={styles.secondaryAction} onClick={() => { setPageTab("vault"); setActionMode("withdraw"); }} type="button">Withdraw DAI</button>
          </div>
          {!isConnected && <div className={styles.inlineHint}>Connect a wallet to load your portfolio.</div>}
        </section>
      )}

      <footer className={styles.footer}>
        <span>Yield Vault prototype</span><span>Network: Sepolia · Asset: DAI · Yield data: simulated</span>
      </footer>
    </main>
  );
}
