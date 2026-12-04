import { useCallback, useEffect, useState } from 'react';
import type { PackageId } from '../constants/packages';

export interface AffiliateAccount {
  fullName: string;
  phone: string;
  packageId: PackageId;
  referralCode: string;
  invitedBy: string | null;
  activationStatus: 'unpaid' | 'pending_payment' | 'active';
  lastOrderId?: string;
  registeredAt: string;
}

const ACCOUNT_STORAGE_KEY = 'adscenter_affiliate_account_v1';
const REF_CAPTURE_KEY = 'adscenter_invited_by_v1';

function generateReferralCode(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const tail = digits.slice(-4) || Math.floor(1000 + Math.random() * 9000).toString();
  const suffix = Math.random().toString(36).slice(2, 4).toUpperCase();
  return `AC${tail}${suffix}`;
}

export function normalizeTzPhone(input: string): string | null {
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('00255')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('2550') && digits.length === 13) {
    digits = `255${digits.slice(4)}`;
  }
  if (digits.startsWith('255') && digits.length === 12 && (digits[3] === '6' || digits[3] === '7')) {
    return digits;
  }
  if (digits.startsWith('0') && digits.length === 10 && (digits[1] === '6' || digits[1] === '7')) {
    return `255${digits.slice(1)}`;
  }
  if ((digits.startsWith('6') || digits.startsWith('7')) && digits.length === 9) {
    return `255${digits}`;
  }
  return null;
}

function captureUrlRef(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const refParam = params.get('ref')?.trim();
    if (refParam && /^[A-Za-z0-9_-]{3,24}$/.test(refParam)) {
      window.localStorage.setItem(REF_CAPTURE_KEY, refParam.toUpperCase());
      return refParam.toUpperCase();
    }
    return window.localStorage.getItem(REF_CAPTURE_KEY);
  } catch {
    return null;
  }
}

function loadSavedAccount(): AffiliateAccount | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACCOUNT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AffiliateAccount>;
    if (!parsed.phone || !parsed.fullName || !parsed.packageId || !parsed.referralCode) {
      return null;
    }
    return {
      fullName: parsed.fullName,
      phone: parsed.phone,
      packageId: parsed.packageId,
      referralCode: parsed.referralCode,
      invitedBy: parsed.invitedBy ?? null,
      activationStatus: parsed.activationStatus ?? 'unpaid',
      lastOrderId: parsed.lastOrderId,
      registeredAt: parsed.registeredAt ?? new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function useAffiliateAccount() {
  const [account, setAccount] = useState<AffiliateAccount | null>(loadSavedAccount);
  const [capturedRef, setCapturedRef] = useState<string | null>(captureUrlRef);

  useEffect(() => {
    setCapturedRef(captureUrlRef());
  }, []);

  useEffect(() => {
    try {
      if (account) {
        window.localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(account));
      } else {
        window.localStorage.removeItem(ACCOUNT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [account]);

  const registerAccount = useCallback(
    (payload: {
      fullName: string;
      phone: string;
      packageId: PackageId;
      invitedBy?: string | null;
    }) => {
      const normalizedPhone = normalizeTzPhone(payload.phone) ?? payload.phone.trim();
      const next: AffiliateAccount = {
        fullName: payload.fullName.trim(),
        phone: normalizedPhone,
        packageId: payload.packageId,
        referralCode: account?.referralCode ?? generateReferralCode(normalizedPhone),
        invitedBy: payload.invitedBy?.trim().toUpperCase() || capturedRef || null,
        activationStatus: account?.activationStatus === 'active' ? 'active' : 'unpaid',
        lastOrderId: account?.lastOrderId,
        registeredAt: account?.registeredAt ?? new Date().toISOString(),
      };
      setAccount(next);
      return next;
    },
    [account, capturedRef],
  );

  const updatePackage = useCallback((packageId: PackageId) => {
    setAccount((prev) => (prev ? { ...prev, packageId } : prev));
  }, []);

  const markPaymentPending = useCallback((orderId: string) => {
    setAccount((prev) =>
      prev ? { ...prev, activationStatus: 'pending_payment', lastOrderId: orderId } : prev,
    );
  }, []);

  const markActivated = useCallback(() => {
    setAccount((prev) => (prev ? { ...prev, activationStatus: 'active' } : prev));
  }, []);

  const clearAccount = useCallback(() => {
    setAccount(null);
  }, []);

  return {
    account,
    capturedRef,
    registerAccount,
    updatePackage,
    markPaymentPending,
    markActivated,
    clearAccount,
  };
}
