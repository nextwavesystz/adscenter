export const LEGACY_REF_CAPTURE_KEY = 'adscenter_invited_by_v1';
export const REF_LOCK_KEY = 'adscenter_ref_lock_v1';
export const REF_LOCK_COOKIE = 'adscenter_ref_lock_v1';
export const NO_REF_SENTINEL = '__none__';

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365 * 2; // 2 years
const PHONE_LOCK_PEPPER = 'adscenter_reflock_v1:';

export function normalizeReferralCode(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
}

function isValidRefCode(code: string): boolean {
  return /^[a-z0-9_]{3,24}$/.test(code);
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  try {
    const encodedName = `${encodeURIComponent(name)}=`;
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(encodedName)) {
        return decodeURIComponent(trimmed.slice(encodedName.length));
      }
    }
  } catch {
    // Ignore cookie parse errors
  }
  return null;
}

function writeCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  try {
    const secureFlag =
      typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; max-age=${COOKIE_MAX_AGE_SECONDS}; path=/; SameSite=Lax${secureFlag}`;
  } catch {
    // Ignore cookie write errors
  }
}

function readRawLockedValue(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const fromLocal = window.localStorage.getItem(REF_LOCK_KEY);
    if (fromLocal) return fromLocal;
  } catch {
    // Ignore storage read errors
  }
  try {
    const fromCookie = readCookie(REF_LOCK_COOKIE);
    if (fromCookie) return fromCookie;
  } catch {
    // Ignore cookie read errors
  }
  try {
    const fromSession = window.sessionStorage.getItem(REF_LOCK_KEY);
    if (fromSession) return fromSession;
  } catch {
    // Ignore storage read errors
  }
  try {
    const legacy = window.localStorage.getItem(LEGACY_REF_CAPTURE_KEY);
    if (legacy) {
      const normalized = normalizeReferralCode(legacy);
      if (isValidRefCode(normalized)) return normalized;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeRawLockedValue(rawValue: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REF_LOCK_KEY, rawValue);
  } catch {
    // Ignore storage write errors
  }
  try {
    window.sessionStorage.setItem(REF_LOCK_KEY, rawValue);
  } catch {
    // Ignore storage write errors
  }
  try {
    writeCookie(REF_LOCK_COOKIE, rawValue);
  } catch {
    // Ignore cookie write errors
  }
  try {
    if (rawValue === NO_REF_SENTINEL) {
      window.localStorage.removeItem(LEGACY_REF_CAPTURE_KEY);
    } else if (isValidRefCode(rawValue)) {
      window.localStorage.setItem(LEGACY_REF_CAPTURE_KEY, rawValue);
    }
  } catch {
    // Ignore storage write errors
  }
}

export function isReferralLockSet(): boolean {
  const raw = readRawLockedValue();
  if (!raw) return false;
  if (raw === NO_REF_SENTINEL) return true;
  return isValidRefCode(normalizeReferralCode(raw));
}

export function readLockedReferralCode(): string {
  const raw = readRawLockedValue();
  if (!raw || raw === NO_REF_SENTINEL) return '';
  const clean = normalizeReferralCode(raw);
  return isValidRefCode(clean) ? clean : '';
}

function extractUrlReferralCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const queryRef = params.get('ref');
    const pathMatch = window.location.pathname.match(/\/ref\/([^/?#]+)/i);
    const rawRef = queryRef || (pathMatch ? pathMatch[1] : '');
    if (!rawRef) return '';
    const clean = normalizeReferralCode(rawRef);
    return isValidRefCode(clean) ? clean : '';
  } catch {
    return '';
  }
}

/**
 * First-click permanent referral lock across localStorage, sessionStorage, and cookie.
 * Once a referrer (or post-signup NO_REF_SENTINEL) is locked, subsequent link clicks
 * NEVER overwrite the original upliner.
 */
export function captureAndLockRef(): string {
  if (typeof window === 'undefined') return '';
  const existing = readRawLockedValue();
  if (existing) {
    if (existing === NO_REF_SENTINEL) {
      writeRawLockedValue(NO_REF_SENTINEL);
      return '';
    }
    const cleanExisting = normalizeReferralCode(existing);
    if (isValidRefCode(cleanExisting)) {
      writeRawLockedValue(cleanExisting);
      return cleanExisting;
    }
  }

  const fromUrl = extractUrlReferralCode();
  if (fromUrl) {
    writeRawLockedValue(fromUrl);
    return fromUrl;
  }
  return '';
}

export function lockReferrerIfUnlocked(code: string): void {
  if (isReferralLockSet()) return;
  const clean = normalizeReferralCode(code);
  if (isValidRefCode(clean)) {
    writeRawLockedValue(clean);
  }
}

export function lockNoReferrerIfUnlocked(): void {
  if (isReferralLockSet()) return;
  writeRawLockedValue(NO_REF_SENTINEL);
}

/**
 * Synchronizes the local browser lock strictly from an authoritative server lock
 * (e.g., phone_ref_locks doc or an Admin-reassigned member's profile).
 */
export function forceSyncServerReferralLock(sponsorCodeOrSentinel: string): void {
  if (sponsorCodeOrSentinel === NO_REF_SENTINEL || !sponsorCodeOrSentinel.trim()) {
    writeRawLockedValue(NO_REF_SENTINEL);
    return;
  }
  const clean = normalizeReferralCode(sponsorCodeOrSentinel);
  if (isValidRefCode(clean)) {
    writeRawLockedValue(clean);
  }
}

/**
 * Deterministic, irreversible SHA-256 hex digest of a normalized Tanzania phone number
 * used as the non-PII document ID in `phone_ref_locks`.
 */
export async function hashPhoneForRefLock(normalizedTzPhone: string): Promise<string | null> {
  const digits = normalizedTzPhone.replace(/\D/g, '');
  if (!/^255[67][0-9]{8}$/.test(digits)) return null;
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  try {
    const payload = new TextEncoder().encode(`${PHONE_LOCK_PEPPER}${digits}`);
    const digest = await crypto.subtle.digest('SHA-256', payload);
    const bytes = new Uint8Array(digest);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}
