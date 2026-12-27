import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type Timestamp,
} from 'firebase/firestore';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MIN_WITHDRAW_TSH } from '../constants/config';
import { getPayoutWithFeeOnTop, getWithdrawBreakdown } from '../constants/withdrawFees';
import {
  canUpgradePackage,
  PACKAGE_COMMISSIONS,
  type PackageId,
} from '../constants/packages';
import type { WithdrawRecord } from './useWallet';
import { normalizeTzPhone } from './useWalletAffiliate';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isFirestoreQuotaError,
  isFirestoreUnavailableError,
  OperationType,
} from '../lib/firebase';
import {
  captureAndLockRef,
  forceSyncServerReferralLock,
  hashPhoneForRefLock,
  lockNoReferrerIfUnlocked,
  lockReferrerIfUnlocked,
  NO_REF_SENTINEL,
} from '../utils/referralLock';
import {
  fetchDbBackendMode,
  getLastConfirmedDbBackendMode,
  neonMemberActivate,
  neonMemberBootstrap,
  neonMemberClaimCommission,
  neonMemberGetProfile,
  neonMemberPatchProfile,
  neonMemberVideoReward,
  neonMemberWithdraw,
  type DbBackendMode,
} from '../lib/neonClient';

export interface MemberProfile {
  uid: string;
  username: string;
  email?: string;
  fullName: string;
  phone: string;
  packageId: PackageId;
  activationStatus: 'unpaid' | 'pending_payment' | 'active';
  lastOrderId?: string;
  invitedByCode?: string;
  commissionEarned: number;
  lastClaimedCommissionId?: string;
  profit: number;
  balance: number;
  watchedIds: number[];
  videoWithdrawAllowed?: boolean;
  activatedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CommissionRecord {
  id: string;
  recipientUid: string;
  buyerUid: string;
  buyerUsername: string;
  packageId: PackageId;
  level: 1 | 2 | 3;
  amount: number;
  orderId: string;
  status: 'earned' | 'claimed';
  createdAt: string;
}

export interface TeamMemberRecord {
  uid: string;
  username: string;
  fullName: string;
  phone: string;
  email: string;
  packageId: PackageId;
  activationStatus: 'unpaid' | 'pending_payment' | 'active';
  level: 1 | 2 | 3;
  invitedByCode?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface TodayTeamNotification {
  id: string;
  member: TeamMemberRecord;
  kind: 'activated_today' | 'joined_today';
  eventIso: string;
  commissionAmount: number;
}

export function getEatDateKey(input: string | Date = new Date()): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Dar_es_Salaam',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function buildTodayTeamNotifications(
  teamMembers: TeamMemberRecord[],
  commissions: CommissionRecord[],
  todayEatKey: string = getEatDateKey(),
): TodayTeamNotification[] {
  const commissionByBuyer = new Map<string, CommissionRecord>();
  for (const c of commissions) {
    if (getEatDateKey(c.createdAt) === todayEatKey && !commissionByBuyer.has(c.buyerUid)) {
      commissionByBuyer.set(c.buyerUid, c);
    }
  }

  const items: TodayTeamNotification[] = [];
  for (const member of teamMembers) {
    const joinedToday = getEatDateKey(member.createdAt) === todayEatKey;
    const updatedToday = member.updatedAt ? getEatDateKey(member.updatedAt) === todayEatKey : false;
    const commToday = commissionByBuyer.get(member.uid);
    const activeToday =
      member.activationStatus === 'active' && (updatedToday || joinedToday || Boolean(commToday));

    if (!joinedToday && !activeToday) continue;

    const schedule = PACKAGE_COMMISSIONS[member.packageId];
    const levelCommission =
      member.level === 1 ? schedule.level1 : member.level === 2 ? schedule.level2 : schedule.level3;

    const eventIso =
      activeToday && commToday?.createdAt
        ? commToday.createdAt
        : activeToday && member.updatedAt
          ? member.updatedAt
          : member.createdAt;

    items.push({
      id: `${member.level}-${member.uid}`,
      member,
      kind: member.activationStatus === 'active' ? 'activated_today' : 'joined_today',
      eventIso,
      commissionAmount: member.activationStatus === 'active' ? levelCommission : 0,
    });
  }

  return items.sort(
    (a, b) => new Date(b.eventIso).getTime() - new Date(a.eventIso).getTime(),
  );
}

export function formatMemberReferralLink(username: string): string {
  const clean = normalizeUsername(username);
  if (typeof window !== 'undefined') {
    const { origin, hostname } = window.location;
    if (
      /^https?:\/\//i.test(origin) &&
      !hostname.includes('localhost') &&
      !hostname.includes('127.0.0.1') &&
      !hostname.includes('run.app')
    ) {
      return `${origin.replace(/\/+$/, '')}/ref/${clean}`;
    }
  }
  return `https://adscentertz.site/ref/${clean}`;
}

const LOCAL_WALLET_KEY = 'adscenter_wallet_v2';
export const SESSION_HINT_KEY = 'adscenter_has_session_v1';
const LAST_KNOWN_USERNAME_KEY = 'adscenter_last_username_v1';
const PHONE_LOCK_SYNCED_PREFIX = 'adscenter:phone_lock_synced_v1:';

export class DuplicateAccountError extends Error {
  readonly kind: 'phone' | 'username';
  readonly existingUsername?: string;

  constructor(kind: 'phone' | 'username', existingUsername?: string, customMessage?: string) {
    const cleanUser = existingUsername ? normalizeUsername(existingUsername) : '';
    const defaultMsg =
      kind === 'phone'
        ? cleanUser
          ? `Namba hii tayari imesajiliwa na akaunti @${cleanUser}. Huwezi kufungua akaunti nyingine kwa namba ileile — weka neno la siri kuingia kwenye akaunti yako.`
          : 'Namba hii tayari imesajiliwa na akaunti nyingine. Huwezi kufungua akaunti mbili kwa namba ileile — ingia kwenye akaunti yako ya kwanza.'
        : cleanUser
          ? `Username @${cleanUser} tayari imesajiliwa. Tumekupeleka kwenye ukurasa wa Ingia (Login) — weka neno la siri kuingia.`
          : 'Username hii tayari inatumika. Ingia kwenye akaunti yako au chagua nyingine.';
    super(customMessage || defaultMsg);
    this.name = 'DuplicateAccountError';
    this.kind = kind;
    this.existingUsername = cleanUser || undefined;
  }
}

export function readLastKnownUsername(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(LAST_KNOWN_USERNAME_KEY);
    if (!raw) return '';
    const clean = normalizeUsername(raw);
    return clean.length >= 3 && clean.length <= 24 ? clean : '';
  } catch {
    return '';
  }
}

export function saveLastKnownUsername(username: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = normalizeUsername(username);
    if (clean.length >= 3 && clean.length <= 24) {
      window.localStorage.setItem(LAST_KNOWN_USERNAME_KEY, clean);
    }
  } catch {
    // Ignore storage errors
  }
}

interface GuestWalletState {
  profit: number;
  balance: number;
  watchedIds: number[];
  withdrawHistory: WithdrawRecord[];
}

const INITIAL_GUEST_WALLET: GuestWalletState = {
  profit: 0,
  balance: 0,
  watchedIds: [],
  withdrawHistory: [],
};

function loadGuestWallet(): GuestWalletState {
  if (typeof window === 'undefined') return INITIAL_GUEST_WALLET;
  try {
    const raw = window.localStorage.getItem(LOCAL_WALLET_KEY);
    if (!raw) return INITIAL_GUEST_WALLET;
    const parsed = JSON.parse(raw) as Partial<GuestWalletState>;
    return {
      profit: typeof parsed.profit === 'number' && parsed.profit >= 0 ? parsed.profit : 0,
      balance: typeof parsed.balance === 'number' && parsed.balance >= 0 ? parsed.balance : 0,
      watchedIds: Array.isArray(parsed.watchedIds) ? parsed.watchedIds : [],
      withdrawHistory: Array.isArray(parsed.withdrawHistory) ? parsed.withdrawHistory : [],
    };
  } catch {
    return INITIAL_GUEST_WALLET;
  }
}

export function normalizeUsername(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
}

function captureUrlRef(): string {
  return captureAndLockRef();
}

function identifierToAuthEmail(identifier: string): string {
  const trimmed = identifier.trim().toLowerCase();
  if (trimmed.includes('@')) {
    return trimmed;
  }
  const clean = normalizeUsername(trimmed);
  return `${clean}@member.adscenter.local`;
}

export function mapAuthErrorToSwahili(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/email-already-in-use':
      return 'Username hii tayari ilishatumika. Chagua username nyingine mpya au ingia kwenye tab ya Ingia (Login).';
    case 'auth/invalid-email':
      return 'Username au barua pepe si sahihi. Tumia herufi na namba bila alama za ajabu.';
    case 'auth/weak-password':
      return 'Neno la siri linapaswa kuwa na angalau herufi au namba 6.';
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'Username au neno la siri si sahihi. Hakikisha umeandika kwa usahihi.';
    case 'auth/too-many-requests':
      return 'Umejaribu mara nyingi kwa muda mfupi. Tafadhali subiri dakika chache kisha ujaribu tena.';
    case 'auth/popup-closed-by-user':
      return 'Dirisha la kuingia na Google lilifungwa kabla ya kukamilika.';
    case 'auth/popup-blocked':
      return 'Kivinjari kimezuia dirisha la Google. Ruhusu pop-ups kisha ujaribu tena.';
    case 'auth/operation-not-allowed':
      return 'Ingia na Google iko tayari kutumika sasa hivi. Ili kutumia Username & Password, washa Email/Password kwenye Firebase Console ya mradi huu.';
    case 'auth/network-request-failed':
    case 'unavailable':
      return 'Mtandao haupatikani kwa muda. Hakikisha intaneti iko sawa kisha jaribu tena.';
    default:
      return 'Imeshindwa kukamilisha hatua ya akaunti. Tafadhali jaribu tena.';
  }
}

function raceWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      () => {
        window.clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

function timestampToIso(value: unknown): string {
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as Timestamp).toDate === 'function'
  ) {
    return (value as Timestamp).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function mapUserDocToProfile(uid: string, data: Record<string, unknown>): MemberProfile {
  return {
    uid: String(data.uid ?? uid),
    username: String(data.username ?? ''),
    email: typeof data.email === 'string' ? data.email : undefined,
    fullName: String(data.fullName ?? ''),
    phone: String(data.phone ?? ''),
    packageId: (data.packageId as PackageId) ?? 'starter',
    activationStatus: (data.activationStatus as MemberProfile['activationStatus']) ?? 'unpaid',
    lastOrderId: typeof data.lastOrderId === 'string' ? data.lastOrderId : undefined,
    invitedByCode: typeof data.invitedByCode === 'string' ? data.invitedByCode : undefined,
    commissionEarned: typeof data.commissionEarned === 'number' ? data.commissionEarned : 0,
    lastClaimedCommissionId:
      typeof data.lastClaimedCommissionId === 'string' ? data.lastClaimedCommissionId : undefined,
    profit: typeof data.profit === 'number' && data.profit >= 0 ? data.profit : 0,
    balance: Math.min(
      typeof data.balance === 'number' && data.balance >= 0 ? data.balance : 0,
      typeof data.profit === 'number' && data.profit >= 0 ? data.profit : 0,
    ),
    watchedIds: Array.isArray(data.watchedIds)
      ? data.watchedIds.filter((id): id is number => typeof id === 'number')
      : [],
    videoWithdrawAllowed: data.videoWithdrawAllowed === true,
    activatedAt: data.activatedAt ? timestampToIso(data.activatedAt) : undefined,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt ?? data.createdAt),
  };
}

const OWNER_ADMIN_EMAIL = 'nextwavestore322@gmail.com';
const MEMBER_AUX_CACHE_PREFIX = 'adscenter:member_aux_v3:';
const LEGACY_MEMBER_AUX_CACHE_PREFIX = 'adscenter:member_aux_v2:';
const MEMBER_AUX_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MEMBER_PAGINATION_PAGE_SIZE = 200;
const MEMBER_PAGINATION_MAX_PAGES = 50; // Up to 10,000 docs per query without hard-capping big affiliates

async function fetchAllPaginatedDocs(
  buildQuery: (cursor?: QueryDocumentSnapshot<DocumentData>) => Query<DocumentData>,
  pageSize = MEMBER_PAGINATION_PAGE_SIZE,
  maxPages = MEMBER_PAGINATION_MAX_PAGES,
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const allDocs: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const snap = await getDocs(buildQuery(cursor));
    allDocs.push(...snap.docs);
    if (snap.docs.length < pageSize) break;
    cursor = snap.docs[snap.docs.length - 1];
  }
  return allDocs;
}

interface MemberAuxCachePayload {
  cachedAt: number;
  withdrawals?: WithdrawRecord[];
  commissions?: CommissionRecord[];
  l1?: TeamMemberRecord[];
  l2?: TeamMemberRecord[];
  l3?: TeamMemberRecord[];
}

function readMemberAuxCache(uid: string): MemberAuxCachePayload | null {
  try {
    const raw = window.localStorage.getItem(`${MEMBER_AUX_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MemberAuxCachePayload;
    if (!parsed || typeof parsed.cachedAt !== 'number') return null;
    if (Date.now() - parsed.cachedAt > MEMBER_AUX_CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeMemberAuxCache(uid: string, patch: Partial<MemberAuxCachePayload>): void {
  try {
    window.localStorage.removeItem(`${LEGACY_MEMBER_AUX_CACHE_PREFIX}${uid}`);
    const existing = readMemberAuxCache(uid);
    const next: MemberAuxCachePayload = {
      ...(existing ?? {}),
      ...patch,
      cachedAt: Date.now(),
    };
    window.localStorage.setItem(`${MEMBER_AUX_CACHE_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

function clearMemberAuxCache(uid: string): void {
  try {
    window.localStorage.removeItem(`${LEGACY_MEMBER_AUX_CACHE_PREFIX}${uid}`);
    window.localStorage.removeItem(`${MEMBER_AUX_CACHE_PREFIX}${uid}`);
  } catch {
    // Ignore storage errors
  }
}

export function useMemberSession(options?: {
  enabled?: boolean;
  liveTeamSync?: boolean;
  impersonateUid?: string | null;
  impersonateVerified?: boolean;
}) {
  const enabled = options?.enabled !== false;
  const liveTeamSync = options?.liveTeamSync === true;
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [profile, setProfile] = useState<MemberProfile | null>(null);
  const [memberWithdrawals, setMemberWithdrawals] = useState<WithdrawRecord[]>([]);
  const [withdrawalsLoaded, setWithdrawalsLoaded] = useState(false);
  const [commissions, setCommissions] = useState<CommissionRecord[]>([]);
  const [teamByLevel, setTeamByLevel] = useState<{
    l1: TeamMemberRecord[];
    l2: TeamMemberRecord[];
    l3: TeamMemberRecord[];
  }>({ l1: [], l2: [], l3: [] });
  const [capturedRef, setCapturedRef] = useState<string>(captureUrlRef);
  const [guestWallet, setGuestWallet] = useState<GuestWalletState>(loadGuestWallet);
  const claimingIdsRef = useRef<Set<string>>(new Set());
  const teamLoadedForUidRef = useRef<string | null>(null);
  const lastTeamTabFetchAtRef = useRef<number>(0);
  const lastCommissionSumRef = useRef<number | null>(null);
  const creatingProfileRef = useRef(false);
  const firebaseUid = firebaseUser?.uid ?? null;
  const isImpersonating = Boolean(
    options?.impersonateVerified &&
      options?.impersonateUid &&
      firebaseUser?.email?.toLowerCase() === OWNER_ADMIN_EMAIL &&
      firebaseUser.emailVerified !== false,
  );
  const effectiveUid = isImpersonating ? options!.impersonateUid! : firebaseUid;
  const [dbMode, setDbMode] = useState<DbBackendMode>(
    () => getLastConfirmedDbBackendMode() ?? 'firestore',
  );
  const [dbModeChecked, setDbModeChecked] = useState(false);

  useEffect(() => {
    let active = true;
    const safetyTimer = window.setTimeout(() => {
      if (active) setDbModeChecked(true);
    }, 3000);
    void fetchDbBackendMode(true)
      .then((mode) => {
        if (!active) return;
        window.clearTimeout(safetyTimer);
        setDbMode(mode);
        if (mode === 'neon') {
          setQuotaExceeded(false);
        }
        setDbModeChecked(true);
      })
      .catch(() => {
        if (!active) return;
        window.clearTimeout(safetyTimer);
        setDbModeChecked(true);
      });
    return () => {
      active = false;
      window.clearTimeout(safetyTimer);
    };
  }, [firebaseUid]);

  useEffect(() => {
    setCapturedRef(captureUrlRef());
  }, []);

  // Persist guest wallet when signed out
  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_WALLET_KEY, JSON.stringify(guestWallet));
    } catch {
      // Ignore storage quota errors
    }
  }, [guestWallet]);

  // Listen to Firebase Auth state (and finish any pending redirect flow cleanly)
  useEffect(() => {
    void getRedirectResult(auth).catch(() => {});
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      try {
        if (user) {
          window.localStorage.setItem(SESSION_HINT_KEY, '1');
        } else {
          window.localStorage.removeItem(SESSION_HINT_KEY);
        }
      } catch {
        // Ignore storage errors
      }
      if (!user) {
        setProfile(null);
        setMemberWithdrawals([]);
        setWithdrawalsLoaded(false);
        setCommissions([]);
        setTeamByLevel({ l1: [], l2: [], l3: [] });
        setQuotaExceeded(false);
        teamLoadedForUidRef.current = null;
        lastTeamTabFetchAtRef.current = 0;
        claimingIdsRef.current.clear();
        setProfileLoading(false);
      } else {
        setProfileLoading(true);
      }
    });
    return unsub;
  }, []);

  const fetchWithdrawals = useCallback(async (uid: string) => {
    const withdrawalsPath = `users/${uid}/withdrawals`;
    try {
      const wdDocs = await fetchAllPaginatedDocs((cursor) =>
        cursor
          ? query(
              collection(db, 'users', uid, 'withdrawals'),
              where('userId', '==', uid),
              limit(MEMBER_PAGINATION_PAGE_SIZE),
              startAfter(cursor),
            )
          : query(
              collection(db, 'users', uid, 'withdrawals'),
              where('userId', '==', uid),
              limit(MEMBER_PAGINATION_PAGE_SIZE),
            ),
      );
      const items: WithdrawRecord[] = wdDocs.map((docSnap) => {
        const d = docSnap.data();
        const rawAmount = typeof d.amount === 'number' ? d.amount : 0;
        const storedFee = typeof d.fee === 'number' ? d.fee : undefined;
        const storedNet = typeof d.netAmount === 'number' ? d.netAmount : undefined;
        const { feeAmount, netAmount } = getWithdrawBreakdown(rawAmount, storedFee, storedNet);
        return {
          id: String(d.id ?? docSnap.id),
          amount: rawAmount,
          fee: feeAmount,
          netAmount,
          payoutSource: d.payoutSource === 'video_special' ? 'video_special' : 'referral',
          date: timestampToIso(d.createdAt),
          status:
            d.status === 'approved'
              ? 'approved'
              : d.status === 'cancelled'
                ? 'cancelled'
                : 'pending',
        };
      });
      items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      setMemberWithdrawals(items);
      setWithdrawalsLoaded(true);
      writeMemberAuxCache(uid, { withdrawals: items });
    } catch (error) {
      if (isFirestoreUnavailableError(error)) return;
      if (isFirestoreQuotaError(error)) {
        setQuotaExceeded(true);
        console.warn('Firestore daily quota exceeded while loading withdrawals.');
        return;
      }
      handleFirestoreError(error, OperationType.LIST, withdrawalsPath);
    }
  }, []);

  const fetchCommissions = useCallback(async (uid: string) => {
    const commissionsPath = 'commissions';
    try {
      const commDocs = await fetchAllPaginatedDocs((cursor) =>
        cursor
          ? query(
              collection(db, 'commissions'),
              where('recipientUid', '==', uid),
              limit(MEMBER_PAGINATION_PAGE_SIZE),
              startAfter(cursor),
            )
          : query(
              collection(db, 'commissions'),
              where('recipientUid', '==', uid),
              limit(MEMBER_PAGINATION_PAGE_SIZE),
            ),
      );
      const items: CommissionRecord[] = commDocs.map((docSnap) => {
        const d = docSnap.data();
        const lvl = d.level === 2 ? 2 : d.level === 3 ? 3 : 1;
        return {
          id: String(d.id ?? docSnap.id),
          recipientUid: String(d.recipientUid ?? ''),
          buyerUid: String(d.buyerUid ?? ''),
          buyerUsername: String(d.buyerUsername ?? ''),
          packageId: (d.packageId as PackageId) ?? 'starter',
          level: lvl,
          amount: typeof d.amount === 'number' ? d.amount : 0,
          orderId: String(d.orderId ?? ''),
          status: d.status === 'claimed' ? 'claimed' : 'earned',
          createdAt: timestampToIso(d.createdAt),
        };
      });
      items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setCommissions(items);
      writeMemberAuxCache(uid, { commissions: items });
    } catch (error) {
      if (isFirestoreUnavailableError(error)) return;
      if (isFirestoreQuotaError(error)) {
        setQuotaExceeded(true);
        console.warn('Firestore daily quota exceeded while loading commissions.');
        return;
      }
      handleFirestoreError(error, OperationType.LIST, commissionsPath);
    }
  }, []);

  const fetchTeamData = useCallback(async (uid: string, includeL1 = false, onlyL1 = false) => {
    const mapTeamSnap = (
      docs: Array<{ id: string; data: () => Record<string, unknown> }>,
      level: 1 | 2 | 3,
    ): TeamMemberRecord[] =>
      docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          uid: String(d.uid ?? docSnap.id),
          username: String(d.username ?? ''),
          fullName: String(d.fullName ?? ''),
          phone: String(d.phone ?? ''),
          email: String(d.email ?? `${String(d.username ?? 'member')}@adscentertz.site`),
          packageId: (d.packageId as PackageId) ?? 'starter',
          activationStatus:
            (d.activationStatus as TeamMemberRecord['activationStatus']) ?? 'unpaid',
          level,
          invitedByCode: typeof d.invitedByCode === 'string' ? d.invitedByCode : undefined,
          createdAt: timestampToIso(d.createdAt),
          updatedAt: timestampToIso(d.updatedAt ?? d.createdAt),
        };
      });

    const fetchTeamByField = (field: 'upline1Uid' | 'upline2Uid' | 'upline3Uid') =>
      fetchAllPaginatedDocs((cursor) =>
        cursor
          ? query(
              collection(db, 'team_members'),
              where(field, '==', uid),
              limit(MEMBER_PAGINATION_PAGE_SIZE),
              startAfter(cursor),
            )
          : query(
              collection(db, 'team_members'),
              where(field, '==', uid),
              limit(MEMBER_PAGINATION_PAGE_SIZE),
            ),
      );

    const [r2, r3, r1] = await Promise.allSettled([
      onlyL1 ? Promise.resolve(null) : fetchTeamByField('upline2Uid'),
      onlyL1 ? Promise.resolve(null) : fetchTeamByField('upline3Uid'),
      includeL1 || onlyL1 ? fetchTeamByField('upline1Uid') : Promise.resolve(null),
    ]);

    const results = [r2, r3, r1];
    for (const res of results) {
      if (res.status === 'rejected') {
        if (isFirestoreQuotaError(res.reason)) {
          setQuotaExceeded(true);
          console.warn('Firestore daily quota exceeded while loading team_members.');
          return;
        }
        if (!isFirestoreUnavailableError(res.reason)) {
          handleFirestoreError(res.reason, OperationType.LIST, 'team_members');
        }
      }
    }

    const nextL2 = !onlyL1 && r2.status === 'fulfilled' && r2.value ? mapTeamSnap(r2.value, 2) : null;
    const nextL3 = !onlyL1 && r3.status === 'fulfilled' && r3.value ? mapTeamSnap(r3.value, 3) : null;
    const nextL1 =
      (includeL1 || onlyL1) && r1.status === 'fulfilled' && r1.value
        ? mapTeamSnap(r1.value, 1)
        : null;

    if (nextL1 === null && nextL2 === null && nextL3 === null) {
      return;
    }

    setTeamByLevel((prev) => ({
      l1: nextL1 ?? prev.l1,
      l2: nextL2 ?? prev.l2,
      l3: nextL3 ?? prev.l3,
    }));
    const cachePatch: Partial<MemberAuxCachePayload> = {};
    if (nextL1 !== null) cachePatch.l1 = nextL1;
    if (nextL2 !== null) cachePatch.l2 = nextL2;
    if (nextL3 !== null) cachePatch.l3 = nextL3;
    if (nextL1 !== null || nextL2 !== null || nextL3 !== null) {
      writeMemberAuxCache(uid, cachePatch);
    }
  }, []);

  // Single lightweight live profile listener + delayed getDoc fallback so opening account never wastes double reads
  useEffect(() => {
    if (!enabled || !authReady || !effectiveUid) {
      if (!enabled) {
        setProfileLoading(false);
      }
      return;
    }

    // Critical: WAIT until backend mode is known before ever touching Firestore,
    // so Neon Live users never get trapped on Firestore's daily quota error.
    if (!isImpersonating && !dbModeChecked) {
      setProfileLoading(true);
      return;
    }

    if (dbMode !== 'neon' && quotaExceeded) {
      return;
    }

    let settled = false;
    setProfileLoading(true);
    const cachedAux = readMemberAuxCache(effectiveUid);
    setMemberWithdrawals(cachedAux?.withdrawals ?? []);
    setWithdrawalsLoaded(Boolean(cachedAux?.withdrawals));
    setCommissions(cachedAux?.commissions ?? []);
    setTeamByLevel({
      l1: cachedAux?.l1 ?? [],
      l2: cachedAux?.l2 ?? [],
      l3: cachedAux?.l3 ?? [],
    });
    teamLoadedForUidRef.current = cachedAux?.l2 && cachedAux?.l3 ? effectiveUid : null;
    lastTeamTabFetchAtRef.current =
      cachedAux?.l2 && cachedAux?.l3 ? cachedAux.cachedAt : 0;
    lastCommissionSumRef.current = null;

    if (dbMode === 'neon' && !isImpersonating) {
      setQuotaExceeded(false);
      let cancelled = false;
      void (async () => {
        try {
          const { status, data } = await neonMemberGetProfile();
          if (cancelled) return;
          if (status === 200 && data?.ok && data.profile) {
            settled = true;
            setProfileLoading(false);
            setProfile(data.profile);
            const mappedWds: WithdrawRecord[] = (data.withdrawals ?? []).map((w) => {
              const { feeAmount, netAmount } = getWithdrawBreakdown(w.amount, w.fee, w.netAmount);
              return {
                id: w.id,
                amount: w.amount,
                fee: feeAmount,
                netAmount,
                payoutSource: w.payoutSource === 'video_special' ? 'video_special' : 'referral',
                date: w.createdAt,
                status: w.status,
              };
            });
            setMemberWithdrawals(mappedWds);
            setWithdrawalsLoaded(true);
            setCommissions(data.commissions ?? []);
            const tList = data.teamMembers ?? [];
            setTeamByLevel({
              l1: tList.filter((t) => t.level === 1),
              l2: tList.filter((t) => t.level === 2),
              l3: tList.filter((t) => t.level === 3),
            });
            teamLoadedForUidRef.current = effectiveUid;
            if (auth.currentUser?.email?.toLowerCase() !== OWNER_ADMIN_EMAIL) {
              saveLastKnownUsername(data.profile.username);
              if (data.profile.invitedByCode) {
                lockReferrerIfUnlocked(data.profile.invitedByCode);
              } else {
                lockNoReferrerIfUnlocked();
              }
            }
            // Auto-claim any earned commissions atomically via Serializable PostgreSQL transaction
            const earnedList = (data.commissions ?? []).filter((c) => c.status === 'earned');
            for (const c of earnedList) {
              if (cancelled) break;
              const claimRes = await neonMemberClaimCommission(c.id).catch(() => null);
              if (claimRes?.ok && claimRes.profile && !cancelled) {
                setProfile(claimRes.profile);
                setCommissions((prev) =>
                  prev.map((item) => (item.id === c.id ? { ...item, status: 'claimed' } : item)),
                );
              }
            }
            return;
          }
          if (status === 404) {
            // Safe fallback for brand-new users not yet synced to Neon
            setDbMode('firestore');
            return;
          }
          settled = true;
          setProfileLoading(false);
        } catch {
          if (!cancelled) {
            settled = true;
            setProfileLoading(false);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    const userPath = `users/${effectiveUid}`;
    const userRef = doc(db, 'users', effectiveUid);

    const resolveSafetyTimer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        setProfileLoading(false);
      }
    }, 4500);

    let fallbackGetDocTimer: number | undefined;
    const cancelFallbackTimer = () => {
      if (fallbackGetDocTimer !== undefined) {
        window.clearTimeout(fallbackGetDocTimer);
        fallbackGetDocTimer = undefined;
      }
    };

    const unsubProfile = onSnapshot(
      userRef,
      (snap) => {
        cancelFallbackTimer();
        if (!snap.exists()) {
          if (creatingProfileRef.current) {
            return;
          }
          settled = true;
          setProfileLoading(false);
          setProfile(null);
          return;
        }
        settled = true;
        setProfileLoading(false);
        const mappedProfile = mapUserDocToProfile(effectiveUid, snap.data() as Record<string, unknown>);
        setProfile(mappedProfile);
        if (
          !isImpersonating &&
          auth.currentUser?.email?.toLowerCase() !== OWNER_ADMIN_EMAIL
        ) {
          saveLastKnownUsername(mappedProfile.username);
          if (mappedProfile.invitedByCode) {
            lockReferrerIfUnlocked(mappedProfile.invitedByCode);
          } else {
            lockNoReferrerIfUnlocked();
          }
        }
      },
      (error) => {
        cancelFallbackTimer();
        settled = true;
        setProfileLoading(false);
        if (isFirestoreUnavailableError(error)) return;
        if (isFirestoreQuotaError(error)) {
          setQuotaExceeded(true);
          console.warn('Firestore daily quota exceeded on profile listener.');
          return;
        }
        handleFirestoreError(error, OperationType.GET, userPath);
      },
    );

    fallbackGetDocTimer = window.setTimeout(() => {
      if (settled) return;
      void getDoc(userRef)
        .then((snap) => {
          if (settled) return;
          if (snap.exists()) {
            settled = true;
            setProfileLoading(false);
            setProfile(mapUserDocToProfile(effectiveUid, snap.data() as Record<string, unknown>));
          } else if (!creatingProfileRef.current) {
            settled = true;
            setProfileLoading(false);
          }
        })
        .catch(() => {
          // Let onSnapshot or safety timer settle on transient read error
        });
    }, 3000);

    return () => {
      window.clearTimeout(resolveSafetyTimer);
      cancelFallbackTimer();
      unsubProfile();
    };
  }, [enabled, authReady, effectiveUid, quotaExceeded, dbMode, dbModeChecked, isImpersonating]);

  // Load withdrawals & commissions only after profile resolves (and skip if freshly cached in sessionStorage)
  const profileUid = profile?.uid ?? null;
  const profileStatus = profile?.activationStatus ?? null;
  useEffect(() => {
    if (!enabled || !authReady || !profileUid || quotaExceeded || dbMode === 'neon') return;
    if (profileStatus === 'active') {
      const cachedAux = readMemberAuxCache(profileUid);
      if (!cachedAux?.withdrawals) {
        void fetchWithdrawals(profileUid).catch((err) => {
          console.error(err);
        });
      }
      if (!cachedAux?.commissions) {
        void fetchCommissions(profileUid).catch((err) => {
          console.error(err);
        });
      }
    }
  }, [enabled, authReady, profileUid, profileStatus, quotaExceeded, dbMode, fetchWithdrawals, fetchCommissions]);

  // Auto-refresh team & commissions whenever commissionEarned changes on profile
  const profileActivationStatus = profile?.activationStatus;
  const profileCommissionEarned = profile?.commissionEarned;
  useEffect(() => {
    if (
      !enabled ||
      !authReady ||
      !effectiveUid ||
      quotaExceeded ||
      dbMode === 'neon' ||
      profileActivationStatus !== 'active' ||
      typeof profileCommissionEarned !== 'number'
    ) {
      return;
    }
    if (lastCommissionSumRef.current === null) {
      lastCommissionSumRef.current = profileCommissionEarned;
      return;
    }
    if (lastCommissionSumRef.current !== profileCommissionEarned) {
      lastCommissionSumRef.current = profileCommissionEarned;
      clearMemberAuxCache(effectiveUid);
      lastTeamTabFetchAtRef.current = Date.now();
      void Promise.allSettled([fetchTeamData(effectiveUid, true), fetchCommissions(effectiveUid)]);
    }
  }, [
    enabled,
    authReady,
    effectiveUid,
    quotaExceeded,
    dbMode,
    profileActivationStatus,
    profileCommissionEarned,
    fetchTeamData,
    fetchCommissions,
  ]);

  // Load only L1 via cached one-time fetch on dashboard (skipping L2/L3 until Updates/Team tab opens)
  useEffect(() => {
    if (
      !enabled ||
      liveTeamSync ||
      !authReady ||
      !effectiveUid ||
      quotaExceeded ||
      dbMode === 'neon' ||
      profileActivationStatus !== 'active'
    ) {
      return;
    }

    const cachedAux = readMemberAuxCache(effectiveUid);
    if (!cachedAux?.l1) {
      void fetchTeamData(effectiveUid, true, true);
    }
  }, [enabled, liveTeamSync, authReady, effectiveUid, quotaExceeded, dbMode, profileActivationStatus, fetchTeamData]);

  // Load L1/L2/L3 & refresh commissions lazily when user opens Updates & Timu Yangu (30m throttle, no live listener)
  useEffect(() => {
    if (
      !enabled ||
      !liveTeamSync ||
      !authReady ||
      !effectiveUid ||
      quotaExceeded ||
      dbMode === 'neon' ||
      profileActivationStatus !== 'active'
    ) {
      return;
    }

    const now = Date.now();
    const cachedAux = readMemberAuxCache(effectiveUid);
    if (
      cachedAux?.l1 &&
      cachedAux?.l2 &&
      cachedAux?.l3 &&
      teamLoadedForUidRef.current === effectiveUid &&
      now - lastTeamTabFetchAtRef.current < 1_800_000
    ) {
      return;
    }

    teamLoadedForUidRef.current = effectiveUid;
    lastTeamTabFetchAtRef.current = now;
    void Promise.allSettled([
      fetchTeamData(effectiveUid, true, false),
      fetchCommissions(effectiveUid),
    ]);
  }, [
    enabled,
    liveTeamSync,
    authReady,
    effectiveUid,
    quotaExceeded,
    profileActivationStatus,
    fetchTeamData,
    fetchCommissions,
  ]);

  // Lightweight once-per-day activity touch (Tanzania EAT) so Today Active Users reflects logins/visits too
  const activityPingedDayRef = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || isImpersonating || quotaExceeded || dbMode === 'neon' || !auth.currentUser || !profile) return;
    const eatFormatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Dar_es_Salaam',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const todayKey = eatFormatter.format(new Date());
    const pingMarker = `${profile.uid}:${todayKey}`;
    if (activityPingedDayRef.current === pingMarker) return;

    const lastUpdatedDate = profile.updatedAt ? new Date(profile.updatedAt) : null;
    const lastUpdatedKey =
      lastUpdatedDate && !Number.isNaN(lastUpdatedDate.getTime())
        ? eatFormatter.format(lastUpdatedDate)
        : '';

    if (lastUpdatedKey === todayKey) {
      activityPingedDayRef.current = pingMarker;
      return;
    }

    activityPingedDayRef.current = pingMarker;
    void updateDoc(doc(db, 'users', auth.currentUser.uid), {
      updatedAt: serverTimestamp(),
    }).catch(() => {
      // Non-blocking activity ping
    });
  }, [enabled, isImpersonating, quotaExceeded, profile]);

  // One-time silent sync ensuring existing logged-in members have a non-PII phone_ref_locks doc with ownerUsername
  const phoneLockSyncedUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !enabled ||
      isImpersonating ||
      quotaExceeded ||
      dbMode === 'neon' ||
      !auth.currentUser ||
      !profile ||
      auth.currentUser.email?.toLowerCase() === OWNER_ADMIN_EMAIL
    ) {
      return;
    }
    const normalizedPhone = normalizeTzPhone(profile.phone);
    if (!normalizedPhone) return;
    const markerKey = `${PHONE_LOCK_SYNCED_PREFIX}${profile.uid}`;
    if (phoneLockSyncedUidRef.current === `${profile.uid}:${normalizedPhone}`) return;
    try {
      if (window.localStorage.getItem(markerKey) === normalizedPhone) {
        phoneLockSyncedUidRef.current = `${profile.uid}:${normalizedPhone}`;
        return;
      }
    } catch {
      // Continue without local marker
    }
    phoneLockSyncedUidRef.current = `${profile.uid}:${normalizedPhone}`;
    void (async () => {
      try {
        const lockId = await hashPhoneForRefLock(normalizedPhone);
        if (!lockId) return;
        const lockRef = doc(db, 'phone_ref_locks', lockId);
        const snap = await getDoc(lockRef);
        if (!snap.exists()) {
          await setDoc(lockRef, {
            id: lockId,
            sponsorCode: profile.invitedByCode || NO_REF_SENTINEL,
            ownerUsername: profile.username,
            lockedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if (!snap.data().ownerUsername) {
          await updateDoc(lockRef, {
            ownerUsername: profile.username,
            updatedAt: serverTimestamp(),
          });
        }
        try {
          window.localStorage.setItem(markerKey, normalizedPhone);
        } catch {
          // Ignore storage error
        }
      } catch {
        // Non-blocking background sync
      }
    })();
  }, [enabled, isImpersonating, quotaExceeded, profile]);

  // Atomically claim any earned referral commissions into user's wallet
  useEffect(() => {
    if (!enabled || isImpersonating || quotaExceeded || dbMode === 'neon' || !auth.currentUser || !profile) return;
    const pending = commissions.find(
      (c) => c.status === 'earned' && !claimingIdsRef.current.has(c.id),
    );
    if (!pending) return;

    claimingIdsRef.current.add(pending.id);
    const uid = auth.currentUser.uid;
    const claimPath = `commissions/${pending.id}`;

    (async () => {
      try {
        const commRef = doc(db, 'commissions', pending.id);
        const userRef = doc(db, 'users', uid);
        const didClaim = await runTransaction(db, async (tx) => {
          const [commSnap, userSnap] = await Promise.all([tx.get(commRef), tx.get(userRef)]);
          if (!commSnap.exists() || !userSnap.exists()) return false;
          const cData = commSnap.data() as Record<string, unknown>;
          if (cData.status !== 'earned' || cData.recipientUid !== uid) return false;
          const commAmount =
            typeof cData.amount === 'number' && Number.isFinite(cData.amount)
              ? Math.max(0, Math.round(cData.amount))
              : 0;
          if (commAmount <= 0) return false;

          const uData = userSnap.data() as Record<string, unknown>;
          const curComm =
            typeof uData.commissionEarned === 'number' && Number.isFinite(uData.commissionEarned)
              ? Math.max(0, uData.commissionEarned)
              : 0;
          const curProfit =
            typeof uData.profit === 'number' && Number.isFinite(uData.profit)
              ? Math.max(0, uData.profit)
              : 0;
          const curBalance =
            typeof uData.balance === 'number' && Number.isFinite(uData.balance)
              ? Math.min(Math.max(0, uData.balance), curProfit)
              : 0;

          tx.update(commRef, {
            status: 'claimed',
            claimedAt: serverTimestamp(),
          });
          tx.update(userRef, {
            commissionEarned: curComm + commAmount,
            profit: curProfit + commAmount,
            balance: curBalance + commAmount,
            lastClaimedCommissionId: pending.id,
            updatedAt: serverTimestamp(),
          });
          return true;
        });
        if (didClaim) {
          setCommissions((prev) =>
            prev.map((c) => (c.id === pending.id ? { ...c, status: 'claimed' } : c)),
          );
        }
      } catch (error) {
        claimingIdsRef.current.delete(pending.id);
        if (isFirestoreUnavailableError(error)) return;
        if (isFirestoreQuotaError(error)) {
          setQuotaExceeded(true);
          console.warn('Firestore daily quota exceeded while claiming commission.');
          return;
        }
        handleFirestoreError(error, OperationType.UPDATE, claimPath);
      }
    })();
  }, [enabled, isImpersonating, quotaExceeded, commissions, profile]);

  const createProfileDoc = useCallback(
    async (
      uid: string,
      payload: {
        username: string;
        email?: string;
        fullName: string;
        phone: string;
        packageId: PackageId;
        invitedByCode?: string;
      },
    ) => {
      const normalizedPhone = normalizeTzPhone(payload.phone);
      const cleanUsername = normalizeUsername(payload.username);
      if (!normalizedPhone) {
        throw new Error('Weka namba sahihi ya simu ya Tanzania (07XXXXXXXX au 06XXXXXXXX).');
      }
      if (cleanUsername.length < 3 || cleanUsername.length > 24) {
        throw new Error('Username inapaswa kuwa na herufi au namba 3 hadi 24.');
      }

      const trimmedEmail = payload.email?.trim().toLowerCase() || '';
      const authEmailFallback =
        auth.currentUser?.email && !auth.currentUser.email.endsWith('.local')
          ? auth.currentUser.email.toLowerCase()
          : '';
      const contactEmail = (
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)
          ? trimmedEmail
          : authEmailFallback || `${cleanUsername}@adscentertz.site`
      ).slice(0, 120);

      let validParentCode: string | undefined;
      let upline1Uid: string | undefined;
      let upline2Uid: string | undefined;
      let upline3Uid: string | undefined;

      // Cross-browser / repeat-signup authoritative lock keyed by non-PII SHA-256 phone digest
      const localLockedRef = captureAndLockRef();
      if (dbMode === 'neon') {
        const seedWatched = Array.from(
          new Set(guestWallet.watchedIds.filter((id) => Number.isInteger(id) && id > 0)),
        ).slice(0, 100);
        const maxGuestReward = seedWatched.length * 8000;
        const seedProfit = Math.min(maxGuestReward, Math.max(0, Math.round(guestWallet.profit)));
        const res = await neonMemberBootstrap({
          username: cleanUsername,
          email: contactEmail,
          fullName: payload.fullName.trim().slice(0, 80),
          phone: normalizedPhone,
          packageId: payload.packageId,
          invitedByCode: localLockedRef || payload.invitedByCode,
          watchedIds: seedWatched,
          profit: seedProfit,
        });
        if (!res.ok || !res.profile) {
          if (res.kind === 'phone') {
            throw new DuplicateAccountError('phone', res.existingUsername, res.error);
          }
          if (res.kind === 'username') {
            throw new DuplicateAccountError('username', res.existingUsername, res.error);
          }
          throw new Error(res.error || 'Imeshindwa kufungua akaunti kwenye Neon.');
        }
        saveLastKnownUsername(res.profile.username);
        if (res.profile.invitedByCode) {
          lockReferrerIfUnlocked(res.profile.invitedByCode);
          setCapturedRef(res.profile.invitedByCode);
        } else {
          lockNoReferrerIfUnlocked();
          setCapturedRef('');
        }
        setProfile(res.profile);
        setWithdrawalsLoaded(true);
        setProfileLoading(false);
        setQuotaExceeded(false);
        return;
      }
      const phoneLockId = await hashPhoneForRefLock(normalizedPhone);
      let phoneLockStatus: 'exists' | 'missing' | 'unavailable' = 'unavailable';
      let serverLockedSponsor: string | null = null;
      let existingLockUsername = '';

      if (phoneLockId) {
        try {
          const lockSnap = await raceWithTimeout(
            getDoc(doc(db, 'phone_ref_locks', phoneLockId)),
            3000,
          );
          if (lockSnap) {
            if (lockSnap.exists()) {
              phoneLockStatus = 'exists';
              const lockData = lockSnap.data();
              const rawOwner = String(lockData.ownerUsername ?? '').trim().toLowerCase();
              const cleanOwner = normalizeUsername(rawOwner);
              if (cleanOwner.length >= 3 && cleanOwner.length <= 24) {
                existingLockUsername = cleanOwner;
              }
              const rawSponsor = String(lockData.sponsorCode ?? '').trim().toLowerCase();
              if (rawSponsor === NO_REF_SENTINEL) {
                serverLockedSponsor = NO_REF_SENTINEL;
              } else {
                const cleanSponsor = normalizeUsername(rawSponsor);
                if (cleanSponsor.length >= 3 && cleanSponsor.length <= 24) {
                  serverLockedSponsor = cleanSponsor;
                }
              }
            } else {
              phoneLockStatus = 'missing';
            }
          }
        } catch {
          // Gracefully fall back if lookup fails transiently
          phoneLockStatus = 'unavailable';
        }
      }

      // Meta-style one-account-per-phone guard (blocks duplicate signup via Username OR Google!)
      if (phoneLockStatus === 'exists') {
        throw new DuplicateAccountError('phone', existingLockUsername || undefined);
      }

      // Database-backed username uniqueness guard (covers both Username AND Google signups!)
      const existingUsernameRef = await raceWithTimeout(
        getDoc(doc(db, 'referrals', cleanUsername)).catch(() => null),
        2000,
      );
      if (existingUsernameRef?.exists()) {
        throw new DuplicateAccountError('username', cleanUsername);
      }

      let rawInvite = localLockedRef;
      if (serverLockedSponsor === NO_REF_SENTINEL) {
        rawInvite = '';
        forceSyncServerReferralLock(NO_REF_SENTINEL);
      } else if (serverLockedSponsor) {
        rawInvite = serverLockedSponsor;
        forceSyncServerReferralLock(serverLockedSponsor);
      }

      if (rawInvite && rawInvite !== cleanUsername && rawInvite.length >= 3) {
        try {
          const ref1Snap = await raceWithTimeout(
            getDoc(doc(db, 'referrals', rawInvite)),
            3000,
          );
          if (ref1Snap?.exists()) {
            const d1 = ref1Snap.data();
            const uid1 = String(d1.ownerUid ?? '');
            if (uid1 && uid1 !== uid) {
              validParentCode = rawInvite;
              upline1Uid = uid1;

              const p2Code = typeof d1.parentCode === 'string' ? d1.parentCode : '';
              if (p2Code) {
                const ref2Snap = await raceWithTimeout(
                  getDoc(doc(db, 'referrals', p2Code)),
                  1800,
                );
                if (ref2Snap?.exists()) {
                  const d2 = ref2Snap.data();
                  const uid2 = String(d2.ownerUid ?? '');
                  if (uid2 && uid2 !== uid && uid2 !== uid1) {
                    upline2Uid = uid2;

                    const p3Code = typeof d2.parentCode === 'string' ? d2.parentCode : '';
                    if (p3Code) {
                      const ref3Snap = await raceWithTimeout(
                        getDoc(doc(db, 'referrals', p3Code)),
                        1500,
                      );
                      if (ref3Snap?.exists()) {
                        const d3 = ref3Snap.data();
                        const uid3 = String(d3.ownerUid ?? '');
                        if (uid3 && uid3 !== uid && uid3 !== uid1 && uid3 !== uid2) {
                          upline3Uid = uid3;
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        } catch {
          // Ignore invalid invite lookup errors
        }
      }

      const seedWatched = Array.from(
        new Set(guestWallet.watchedIds.filter((id) => Number.isInteger(id) && id > 0)),
      ).slice(0, 100);
      const maxGuestReward = seedWatched.length * 8000;
      const seedProfit = Math.min(maxGuestReward, Math.max(0, Math.round(guestWallet.profit)));
      const seedBalance = seedProfit;

      const userPath = `users/${uid}`;
      try {
        const batch = writeBatch(db);

        const userDoc: Record<string, unknown> = {
          uid,
          username: cleanUsername,
          email: contactEmail,
          fullName: payload.fullName.trim().slice(0, 80),
          phone: normalizedPhone,
          packageId: payload.packageId,
          activationStatus: 'unpaid',
          commissionEarned: 0,
          profit: seedProfit,
          balance: seedBalance,
          watchedIds: seedWatched,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (validParentCode) {
          userDoc.invitedByCode = validParentCode;
        }
        batch.set(doc(db, 'users', uid), userDoc);

        const refDoc: Record<string, unknown> = {
          code: cleanUsername,
          ownerUid: uid,
          ownerUsername: cleanUsername,
          createdAt: serverTimestamp(),
        };
        if (validParentCode) {
          refDoc.parentCode = validParentCode;
        }
        batch.set(doc(db, 'referrals', cleanUsername), refDoc);

        const teamDoc: Record<string, unknown> = {
          uid,
          username: cleanUsername,
          fullName: payload.fullName.trim().slice(0, 80),
          phone: normalizedPhone,
          email: contactEmail,
          packageId: payload.packageId,
          activationStatus: 'unpaid',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (validParentCode && upline1Uid) {
          teamDoc.invitedByCode = validParentCode;
          teamDoc.upline1Uid = upline1Uid;
          if (upline2Uid) teamDoc.upline2Uid = upline2Uid;
          if (upline3Uid) teamDoc.upline3Uid = upline3Uid;
        }
        batch.set(doc(db, 'team_members', uid), teamDoc);

        // Lock phone hash atomically on confirmed first registration (prevents both duplicate signups and sponsor hijacking)
        if (phoneLockId && phoneLockStatus === 'missing') {
          batch.set(doc(db, 'phone_ref_locks', phoneLockId), {
            id: phoneLockId,
            sponsorCode: validParentCode || NO_REF_SENTINEL,
            ownerUsername: cleanUsername,
            lockedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        await batch.commit();
        saveLastKnownUsername(cleanUsername);

        if (validParentCode) {
          if (serverLockedSponsor) {
            forceSyncServerReferralLock(validParentCode);
          } else {
            lockReferrerIfUnlocked(validParentCode);
          }
          setCapturedRef(validParentCode);
        } else if (!rawInvite) {
          if (serverLockedSponsor === NO_REF_SENTINEL) {
            forceSyncServerReferralLock(NO_REF_SENTINEL);
          } else {
            lockNoReferrerIfUnlocked();
          }
          setCapturedRef('');
        }

        const nowIso = new Date().toISOString();
        setProfile({
          uid,
          username: cleanUsername,
          email: contactEmail,
          fullName: payload.fullName.trim().slice(0, 80),
          phone: normalizedPhone,
          packageId: payload.packageId,
          activationStatus: 'unpaid',
          invitedByCode: validParentCode,
          commissionEarned: 0,
          profit: seedProfit,
          balance: seedBalance,
          watchedIds: seedWatched,
          videoWithdrawAllowed: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        setProfileLoading(false);
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          setQuotaExceeded(true);
          throw new Error(
            'System Under Maintenance: Mfumo upo kwenye maboresho mafupi ya muda. Tafadhali jaribu tena baadaye.',
          );
        }
        if (isFirestoreUnavailableError(error)) {
          throw new Error(
            'Mtandao haupatikani kwa muda. Hakikisha intaneti iko sawa kisha jaribu tena.',
          );
        }
        handleFirestoreError(error, OperationType.CREATE, userPath);
      }
    },
    [dbMode, guestWallet.balance, guestWallet.profit, guestWallet.watchedIds],
  );

  const signUpWithUsername = useCallback(
    async (payload: {
      username: string;
      email?: string;
      password: string;
      fullName: string;
      phone: string;
      packageId: PackageId;
      invitedByCode?: string;
    }) => {
      const cleanUsername = normalizeUsername(payload.username);
      if (cleanUsername.length < 3 || cleanUsername.length > 24) {
        throw new Error('Username inapaswa kuwa na herufi au namba 3 hadi 24.');
      }
      if (payload.password.length < 6) {
        throw new Error('Neno la siri linapaswa kuwa na angalau herufi au namba 6.');
      }
      const normalizedPhone = normalizeTzPhone(payload.phone);
      if (!normalizedPhone) {
        throw new Error('Weka namba sahihi ya simu ya Tanzania (mfano 07XXXXXXXX au 06XXXXXXXX).');
      }

      // Check duplicate phone BEFORE creating Auth account (in Neon mode, server enforces uniqueness atomically)
      if (dbMode !== 'neon') {
        const phoneLockId = await hashPhoneForRefLock(normalizedPhone);
        if (phoneLockId) {
          const existingPhoneLock = await raceWithTimeout(
            getDoc(doc(db, 'phone_ref_locks', phoneLockId)).catch(() => null),
            2500,
          );
          if (existingPhoneLock?.exists()) {
            const rawOwner = String(existingPhoneLock.data().ownerUsername ?? '').trim().toLowerCase();
            const cleanOwner = normalizeUsername(rawOwner);
            throw new DuplicateAccountError(
              'phone',
              cleanOwner.length >= 3 && cleanOwner.length <= 24 ? cleanOwner : undefined,
            );
          }
        }

        const existingRef = await raceWithTimeout(
          getDoc(doc(db, 'referrals', cleanUsername)).catch(() => null),
          1500,
        );
        if (existingRef?.exists()) {
          throw new DuplicateAccountError('username', cleanUsername);
        }
      }

      const authEmail = identifierToAuthEmail(cleanUsername);
      creatingProfileRef.current = true;
      setCreatingProfile(true);
      try {
        const cred = await createUserWithEmailAndPassword(auth, authEmail, payload.password);
        try {
          await createProfileDoc(cred.user.uid, {
            username: cleanUsername,
            email: payload.email,
            fullName: payload.fullName,
            phone: normalizedPhone,
            packageId: payload.packageId,
            invitedByCode: payload.invitedByCode,
          });
        } catch (err) {
          await raceWithTimeout(
            cred.user.delete().catch(() => signOut(auth).catch(() => {})),
            2000,
          );
          throw err;
        }
      } finally {
        creatingProfileRef.current = false;
        setCreatingProfile(false);
      }
    },
    [createProfileDoc, dbMode],
  );

  const signInWithUsername = useCallback(async (identifier: string, password: string) => {
    const email = identifierToAuthEmail(identifier);
    await signInWithEmailAndPassword(auth, email, password);
  }, []);

  const signInWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const isTopWindow = typeof window !== 'undefined' && window.self === window.top;
      if (
        isTopWindow &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment' ||
          code === 'auth/web-storage-unsupported')
      ) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      throw err;
    }
  }, []);

  const completeGoogleProfile = useCallback(
    async (payload: {
      username: string;
      email?: string;
      fullName: string;
      phone: string;
      packageId: PackageId;
      invitedByCode?: string;
    }) => {
      if (!auth.currentUser) {
        throw new Error('Tafadhali ingia kwanza kabla ya kukamilisha taarifa.');
      }
      creatingProfileRef.current = true;
      setCreatingProfile(true);
      try {
        await createProfileDoc(auth.currentUser.uid, payload);
      } finally {
        creatingProfileRef.current = false;
        setCreatingProfile(false);
      }
    },
    [createProfileDoc],
  );

  const syncTeamMemberFields = useCallback(
    async (uid: string, patch: Record<string, unknown>) => {
      try {
        const snap = await getDoc(doc(db, 'team_members', uid));
        if (snap.exists()) {
          await updateDoc(doc(db, 'team_members', uid), {
            ...patch,
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // Non-blocking team directory sync
      }
    },
    [],
  );

  const updateMemberProfile = useCallback(
    async (payload: { fullName: string; phone: string; packageId: PackageId }) => {
      if (isImpersonating) {
        throw new Error('Upo kwenye hali ya ukaguzi wa Admin. Rudi Admin Portal kubadili akaunti.');
      }
      if (!auth.currentUser || !profile) return;
      const normalizedPhone = normalizeTzPhone(payload.phone);
      if (!normalizedPhone) {
        throw new Error('Weka namba sahihi ya simu ya Tanzania.');
      }
      if (normalizedPhone !== profile.phone) {
        const newLockId = await hashPhoneForRefLock(normalizedPhone);
        if (newLockId) {
          const existingLock = await raceWithTimeout(
            getDoc(doc(db, 'phone_ref_locks', newLockId)).catch(() => null),
            2000,
          );
          if (existingLock?.exists()) {
            const ownerName = normalizeUsername(String(existingLock.data().ownerUsername ?? ''));
            if (ownerName && ownerName !== profile.username) {
              throw new Error(
                `Namba hii tayari inatumika na akaunti @${ownerName}. Tumia namba yako binafsi.`,
              );
            }
          }
        }
      }
      if (dbMode === 'neon') {
        const res = await neonMemberPatchProfile({
          fullName: payload.fullName.trim().slice(0, 80),
          phone: normalizedPhone,
          packageId: payload.packageId,
        });
        if (!res.ok || !res.profile) {
          throw new Error(res.error || 'Imeshindwa kusasisha taarifa zako.');
        }
        setProfile(res.profile);
        return;
      }
      const userPath = `users/${auth.currentUser.uid}`;
      const patch: Record<string, unknown> = {
        fullName: payload.fullName.trim().slice(0, 80),
        phone: normalizedPhone,
        updatedAt: serverTimestamp(),
      };
      if (profile.activationStatus !== 'active') {
        patch.packageId = payload.packageId;
      }
      try {
        await updateDoc(doc(db, 'users', auth.currentUser.uid), patch);
        await syncTeamMemberFields(auth.currentUser.uid, {
          fullName: payload.fullName.trim().slice(0, 80),
          phone: normalizedPhone,
          ...(profile.activationStatus !== 'active' ? { packageId: payload.packageId } : {}),
        });
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          setQuotaExceeded(true);
          throw new Error(
            'System Under Maintenance: Mfumo upo kwenye maboresho mafupi ya muda. Tafadhali jaribu tena baadaye.',
          );
        }
        if (isFirestoreUnavailableError(error)) {
          throw new Error(
            'Mtandao haupatikani kwa muda. Hakikisha intaneti iko sawa kisha jaribu tena.',
          );
        }
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    [dbMode, isImpersonating, profile, syncTeamMemberFields],
  );

  const updateSelectedPackage = useCallback(
    async (packageId: PackageId) => {
      if (isImpersonating) {
        throw new Error('Upo kwenye hali ya ukaguzi wa Admin. Rudi Admin Portal kubadili kifurushi.');
      }
      if (!auth.currentUser || !profile || profile.activationStatus === 'active') return;
      if (dbMode === 'neon') {
        const res = await neonMemberPatchProfile({ packageId });
        if (!res.ok || !res.profile) {
          throw new Error(res.error || 'Imeshindwa kubadili kifurushi.');
        }
        setProfile(res.profile);
        return;
      }
      const userPath = `users/${auth.currentUser.uid}`;
      try {
        await updateDoc(doc(db, 'users', auth.currentUser.uid), {
          packageId,
          updatedAt: serverTimestamp(),
        });
        await syncTeamMemberFields(auth.currentUser.uid, { packageId });
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          setQuotaExceeded(true);
          throw new Error(
            'System Under Maintenance: Mfumo upo kwenye maboresho mafupi ya muda. Tafadhali jaribu tena baadaye.',
          );
        }
        if (isFirestoreUnavailableError(error)) {
          throw new Error(
            'Mtandao haupatikani kwa muda. Hakikisha intaneti iko sawa kisha jaribu tena.',
          );
        }
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    [dbMode, isImpersonating, profile, syncTeamMemberFields],
  );

  const markPaymentPending = useCallback(
    async (orderId: string, packageId: PackageId) => {
      if (isImpersonating) {
        throw new Error('Upo kwenye hali ya ukaguzi wa Admin. Huwezi kuanzisha malipo ya mteja.');
      }
      if (!auth.currentUser || !profile) return;
      if (dbMode === 'neon') {
        if (profile.activationStatus === 'active') {
          if (!canUpgradePackage(profile.packageId, packageId)) {
            throw new Error('Huwezi kushusha daraja la package. Chagua daraja la juu pekee.');
          }
          const res = await neonMemberPatchProfile({ lastOrderId: orderId });
          if (res.ok && res.profile) setProfile(res.profile);
          return;
        }
        const res = await neonMemberPatchProfile({
          packageId,
          lastOrderId: orderId,
          activationStatus: 'pending_payment',
        });
        if (res.ok && res.profile) setProfile(res.profile);
        return;
      }
      const userPath = `users/${auth.currentUser.uid}`;
      if (profile.activationStatus === 'active') {
        if (!canUpgradePackage(profile.packageId, packageId)) {
          throw new Error('Huwezi kushusha daraja la package. Chagua daraja la juu pekee.');
        }
        try {
          await updateDoc(doc(db, 'users', auth.currentUser.uid), {
            lastOrderId: orderId,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          if (isFirestoreQuotaError(error)) {
            setQuotaExceeded(true);
            throw new Error(
              'System Under Maintenance: Mfumo upo kwenye maboresho mafupi ya muda. Tafadhali jaribu tena baadaye.',
            );
          }
          if (isFirestoreUnavailableError(error)) {
            throw new Error(
              'Mtandao haupatikani kwa muda. Hakikisha intaneti iko sawa kisha jaribu tena.',
            );
          }
          handleFirestoreError(error, OperationType.UPDATE, userPath);
        }
        return;
      }

      try {
        await updateDoc(doc(db, 'users', auth.currentUser.uid), {
          packageId,
          activationStatus: 'pending_payment',
          lastOrderId: orderId,
          updatedAt: serverTimestamp(),
        });
        await syncTeamMemberFields(auth.currentUser.uid, {
          packageId,
          activationStatus: 'pending_payment',
        });
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          setQuotaExceeded(true);
          throw new Error(
            'System Under Maintenance: Mfumo upo kwenye maboresho mafupi ya muda. Tafadhali jaribu tena baadaye.',
          );
        }
        if (isFirestoreUnavailableError(error)) {
          throw new Error(
            'Mtandao haupatikani kwa muda. Hakikisha intaneti iko sawa kisha jaribu tena.',
          );
        }
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    [dbMode, isImpersonating, profile, syncTeamMemberFields],
  );

  const markActivated = useCallback(
    async (orderId?: string, targetPackageId?: PackageId) => {
      if (isImpersonating) return;
      if (!auth.currentUser || !profile) return;
      const paidPkg = targetPackageId ?? profile.packageId;
      const effectiveOrderId = orderId || profile.lastOrderId;
      if (!effectiveOrderId) return;

      const isUpgrade = profile.activationStatus === 'active';
      if (isUpgrade && !canUpgradePackage(profile.packageId, paidPkg)) {
        throw new Error('Huwezi kushusha daraja la package.');
      }

      const uid = auth.currentUser.uid;
      if (dbMode === 'neon') {
        const res = await neonMemberActivate(effectiveOrderId, paidPkg);
        if (!res.ok || !res.profile) {
          throw new Error(
            res.error || 'Imeshindwa kuthibitisha malipo ya akaunti yako kwenye Neon.',
          );
        }
        setProfile(res.profile);
        return;
      }
      const userPath = `users/${uid}`;

      try {
        // Enforce single-use payment order lock (1 transaction = 1 account, 1 time forever)
        let orderAlreadyUsed = false;
        try {
          const usedOrderSnap = await getDoc(doc(db, 'used_orders', effectiveOrderId));
          if (usedOrderSnap.exists()) {
            orderAlreadyUsed = true;
          }
        } catch (checkErr) {
          const code =
            typeof checkErr === 'object' && checkErr !== null && 'code' in checkErr
              ? String((checkErr as { code?: unknown }).code)
              : '';
          // Permission denied on get means this orderId already exists under another member's UID
          if (code === 'permission-denied') {
            orderAlreadyUsed = true;
          }
        }
        if (orderAlreadyUsed) {
          throw new Error(
            'Muamala au oda hii tayari ilishatumika kuwasha akaunti nyingine. Tumia malipo mapya au wasiliana na Admin.',
          );
        }

        const batch = writeBatch(db);
        if (isUpgrade) {
          batch.update(doc(db, 'users', uid), {
            packageId: paidPkg,
            lastOrderId: effectiveOrderId,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(doc(db, 'users', uid), {
            activationStatus: 'active',
            packageId: paidPkg,
            lastOrderId: effectiveOrderId,
            activatedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        batch.set(doc(db, 'used_orders', effectiveOrderId), {
          id: effectiveOrderId,
          ownerUid: uid,
          packageId: paidPkg,
          usedAt: serverTimestamp(),
        });

        // Resolve up to 3 upline levels and create exact commission payouts for buyer's paid package
        const schedule = PACKAGE_COMMISSIONS[paidPkg];
        const amounts: [number, number, number] = [
          schedule.level1,
          schedule.level2,
          schedule.level3,
        ];

        let nextCode = profile.invitedByCode;
        const seenUids = new Set<string>([uid]);

        for (let idx = 0; idx < 3; idx++) {
          if (!nextCode) break;
          const refSnap = await getDoc(doc(db, 'referrals', nextCode));
          if (!refSnap.exists()) break;
          const refData = refSnap.data();
          const recipientUid = String(refData.ownerUid ?? '');
          const level = (idx + 1) as 1 | 2 | 3;

          if (recipientUid && !seenUids.has(recipientUid)) {
            seenUids.add(recipientUid);
            const commissionId = `${uid}_${paidPkg}_L${level}`;
            const existingComm = await getDoc(doc(db, 'commissions', commissionId));
            if (!existingComm.exists()) {
              batch.set(doc(db, 'commissions', commissionId), {
                id: commissionId,
                recipientUid,
                buyerUid: uid,
                buyerUsername: profile.username,
                packageId: paidPkg,
                level,
                amount: amounts[idx],
                orderId: effectiveOrderId,
                status: 'earned',
                createdAt: serverTimestamp(),
              });
            }
          }

          nextCode = typeof refData.parentCode === 'string' ? refData.parentCode : undefined;
        }

        await batch.commit();
        await syncTeamMemberFields(uid, {
          activationStatus: 'active',
          packageId: paidPkg,
        });
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes('tayari ilishatumika')
        ) {
          throw error;
        }
        const errCode =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code)
            : '';
        if (errCode === 'permission-denied') {
          throw new Error(
            'Malipo haya hayajathibitishwa rasmi au oda hii tayari ilishatumika. Kama umelipa, subiri sekunde chache au wasiliana na Admin.',
          );
        }
        if (isFirestoreQuotaError(error)) {
          setQuotaExceeded(true);
          throw new Error(
            'System Under Maintenance: Mfumo upo kwenye maboresho mafupi ya muda. Tafadhali jaribu tena baadaye.',
          );
        }
        if (isFirestoreUnavailableError(error)) {
          throw new Error(
            'Mtandao haupatikani kwa muda. Hakikisha intaneti iko sawa kisha jaribu tena.',
          );
        }
        handleFirestoreError(error, OperationType.WRITE, userPath);
      }
    },
    [dbMode, isImpersonating, profile, syncTeamMemberFields],
  );

  const creditReward = useCallback(
    async (videoId: number, amount: number) => {
      if (isImpersonating) return;
      const safeAmount = Math.min(10000, Math.max(0, Math.round(amount)));
      if (safeAmount <= 0) return;

      if (auth.currentUser && profile) {
        if (profile.watchedIds.includes(videoId) || profile.watchedIds.length >= 100) {
          return;
        }
        if (dbMode === 'neon') {
          const res = await neonMemberVideoReward(videoId, safeAmount).catch(() => null);
          if (res?.ok && res.profile) {
            setProfile(res.profile);
          }
          return;
        }
        const userPath = `users/${auth.currentUser.uid}`;
        const userRef = doc(db, 'users', auth.currentUser.uid);
        try {
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(userRef);
            if (!snap.exists()) return;
            const uData = snap.data() as Record<string, unknown>;
            const curWatched = Array.isArray(uData.watchedIds)
              ? uData.watchedIds.filter((id): id is number => typeof id === 'number')
              : [];
            if (curWatched.includes(videoId) || curWatched.length >= 100) return;

            const curProfit =
              typeof uData.profit === 'number' && Number.isFinite(uData.profit)
                ? Math.max(0, uData.profit)
                : 0;
            const curBalance =
              typeof uData.balance === 'number' && Number.isFinite(uData.balance)
                ? Math.min(Math.max(0, uData.balance), curProfit)
                : 0;

            tx.update(userRef, {
              profit: curProfit + safeAmount,
              balance: curBalance + safeAmount,
              watchedIds: [...curWatched, videoId],
              updatedAt: serverTimestamp(),
            });
          });
        } catch (error) {
          if (isFirestoreQuotaError(error)) {
            setQuotaExceeded(true);
            console.warn('Firestore daily quota exceeded while crediting video reward.');
            return;
          }
          if (isFirestoreUnavailableError(error)) {
            return;
          }
          handleFirestoreError(error, OperationType.UPDATE, userPath);
        }
        return;
      }

      setGuestWallet((prev) => {
        if (prev.watchedIds.includes(videoId) || prev.watchedIds.length >= 100) {
          return prev;
        }
        return {
          ...prev,
          profit: prev.profit + safeAmount,
          balance: prev.balance + safeAmount,
          watchedIds: [...prev.watchedIds, videoId],
        };
      });
    },
    [dbMode, isImpersonating, profile],
  );

  const recordWithdrawAttempt = useCallback(
    async (requestedPayout: number) => {
      if (isImpersonating) {
        throw new Error('Upo kwenye hali ya ukaguzi wa Admin. Huwezi kutuma ombi la kutoa pesa kwa niaba ya mteja.');
      }
      const safePayout = Math.round(requestedPayout);
      if (!safePayout || safePayout < MIN_WITHDRAW_TSH) return;
      const { payoutAmount, feeAmount, totalDeducted } = getPayoutWithFeeOnTop(safePayout);
      const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
      const txId = `AC${Date.now().toString().slice(-7)}${rand}`;

      if (auth.currentUser && profile) {
        if (dbMode === 'neon') {
          const res = await neonMemberWithdraw(safePayout);
          if (!res.ok || !res.withdrawal || !res.profile) {
            throw new Error(
              res.error ||
                'Salio la referral linaloweza kutoka halitoshi (fedha za video hazitoki).',
            );
          }
          const w = res.withdrawal;
          const { feeAmount: wFee, netAmount: wNet } = getWithdrawBreakdown(w.amount, w.fee, w.netAmount);
          const created: WithdrawRecord = {
            id: w.id,
            amount: w.amount,
            fee: wFee,
            netAmount: wNet,
            payoutSource: w.payoutSource === 'video_special' ? 'video_special' : 'referral',
            date: w.createdAt,
            status: w.status,
          };
          setMemberWithdrawals((prev) => [created, ...prev]);
          setWithdrawalsLoaded(true);
          setProfile(res.profile);
          return;
        }
        const uid = auth.currentUser.uid;
        const batchPath = `users/${uid}/withdrawals/${txId}`;
        try {
          const [freshUserSnap, freshWithdrawalsSnap] = await Promise.all([
            getDoc(doc(db, 'users', uid)),
            getDocs(
              query(
                collection(db, 'users', uid, 'withdrawals'),
                where('userId', '==', uid),
                limit(500),
              ),
            ),
          ]);
          if (!freshUserSnap.exists()) {
            throw new Error('Akaunti yako haijapatikana. Tafadhali ingia tena.');
          }
          const freshData = freshUserSnap.data() as Record<string, unknown>;
          const freshActivationStatus = String(freshData.activationStatus ?? 'unpaid');
          const freshBalance =
            typeof freshData.balance === 'number' && Number.isFinite(freshData.balance)
              ? Math.max(0, freshData.balance)
              : 0;
          const freshCommissionEarned =
            typeof freshData.commissionEarned === 'number' &&
            Number.isFinite(freshData.commissionEarned)
              ? Math.max(0, freshData.commissionEarned)
              : 0;
          const freshPhone =
            typeof freshData.phone === 'string' && freshData.phone.trim()
              ? freshData.phone.trim()
              : profile.phone;

          if (freshActivationStatus !== 'active') {
            throw new Error(
              'Akaunti yako bado haijawashwa. Lipia package yako kwanza ili uweze kutoa pesa za kamisheni.',
            );
          }

          if (freshBalance < totalDeducted) {
            throw new Error(
              `Salio halitoshi: kiasi pamoja na makato ni TSh ${totalDeducted.toLocaleString('en-US')}.`,
            );
          }

          const freshWithdrawals: WithdrawRecord[] = freshWithdrawalsSnap.docs.map((docSnap) => {
            const d = docSnap.data();
            const rawAmount = typeof d.amount === 'number' ? d.amount : 0;
            const storedFee = typeof d.fee === 'number' ? d.fee : undefined;
            const storedNet = typeof d.netAmount === 'number' ? d.netAmount : undefined;
            const { feeAmount: wFee, netAmount: wNet } = getWithdrawBreakdown(
              rawAmount,
              storedFee,
              storedNet,
            );
            return {
              id: String(d.id ?? docSnap.id),
              amount: rawAmount,
              fee: wFee,
              netAmount: wNet,
              payoutSource: d.payoutSource === 'video_special' ? 'video_special' : 'referral',
              date: timestampToIso(d.createdAt),
              status:
                d.status === 'approved'
                  ? 'approved'
                  : d.status === 'cancelled'
                    ? 'cancelled'
                    : 'pending',
            };
          });

          const approvedReferralWithdrawalsSum = freshWithdrawals
            .filter((w) => w.status === 'approved' && w.payoutSource !== 'video_special')
            .reduce((sum, w) => sum + w.amount, 0);
          const pendingReferralWithdrawalsSum = freshWithdrawals
            .filter((w) => w.status === 'pending' && w.payoutSource !== 'video_special')
            .reduce((sum, w) => sum + w.amount, 0);
          const remainingCommission = Math.max(
            0,
            freshCommissionEarned - approvedReferralWithdrawalsSum - pendingReferralWithdrawalsSum,
          );

          const payoutSource = 'referral' as const;

          if (totalDeducted > remainingCommission) {
            const pendingNote =
              pendingReferralWithdrawalsSum > 0
                ? ` (TSh ${pendingReferralWithdrawalsSum.toLocaleString('en-US')} tayari ipo kwenye maombi yanayosubiri/pending.)`
                : '';
            throw new Error(
              `Kamisheni yako ya referral inayoweza kutoka ni TSh ${remainingCommission.toLocaleString('en-US')} pekee${pendingNote} Pamoja na makato unahitaji TSh ${totalDeducted.toLocaleString('en-US')}. Fedha za video hazitoki — alika marafiki zaidi kuongeza kamisheni.`,
            );
          }

          const userRef = doc(db, 'users', uid);
          const wdRef = doc(db, 'users', uid, 'withdrawals', txId);
          const nextBalance = await runTransaction(db, async (tx) => {
            const txUserSnap = await tx.get(userRef);
            if (!txUserSnap.exists()) {
              throw new Error('Akaunti yako haijapatikana. Tafadhali ingia tena.');
            }
            const txData = txUserSnap.data() as Record<string, unknown>;
            if (String(txData.activationStatus ?? 'unpaid') !== 'active') {
              throw new Error(
                'Akaunti yako bado haijawashwa. Lipia package yako kwanza ili uweze kutoa pesa za kamisheni.',
              );
            }
            const txProfit =
              typeof txData.profit === 'number' && Number.isFinite(txData.profit)
                ? Math.max(0, txData.profit)
                : 0;
            const txBalance =
              typeof txData.balance === 'number' && Number.isFinite(txData.balance)
                ? Math.min(Math.max(0, txData.balance), txProfit)
                : 0;
            const txCommEarned =
              typeof txData.commissionEarned === 'number' &&
              Number.isFinite(txData.commissionEarned)
                ? Math.max(0, txData.commissionEarned)
                : 0;
            const txPhone =
              typeof txData.phone === 'string' && txData.phone.trim()
                ? txData.phone.trim()
                : freshPhone;
            const txRemainingComm = Math.max(
              0,
              txCommEarned - approvedReferralWithdrawalsSum - pendingReferralWithdrawalsSum,
            );
            if (txBalance < totalDeducted) {
              throw new Error(
                `Salio halitoshi: kiasi pamoja na makato ni TSh ${totalDeducted.toLocaleString('en-US')}.`,
              );
            }
            if (totalDeducted > txRemainingComm) {
              throw new Error(
                `Kamisheni yako ya referral inayoweza kutoka ni TSh ${txRemainingComm.toLocaleString('en-US')} pekee. Fedha za video hazitoki.`,
              );
            }
            const updatedBalance = Math.max(0, txBalance - totalDeducted);
            tx.set(wdRef, {
              id: txId,
              userId: uid,
              amount: totalDeducted,
              fee: feeAmount,
              netAmount: payoutAmount,
              payoutSource,
              phone: txPhone,
              status: 'pending',
              createdAt: serverTimestamp(),
            });
            tx.update(userRef, {
              balance: updatedBalance,
              updatedAt: serverTimestamp(),
            });
            return updatedBalance;
          });

          const newRecord: WithdrawRecord = {
            id: txId,
            amount: totalDeducted,
            fee: feeAmount,
            netAmount: payoutAmount,
            payoutSource,
            date: new Date().toISOString(),
            status: 'pending',
          };
          const nextWithdrawals = [newRecord, ...freshWithdrawals].sort(
            (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
          );
          setMemberWithdrawals(nextWithdrawals);
          writeMemberAuxCache(uid, { withdrawals: nextWithdrawals });
          setProfile((prev) => (prev ? { ...prev, balance: nextBalance } : prev));
        } catch (error) {
          if (isFirestoreQuotaError(error)) {
            setQuotaExceeded(true);
            throw new Error(
              'System Under Maintenance: Mfumo upo kwenye maboresho mafupi ya muda. Tafadhali jaribu tena baadaye.',
            );
          }
          if (isFirestoreUnavailableError(error)) {
            throw new Error(
              'Mtandao haupatikani kwa muda. Hakikisha intaneti iko sawa kisha jaribu tena.',
            );
          }
          if (
            error instanceof Error &&
            !error.message.startsWith('{') &&
            !error.message.startsWith('Firebase:') &&
            !('code' in error)
          ) {
            throw error;
          }
          handleFirestoreError(error, OperationType.WRITE, batchPath);
        }
        return;
      }

      const record: WithdrawRecord = {
        id: txId,
        amount: totalDeducted,
        fee: feeAmount,
        netAmount: payoutAmount,
        payoutSource: 'referral',
        date: new Date().toISOString(),
        status: 'pending',
      };
      setGuestWallet((prev) => ({
        ...prev,
        balance: Math.max(0, prev.balance - totalDeducted),
        withdrawHistory: [record, ...prev.withdrawHistory],
      }));
    },
    [dbMode, isImpersonating, profile],
  );

  const loadNeonProfileSnapshot = useCallback(async () => {
    const { status, data } = await neonMemberGetProfile();
    if (status === 200 && data?.ok && data.profile) {
      setQuotaExceeded(false);
      setProfile(data.profile);
      setMemberWithdrawals(
        (data.withdrawals ?? []).map((w) => {
          const { feeAmount, netAmount } = getWithdrawBreakdown(w.amount, w.fee, w.netAmount);
          return {
            id: w.id,
            amount: w.amount,
            fee: feeAmount,
            netAmount,
            payoutSource: w.payoutSource === 'video_special' ? 'video_special' : 'referral',
            date: w.createdAt,
            status: w.status,
          };
        }),
      );
      setWithdrawalsLoaded(true);
      setCommissions(data.commissions ?? []);
      const tList = data.teamMembers ?? [];
      setTeamByLevel({
        l1: tList.filter((t) => t.level === 1),
        l2: tList.filter((t) => t.level === 2),
        l3: tList.filter((t) => t.level === 3),
      });
      return true;
    }
    return false;
  }, []);

  const refreshMemberData = useCallback(async () => {
    setQuotaExceeded(false);
    const uid = effectiveUid;
    if (!uid) return;
    const latestMode = await fetchDbBackendMode(true).catch(() => dbMode);
    setDbMode(latestMode);
    setDbModeChecked(true);
    if (latestMode === 'neon' && !isImpersonating) {
      await loadNeonProfileSnapshot().catch(() => {});
      return;
    }
    clearMemberAuxCache(uid);
    teamLoadedForUidRef.current = null;
    lastTeamTabFetchAtRef.current = 0;
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (snap.exists()) {
        const mapped = mapUserDocToProfile(uid, snap.data() as Record<string, unknown>);
        setProfile(mapped);
        if (mapped.activationStatus === 'active') {
          teamLoadedForUidRef.current = uid;
          lastTeamTabFetchAtRef.current = Date.now();
          await fetchTeamData(uid, true);
        }
      }
    } catch (error) {
      if (isFirestoreQuotaError(error)) {
        setQuotaExceeded(true);
        return;
      }
      if (!isFirestoreUnavailableError(error)) {
        handleFirestoreError(error, OperationType.GET, `users/${uid}`);
      }
    }
    await Promise.allSettled([fetchWithdrawals(uid), fetchCommissions(uid)]);
  }, [dbMode, effectiveUid, fetchWithdrawals, fetchCommissions, fetchTeamData, isImpersonating, loadNeonProfileSnapshot]);

  const refreshWithdrawals = useCallback(async () => {
    const uid = effectiveUid;
    if (!uid) return;
    if (dbMode === 'neon' && !isImpersonating) {
      await loadNeonProfileSnapshot().catch(() => {});
      return;
    }
    if (quotaExceeded) return;
    clearMemberAuxCache(uid);
    await fetchWithdrawals(uid);
  }, [dbMode, effectiveUid, isImpersonating, loadNeonProfileSnapshot, quotaExceeded, fetchWithdrawals]);

  const refreshTeamData = useCallback(async () => {
    const uid = effectiveUid;
    if (!uid || profile?.activationStatus !== 'active') return;
    if (dbMode === 'neon' && !isImpersonating) {
      await loadNeonProfileSnapshot().catch(() => {});
      return;
    }
    if (quotaExceeded) return;
    clearMemberAuxCache(uid);
    lastTeamTabFetchAtRef.current = Date.now();
    try {
      await fetchTeamData(uid, true);
    } catch (error) {
      if (isFirestoreQuotaError(error)) {
        setQuotaExceeded(true);
        return;
      }
      if (!isFirestoreUnavailableError(error)) {
        console.error('Failed to refresh team data:', error);
      }
    }
  }, [dbMode, effectiveUid, isImpersonating, loadNeonProfileSnapshot, quotaExceeded, profile?.activationStatus, fetchTeamData]);

  const logout = useCallback(async () => {
    await signOut(auth);
  }, []);

  const teamMembers = [...teamByLevel.l1, ...teamByLevel.l2, ...teamByLevel.l3].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  return {
    firebaseUser,
    authReady,
    profileLoading,
    quotaExceeded,
    isImpersonating,
    profile,
    capturedRef,
    needsProfileSetup: Boolean(
      !isImpersonating &&
        authReady &&
        firebaseUser &&
        !profileLoading &&
        !creatingProfile &&
        !profile &&
        !quotaExceeded,
    ),
    profit: profile ? profile.profit : guestWallet.profit,
    balance: profile ? profile.balance : guestWallet.balance,
    videoProfit: profile
      ? Math.max(0, profile.profit - profile.commissionEarned)
      : guestWallet.profit,
    withdrawalsLoaded: profile ? withdrawalsLoaded : true,
    watchedIds: profile ? profile.watchedIds : guestWallet.watchedIds,
    withdrawHistory: profile ? memberWithdrawals : guestWallet.withdrawHistory,
    commissions,
    teamMembers,
    refreshMemberData,
    refreshWithdrawals,
    refreshTeamData,
    signUpWithUsername,
    signInWithUsername,
    signInWithGoogle,
    completeGoogleProfile,
    updateMemberProfile,
    updateSelectedPackage,
    markPaymentPending,
    markActivated,
    creditReward,
    recordWithdrawAttempt,
    logout,
  };
}
