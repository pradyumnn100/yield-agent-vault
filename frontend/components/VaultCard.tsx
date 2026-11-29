"use client";

import { useEffect, useState } from "react";
import { useAccount, useChainId, useReadContract, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { sepolia } from "wagmi/chains";
import { parseUnits, formatUnits } from "viem";
import { VAULT_ABI, DAI_ABI } from "../lib/vaultAbi";
import { VAULT_ADDRESS, DAI_ADDRESS } from "../lib/addresses";

export function VaultCard() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const [amount, setAmount] = useState("");
  const [inputError, setInputError] = useState("");

  const { data: totalAssets, refetch: refetchTotalAssets } = useReadContract({
    address: VAULT_ADDRESS,
    abi: VAULT_ABI,
    functionName: "totalAssets",
    query: { enabled: Boolean(VAULT_ADDRESS) },
  });

  const { data: activeStrategy } = useReadContract({
    address: VAULT_ADDRESS,
    abi: VAULT_ABI,
    functionName: "activeStrategy",
    query: { enabled: Boolean(VAULT_ADDRESS) },
  });

  const { data: userShares, refetch: refetchUserShares } = useReadContract({
    address: VAULT_ADDRESS,
    abi: VAULT_ABI,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(address && VAULT_ADDRESS) },
  });

  const { data: daiBalance, refetch: refetchDaiBalance } = useReadContract({
    address: DAI_ADDRESS,
    abi: DAI_ABI,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(address && DAI_ADDRESS) },
  });

  const { writeContract: approve, data: approveHash, error: approveError } = useWriteContract();
  const { writeContract: deposit, data: depositHash, error: depositError } = useWriteContract();
  const { writeContract: redeem, data: redeemHash, error: redeemError } = useWriteContract();

  const { isLoading: approving, isError: approvalFailed, isSuccess: approvalComplete } = useWaitForTransactionReceipt({ hash: approveHash });
  const { isLoading: depositing, isError: depositFailed, isSuccess: depositComplete } = useWaitForTransactionReceipt({
    hash: depositHash,
    query: { enabled: !!depositHash },
  });
  const { isLoading: redeeming, isError: redeemFailed, isSuccess: redeemComplete } = useWaitForTransactionReceipt({ hash: redeemHash });

  useEffect(() => {
    if (approvalComplete || depositComplete || redeemComplete) {
      void refetchTotalAssets();
      void refetchUserShares();
      void refetchDaiBalance();
    }
  }, [approvalComplete, depositComplete, redeemComplete, refetchTotalAssets, refetchUserShares, refetchDaiBalance]);

  const parseAmount = () => {
    if (!/^\d+(\.\d{0,18})?$/.test(amount) || Number(amount) <= 0) {
      setInputError("Enter a positive amount with up to 18 decimal places.");
      return undefined;
    }
    try {
      const parsed = parseUnits(amount, 18);
      setInputError("");
      return parsed;
    } catch {
      setInputError("Amount is too large to represent.");
      return undefined;
    }
  };

  const handleApproveAndDeposit = () => {
    if (!address || !DAI_ADDRESS || !VAULT_ADDRESS) return;
    const parsed = parseAmount();
    if (parsed === undefined) return;
    approve({
      address: DAI_ADDRESS,
      abi: DAI_ABI,
      functionName: "approve",
      args: [VAULT_ADDRESS, parsed],
    });
  };

  const handleDeposit = () => {
    if (!address || !VAULT_ADDRESS) return;
    const parsed = parseAmount();
    if (parsed === undefined) return;
    deposit({
      address: VAULT_ADDRESS,
      abi: VAULT_ABI,
      functionName: "deposit",
      args: [parsed, address],
    });
  };

  const handleWithdrawAll = () => {
    if (!address || !VAULT_ADDRESS || !userShares) return;
    redeem({
      address: VAULT_ADDRESS,
      abi: VAULT_ABI,
      functionName: "redeem",
      args: [userShares, address, address],
    });
  };

  if (!isConnected) {
    return <p>Connect your wallet to view the vault.</p>;
  }

  if (!VAULT_ADDRESS || !DAI_ADDRESS) {
    return <p>Vault addresses are not configured. Set NEXT_PUBLIC_VAULT_ADDRESS and NEXT_PUBLIC_DAI_ADDRESS.</p>;
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: 24, border: "1px solid #333", borderRadius: 12 }}>
      <h2>Yield Vault</h2>
      {chainId !== sepolia.id && <p role="alert">Switch your wallet to Sepolia before using this testnet vault.</p>}
      <p>Total assets in vault: {totalAssets !== undefined ? formatUnits(totalAssets, 18) : "..."} DAI</p>
      <p>Active strategy: {activeStrategy ?? "..."}</p>
      <p>Your DAI balance: {daiBalance !== undefined ? formatUnits(daiBalance, 18) : "..."}</p>
      <p>Your vault shares: {userShares ? formatUnits(userShares, 18) : "0"}</p>

      <input
        type="number"
        min="0"
        step="any"
        placeholder="Amount in DAI"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        style={{ width: "100%", padding: 8, marginBottom: 8 }}
      />
      {inputError && <p role="alert">{inputError}</p>}
      {(approveError || depositError || redeemError || approvalFailed || depositFailed || redeemFailed) && (
        <p role="alert">A transaction failed. Check your wallet and network, then try again.</p>
      )}
      {approvalComplete && <p>Approval confirmed.</p>}
      {depositComplete && <p>Deposit confirmed.</p>}
      {redeemComplete && <p>Withdrawal confirmed.</p>}

      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={handleApproveAndDeposit} disabled={approving || chainId !== sepolia.id}>
          {approving ? "Approving..." : "1. Approve"}
        </button>
        <button onClick={handleDeposit} disabled={depositing || chainId !== sepolia.id}>
          {depositing ? "Depositing..." : "2. Deposit"}
        </button>
        <button onClick={handleWithdrawAll} disabled={redeeming || chainId !== sepolia.id}>
          {redeeming ? "Withdrawing..." : "Withdraw All"}
        </button>
      </div>
    </div>
  );
}
