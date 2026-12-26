import { useCallback, useEffect, useState } from 'react';
import { getPayoutWithFeeOnTop } from '../constants/withdrawFees';

export interface WithdrawRecord {
  id: string;
  amount: number;
  fee?: number;
  netAmount?: number;
  payoutSource?: 'referral' | 'video_special';
  date: string;
  status: 'pending' | 'approved' | 'cancelled';
}

interface WalletState {
  profit: number;
  balance: number;
  watchedIds: number[];
  withdrawHistory: WithdrawRecord[];
}

const STORAGE_KEY = 'adscenter_wallet_v2';

const INITIAL_STATE: WalletState = {
  profit: 0,
  balance: 0,
  watchedIds: [],
  withdrawHistory: [],
};

function loadWallet(): WalletState {
  if (typeof window === 'undefined') return INITIAL_STATE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(INITIAL_STATE));
      return INITIAL_STATE;
    }
    const parsed = JSON.parse(raw) as Partial<WalletState>;
    return {
      profit: typeof parsed.profit === 'number' && parsed.profit >= 0 ? parsed.profit : 0,
      balance: typeof parsed.balance === 'number' && parsed.balance >= 0 ? parsed.balance : 0,
      watchedIds: Array.isArray(parsed.watchedIds) ? parsed.watchedIds : [],
      withdrawHistory: Array.isArray(parsed.withdrawHistory) ? parsed.withdrawHistory : [],
    };
  } catch {
    return INITIAL_STATE;
  }
}

export function useWallet() {
  const [wallet, setWallet] = useState<WalletState>(loadWallet);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(wallet));
    } catch {
      // Ignore storage quota errors
    }
  }, [wallet]);

  const creditReward = useCallback((videoId: number, amount: number) => {
    setWallet((prev) => ({
      ...prev,
      profit: prev.profit + amount,
      balance: prev.balance + amount,
      watchedIds: prev.watchedIds.includes(videoId)
        ? prev.watchedIds
        : [...prev.watchedIds, videoId],
    }));
  }, []);

  const recordWithdrawAttempt = useCallback((requestedPayout: number) => {
    if (!requestedPayout || requestedPayout <= 0) return;
    const { payoutAmount, feeAmount, totalDeducted } = getPayoutWithFeeOnTop(requestedPayout);
    const txId = `AC${Date.now().toString().slice(-8)}`;
    const record: WithdrawRecord = {
      id: txId,
      amount: totalDeducted,
      fee: feeAmount,
      netAmount: payoutAmount,
      date: new Date().toISOString(),
      status: 'pending',
    };
    setWallet((prev) => ({
      ...prev,
      balance: Math.max(0, prev.balance - totalDeducted),
      withdrawHistory: [record, ...prev.withdrawHistory],
    }));
  }, []);

  return {
    profit: wallet.profit,
    balance: wallet.balance,
    watchedIds: wallet.watchedIds,
    withdrawHistory: wallet.withdrawHistory,
    creditReward,
    recordWithdrawAttempt,
  };
}
