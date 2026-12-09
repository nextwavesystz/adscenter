export interface WithdrawFeeTier {
  minAmount: number;
  maxAmount: number | null;
  feeTsh: number;
  label: string;
}

export const WITHDRAW_FEE_TIERS: WithdrawFeeTier[] = [
  { minAmount: 20_000, maxAmount: 49_999, feeTsh: 3_000, label: '20,000 – 49,999' },
  { minAmount: 50_000, maxAmount: 99_999, feeTsh: 5_000, label: '50,000 – 99,999' },
  { minAmount: 100_000, maxAmount: 249_999, feeTsh: 8_000, label: '100,000 – 249,999' },
  { minAmount: 250_000, maxAmount: 499_999, feeTsh: 15_000, label: '250,000 – 499,999' },
  { minAmount: 500_000, maxAmount: 999_999, feeTsh: 25_000, label: '500,000 – 999,999' },
  { minAmount: 1_000_000, maxAmount: 2_499_999, feeTsh: 40_000, label: '1,000,000 – 2,499,999' },
  { minAmount: 2_500_000, maxAmount: 4_999_999, feeTsh: 70_000, label: '2,500,000 – 4,999,999' },
  { minAmount: 5_000_000, maxAmount: null, feeTsh: 100_000, label: '5,000,000+' },
];

export function calculateWithdrawFee(amountTsh: number): number {
  const safe = Math.round(amountTsh);
  if (!Number.isFinite(safe) || safe <= 0) return 0;
  if (safe < 50_000) return 3_000;
  if (safe < 100_000) return 5_000;
  if (safe < 250_000) return 8_000;
  if (safe < 500_000) return 15_000;
  if (safe < 1_000_000) return 25_000;
  if (safe < 2_500_000) return 40_000;
  if (safe < 5_000_000) return 70_000;
  return 100_000;
}

export function getWithdrawBreakdown(
  grossAmount: number,
  storedFee?: number,
): { grossAmount: number; feeAmount: number; netAmount: number } {
  const gross = Math.max(0, Math.round(grossAmount));
  const feeAmount =
    typeof storedFee === 'number' && Number.isFinite(storedFee) && storedFee >= 0
      ? Math.round(storedFee)
      : calculateWithdrawFee(gross);
  const netAmount = Math.max(0, gross - feeAmount);
  return { grossAmount: gross, feeAmount, netAmount };
}
