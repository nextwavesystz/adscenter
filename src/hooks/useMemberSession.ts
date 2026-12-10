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
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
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
const REF_CAPTURE_KEY = 'adscenter_invited_by_v1';
export const SESSION_HINT_KEY = 'adscenter_has_session_v1';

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
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const queryRef = params.get('ref');
    const pathMatch = window.location.pathname.match(/\/ref\/([^/?#]+)/i);
    const rawRef = queryRef || (pathMatch ? pathMatch[1] : '');
    if (rawRef) {
      const clean = normalizeUsername(rawRef);
      if (clean.length >= 3 && clean.length <= 24) {
        window.localStorage.setItem(REF_CAPTURE_KEY, clean);
        return clean;
      }
    }
    const stored = window.localStorage.getItem(REF_CAPTURE_KEY);
    return stored ? normalizeUsername(stored) : '';
  } catch {
    return '';
  }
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
    profit: typeof data.profit === 'number' ? data.profit : 0,
    balance: typeof data.balance === 'number' ? data.balance : 0,
    watchedIds: Array.isArray(data.watchedIds)
      ? data.watchedIds.filter((id): id is number => typeof id === 'number')
      : [],
    videoWithdrawAllowed: data.videoWithdrawAllowed === true,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt ?? data.createdAt),
  };
}

const OWNER_ADMIN_EMAIL = 'nextwavestore322@gmail.com';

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
  const [commissions, setCommissions] = useState<CommissionRecord[]>([]);
  const [teamByLevel, setTeamByLevel] = useState<{
    l1: TeamMemberRecord[];
    l2: TeamMemberRecord[];
    l3: TeamMemberRecord[];
  }>({ l1: [], l2: [], l3: [] });
  const [capturedRef, setCapturedRef] = useState<string>(captureUrlRef);
  const [guestWallet, setGuestWallet] = useState<GuestWalletState>(loadGuestWallet);
  const [welcomeSmsNotice, setWelcomeSmsNotice] = useState<{
    status: 'idle' | 'sending' | 'sent' | 'error';
    phone?: string;
    detail?: string;
  }>({ status: 'idle' });
  const claimingIdsRef = useRef<Set<string>>(new Set());
  const teamLoadedForUidRef = useRef<string | null>(null);
  const lastCommissionSumRef = useRef<number | null>(null);
  const welcomeSmsInFlightUidRef = useRef<string | null>(null);
  const welcomeSmsDoneUidsRef = useRef<Set<string>>(new Set());
  const firebaseUid = firebaseUser?.uid ?? null;
  const isImpersonating = Boolean(
    options?.impersonateVerified &&
      options?.impersonateUid &&
      firebaseUser?.email?.toLowerCase() === OWNER_ADMIN_EMAIL &&
      firebaseUser.emailVerified !== false,
  );
  const effectiveUid = isImpersonating ? options!.impersonateUid! : firebaseUid;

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
        setCommissions([]);
        setTeamByLevel({ l1: [], l2: [], l3: [] });
        setQuotaExceeded(false);
        teamLoadedForUidRef.current = null;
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
      const snap = await getDocs(
        query(
          collection(db, 'users', uid, 'withdrawals'),
          where('userId', '==', uid),
          limit(50),
        ),
      );
      const items: WithdrawRecord[] = snap.docs.map((docSnap) => {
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
          status: d.status === 'approved' ? 'approved' : 'pending',
        };
      });
      items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      setMemberWithdrawals(items);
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
      const snap = await getDocs(
        query(
          collection(db, 'commissions'),
          where('recipientUid', '==', uid),
          limit(50),
        ),
      );
      const items: CommissionRecord[] = snap.docs.map((docSnap) => {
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

  const fetchTeamData = useCallback(async (uid: string) => {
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

    const [r1, r2, r3] = await Promise.allSettled([
      getDocs(query(collection(db, 'team_members'), where('upline1Uid', '==', uid), limit(100))),
      getDocs(query(collection(db, 'team_members'), where('upline2Uid', '==', uid), limit(100))),
      getDocs(query(collection(db, 'team_members'), where('upline3Uid', '==', uid), limit(100))),
    ]);

    const results = [r1, r2, r3];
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

    setTeamByLevel({
      l1: r1.status === 'fulfilled' ? mapTeamSnap(r1.value.docs, 1) : [],
      l2: r2.status === 'fulfilled' ? mapTeamSnap(r2.value.docs, 2) : [],
      l3: r3.status === 'fulfilled' ? mapTeamSnap(r3.value.docs, 3) : [],
    });
  }, []);

  // Single lightweight live profile listener + bounded one-time reads for withdrawals/commissions
  useEffect(() => {
    if (!enabled || !authReady || !effectiveUid || quotaExceeded) {
      if (!enabled) {
        setProfileLoading(false);
      }
      return;
    }

    setProfileLoading(true);
    setMemberWithdrawals([]);
    setCommissions([]);
    setTeamByLevel({ l1: [], l2: [], l3: [] });
    teamLoadedForUidRef.current = null;
    lastCommissionSumRef.current = null;

    const userPath = `users/${effectiveUid}`;
    const userRef = doc(db, 'users', effectiveUid);

    const unsubProfile = onSnapshot(
      userRef,
      (snap) => {
        setProfileLoading(false);
        if (!snap.exists()) {
          setProfile(null);
          return;
        }
        setProfile(mapUserDocToProfile(effectiveUid, snap.data() as Record<string, unknown>));
      },
      (error) => {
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

    void fetchWithdrawals(effectiveUid).catch((err) => {
      console.error(err);
    });
    void fetchCommissions(effectiveUid).catch((err) => {
      console.error(err);
    });

    return () => {
      unsubProfile();
    };
  }, [enabled, authReady, effectiveUid, quotaExceeded, fetchWithdrawals, fetchCommissions]);

  // Only load team_members once on login for active members (keeps Updates bell badge accurate)
  const profileActivationStatus = profile?.activationStatus;
  useEffect(() => {
    if (
      !enabled ||
      !authReady ||
      !effectiveUid ||
      quotaExceeded ||
      profileActivationStatus !== 'active'
    ) {
      return;
    }
    if (teamLoadedForUidRef.current === effectiveUid) return;
    teamLoadedForUidRef.current = effectiveUid;
    void fetchTeamData(effectiveUid).catch((err) => {
      console.error(err);
    });
  }, [enabled, authReady, effectiveUid, quotaExceeded, profileActivationStatus, fetchTeamData]);

  // Auto-refresh team & commissions whenever commissionEarned changes on profile
  const profileCommissionEarned = profile?.commissionEarned;
  useEffect(() => {
    if (
      !enabled ||
      !authReady ||
      !effectiveUid ||
      quotaExceeded ||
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
      void Promise.allSettled([fetchTeamData(effectiveUid), fetchCommissions(effectiveUid)]);
    }
  }, [
    enabled,
    authReady,
    effectiveUid,
    quotaExceeded,
    profileActivationStatus,
    profileCommissionEarned,
    fetchTeamData,
    fetchCommissions,
  ]);

  // Keep direct Level 1 referrals live-synced so the top Bell badge updates immediately when someone registers via your direct link
  useEffect(() => {
    if (
      !enabled ||
      !authReady ||
      !effectiveUid ||
      quotaExceeded ||
      profileActivationStatus !== 'active'
    ) {
      return;
    }

    const mapLiveL1 = (
      docs: Array<{ id: string; data: () => Record<string, unknown> }>,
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
          level: 1,
          invitedByCode: typeof d.invitedByCode === 'string' ? d.invitedByCode : undefined,
          createdAt: timestampToIso(d.createdAt),
          updatedAt: timestampToIso(d.updatedAt ?? d.createdAt),
        };
      });

    const unsub1 = onSnapshot(
      query(collection(db, 'team_members'), where('upline1Uid', '==', effectiveUid), limit(100)),
      (snap) => setTeamByLevel((prev) => ({ ...prev, l1: mapLiveL1(snap.docs) })),
      (err) => {
        if (isFirestoreUnavailableError(err)) return;
        if (isFirestoreQuotaError(err)) {
          setQuotaExceeded(true);
          console.warn('Firestore daily quota exceeded on live L1 listener.');
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'team_members');
      },
    );

    return () => {
      unsub1();
    };
  }, [enabled, authReady, effectiveUid, quotaExceeded, profileActivationStatus]);

  // Automatic live sync for L2/L3 & commissions ONLY while user is viewing Updates & Timu Yangu (unsubscribes on exit)
  useEffect(() => {
    if (
      !enabled ||
      !liveTeamSync ||
      !authReady ||
      !effectiveUid ||
      quotaExceeded ||
      profileActivationStatus !== 'active'
    ) {
      return;
    }

    const mapLiveTeam = (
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

    const handleLiveError = (error: unknown, path: string) => {
      if (isFirestoreUnavailableError(error)) return;
      if (isFirestoreQuotaError(error)) {
        setQuotaExceeded(true);
        console.warn(`Firestore daily quota exceeded on live ${path} listener.`);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, path);
    };

    const unsub2 = onSnapshot(
      query(collection(db, 'team_members'), where('upline2Uid', '==', effectiveUid), limit(100)),
      (snap) => setTeamByLevel((prev) => ({ ...prev, l2: mapLiveTeam(snap.docs, 2) })),
      (err) => handleLiveError(err, 'team_members'),
    );
    const unsub3 = onSnapshot(
      query(collection(db, 'team_members'), where('upline3Uid', '==', effectiveUid), limit(100)),
      (snap) => setTeamByLevel((prev) => ({ ...prev, l3: mapLiveTeam(snap.docs, 3) })),
      (err) => handleLiveError(err, 'team_members'),
    );
    const unsubComms = onSnapshot(
      query(collection(db, 'commissions'), where('recipientUid', '==', effectiveUid), limit(50)),
      (snap) => {
        const items: CommissionRecord[] = snap.docs.map((docSnap) => {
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
      },
      (err) => handleLiveError(err, 'commissions'),
    );

    return () => {
      unsub2();
      unsub3();
      unsubComms();
    };
  }, [enabled, liveTeamSync, authReady, effectiveUid, quotaExceeded, profileActivationStatus]);

  // Lightweight once-per-day activity touch (Tanzania EAT) so Today Active Users reflects logins/visits too
  const activityPingedDayRef = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || isImpersonating || quotaExceeded || !auth.currentUser || !profile) return;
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

  // Atomically claim any earned referral commissions into user's wallet
  useEffect(() => {
    if (!enabled || isImpersonating || quotaExceeded || !auth.currentUser || !profile) return;
    const pending = commissions.find(
      (c) => c.status === 'earned' && !claimingIdsRef.current.has(c.id),
    );
    if (!pending) return;

    claimingIdsRef.current.add(pending.id);
    const uid = auth.currentUser.uid;
    const claimPath = `commissions/${pending.id}`;

    (async () => {
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'commissions', pending.id), {
          status: 'claimed',
          claimedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'users', uid), {
          commissionEarned: profile.commissionEarned + pending.amount,
          profit: profile.profit + pending.amount,
          balance: profile.balance + pending.amount,
          lastClaimedCommissionId: pending.id,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        setCommissions((prev) =>
          prev.map((c) => (c.id === pending.id ? { ...c, status: 'claimed' } : c)),
        );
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

  const sendWelcomeSmsNow = useCallback(
    async (phoneValue?: string, usernameValue?: string, userOverride?: FirebaseUser | null) => {
      const currentUser = userOverride ?? auth.currentUser;
      const uid = currentUser?.uid || profile?.uid || '';
      const targetPhone = normalizeTzPhone(phoneValue || profile?.phone || '');
      if (!targetPhone || !uid) return;

      if (welcomeSmsDoneUidsRef.current.has(uid)) return;
      if (welcomeSmsInFlightUidRef.current === uid) return;

      try {
        if (window.localStorage.getItem(`adscenter_welcome_sms_sent_${uid}`) === '1') {
          welcomeSmsDoneUidsRef.current.add(uid);
          return;
        }
        window.localStorage.setItem(`adscenter_welcome_sms_pending_${uid}`, targetPhone);
      } catch {
        // Ignore storage errors
      }

      welcomeSmsInFlightUidRef.current = uid;
      setWelcomeSmsNotice({ status: 'sending', phone: targetPhone });

      try {
        let idToken = currentUser ? await currentUser.getIdToken().catch(() => '') : '';
        if (!idToken) {
          await new Promise((resolve) => window.setTimeout(resolve, 1500));
          const refreshedUser = userOverride ?? auth.currentUser;
          idToken = refreshedUser ? await refreshedUser.getIdToken(true).catch(() => '') : '';
        }
        if (!idToken) {
          setWelcomeSmsNotice({ status: 'idle' });
          return;
        }

        const attemptSend = async (token: string) => {
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 16000);
          try {
            const smsRes = await fetch('/api/till/welcome-sms', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                phone: targetPhone,
                username: usernameValue || profile?.username || '',
              }),
              keepalive: true,
              signal: controller.signal,
            });
            const smsJson = (await smsRes.json().catch(() => null)) as {
              ok?: boolean;
              skipped?: boolean;
              error?: string;
            } | null;
            return { ok: smsRes.ok, status: smsRes.status, json: smsJson };
          } finally {
            window.clearTimeout(timeoutId);
          }
        };

        // Automated staggered delivery loop: fires immediately, then retries automatically at +2s, +3s, +5s
        const retryDelaysMs = [0, 2000, 3000, 5000];
        let delivered = false;
        let skipped = false;
        let lastErrMsg = '';
        let activeToken = idToken;

        for (let i = 0; i < retryDelaysMs.length; i++) {
          if (retryDelaysMs[i] > 0) {
            await new Promise((resolve) => window.setTimeout(resolve, retryDelaysMs[i]));
            const activeUser = userOverride ?? auth.currentUser;
            if (activeUser) {
              activeToken = await activeUser.getIdToken(i >= 1).catch(() => activeToken);
            }
          }

          const res = await attemptSend(activeToken).catch(() => null);
          if (res?.json?.ok) {
            delivered = true;
            break;
          }
          if (res?.json?.skipped) {
            skipped = true;
            break;
          }
          if (res?.status === 400) {
            lastErrMsg = res.json?.error || 'Namba ya simu si sahihi.';
            break;
          }
          lastErrMsg =
            res?.json?.error ||
            (res ? `HTTP ${res.status}` : 'Tatizo la muda la mtandao');
        }

        if (delivered) {
          welcomeSmsDoneUidsRef.current.add(uid);
          try {
            window.localStorage.setItem(`adscenter_welcome_sms_sent_${uid}`, '1');
            window.localStorage.removeItem(`adscenter_welcome_sms_pending_${uid}`);
          } catch {
            // Ignore storage errors
          }
          setWelcomeSmsNotice({ status: 'sent', phone: targetPhone });
        } else if (skipped) {
          welcomeSmsDoneUidsRef.current.add(uid);
          setWelcomeSmsNotice({ status: 'idle' });
        } else {
          if (lastErrMsg) {
            console.warn('Welcome SMS auto-delivery pending:', lastErrMsg);
          }
          setWelcomeSmsNotice({ status: 'idle' });
        }
      } catch {
        setWelcomeSmsNotice({ status: 'idle' });
      } finally {
        if (welcomeSmsInFlightUidRef.current === uid) {
          welcomeSmsInFlightUidRef.current = null;
        }
      }
    },
    [profile?.phone, profile?.uid, profile?.username],
  );

  // Automatic safety trigger once payment details screen is loaded for a newly registered unpaid member
  useEffect(() => {
    if (!enabled || isImpersonating || !profile || !auth.currentUser) return;
    if (profile.activationStatus !== 'unpaid') return;
    const uid = profile.uid;
    if (auth.currentUser.uid !== uid) return;
    if (welcomeSmsDoneUidsRef.current.has(uid) || welcomeSmsInFlightUidRef.current === uid) return;

    let hasSent = false;
    let hasPendingPhone = '';
    try {
      hasSent = window.localStorage.getItem(`adscenter_welcome_sms_sent_${uid}`) === '1';
      hasPendingPhone = window.localStorage.getItem(`adscenter_welcome_sms_pending_${uid}`) || '';
    } catch {
      // Ignore storage errors
    }
    if (hasSent) {
      welcomeSmsDoneUidsRef.current.add(uid);
      return;
    }

    const createdMs = profile.createdAt ? new Date(profile.createdAt).getTime() : 0;
    const isFreshRegistration = createdMs > 0 && Date.now() - createdMs <= 3 * 60 * 1000;

    if (hasPendingPhone || isFreshRegistration) {
      const timerId = window.setTimeout(() => {
        void sendWelcomeSmsNow(hasPendingPhone || profile.phone, profile.username, auth.currentUser);
      }, 600);
      return () => window.clearTimeout(timerId);
    }
  }, [enabled, isImpersonating, profile, sendWelcomeSmsNow]);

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

      const rawInvite = normalizeUsername(capturedRef || payload.invitedByCode || '');
      if (rawInvite && rawInvite !== cleanUsername && rawInvite.length >= 3) {
        try {
          const ref1Snap = await getDoc(doc(db, 'referrals', rawInvite));
          if (ref1Snap.exists()) {
            const d1 = ref1Snap.data();
            const uid1 = String(d1.ownerUid ?? '');
            if (uid1 && uid1 !== uid) {
              validParentCode = rawInvite;
              upline1Uid = uid1;

              const p2Code = typeof d1.parentCode === 'string' ? d1.parentCode : '';
              if (p2Code) {
                const ref2Snap = await getDoc(doc(db, 'referrals', p2Code));
                if (ref2Snap.exists()) {
                  const d2 = ref2Snap.data();
                  const uid2 = String(d2.ownerUid ?? '');
                  if (uid2 && uid2 !== uid && uid2 !== uid1) {
                    upline2Uid = uid2;

                    const p3Code = typeof d2.parentCode === 'string' ? d2.parentCode : '';
                    if (p3Code) {
                      const ref3Snap = await getDoc(doc(db, 'referrals', p3Code));
                      if (ref3Snap.exists()) {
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

      const seedProfit = Math.max(0, Math.round(guestWallet.profit));
      const seedBalance = Math.max(0, Math.round(guestWallet.balance));
      const seedWatched = guestWallet.watchedIds
        .filter((id) => Number.isInteger(id) && id > 0)
        .slice(0, 100);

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

        await batch.commit();

        // Trigger Nuntio welcome/payment-reminder SMS automatically right as signup finishes
        void sendWelcomeSmsNow(normalizedPhone, cleanUsername, auth.currentUser);
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, userPath);
      }
    },
    [capturedRef, guestWallet.balance, guestWallet.profit, guestWallet.watchedIds, sendWelcomeSmsNow],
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

      const existingRef = await getDoc(doc(db, 'referrals', cleanUsername)).catch(() => null);
      if (existingRef?.exists()) {
        throw new Error(
          'Username hii tayari inatumika. Chagua username nyingine mpya au ingia kwenye akaunti yako.',
        );
      }

      const authEmail = identifierToAuthEmail(cleanUsername);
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
          await cred.user.delete().catch(() => signOut(auth).catch(() => {}));
          throw err;
        }
      } finally {
        setCreatingProfile(false);
      }
    },
    [createProfileDoc],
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
      setCreatingProfile(true);
      try {
        await createProfileDoc(auth.currentUser.uid, payload);
      } finally {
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
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    [isImpersonating, profile, syncTeamMemberFields],
  );

  const updateSelectedPackage = useCallback(
    async (packageId: PackageId) => {
      if (isImpersonating) {
        throw new Error('Upo kwenye hali ya ukaguzi wa Admin. Rudi Admin Portal kubadili kifurushi.');
      }
      if (!auth.currentUser || !profile || profile.activationStatus === 'active') return;
      const userPath = `users/${auth.currentUser.uid}`;
      try {
        await updateDoc(doc(db, 'users', auth.currentUser.uid), {
          packageId,
          updatedAt: serverTimestamp(),
        });
        await syncTeamMemberFields(auth.currentUser.uid, { packageId });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    [isImpersonating, profile, syncTeamMemberFields],
  );

  const markPaymentPending = useCallback(
    async (orderId: string, packageId: PackageId) => {
      if (isImpersonating) {
        throw new Error('Upo kwenye hali ya ukaguzi wa Admin. Huwezi kuanzisha malipo ya mteja.');
      }
      if (!auth.currentUser || !profile) return;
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
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    [isImpersonating, profile, syncTeamMemberFields],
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
      const userPath = `users/${uid}`;

      try {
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
            updatedAt: serverTimestamp(),
          });
        }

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
        handleFirestoreError(error, OperationType.WRITE, userPath);
      }
    },
    [isImpersonating, profile, syncTeamMemberFields],
  );

  const creditReward = useCallback(
    async (videoId: number, amount: number) => {
      if (isImpersonating) return;
      const safeAmount = Math.min(10000, Math.max(0, Math.round(amount)));
      if (safeAmount <= 0) return;

      if (auth.currentUser && profile) {
        const userPath = `users/${auth.currentUser.uid}`;
        const nextWatched = profile.watchedIds.includes(videoId)
          ? profile.watchedIds
          : [...profile.watchedIds, videoId].slice(0, 100);
        try {
          await updateDoc(doc(db, 'users', auth.currentUser.uid), {
            profit: profile.profit + safeAmount,
            balance: profile.balance + safeAmount,
            watchedIds: nextWatched,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, userPath);
        }
        return;
      }

      setGuestWallet((prev) => ({
        ...prev,
        profit: prev.profit + safeAmount,
        balance: prev.balance + safeAmount,
        watchedIds: prev.watchedIds.includes(videoId)
          ? prev.watchedIds
          : [...prev.watchedIds, videoId],
      }));
    },
    [isImpersonating, profile],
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
        if (profile.balance < totalDeducted) {
          throw new Error(
            `Salio halitoshi: kiasi pamoja na makato ni TSh ${totalDeducted.toLocaleString('en-US')}.`,
          );
        }
        const approvedReferralWithdrawalsSum = memberWithdrawals
          .filter((w) => w.status === 'approved' && w.payoutSource !== 'video_special')
          .reduce((sum, w) => sum + w.amount, 0);
        const remainingCommission = Math.max(
          0,
          profile.commissionEarned - approvedReferralWithdrawalsSum,
        );
        const payoutSource: 'referral' | 'video_special' =
          profile.videoWithdrawAllowed === true && remainingCommission < totalDeducted
            ? 'video_special'
            : 'referral';
        const batchPath = `users/${auth.currentUser.uid}/withdrawals/${txId}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', auth.currentUser.uid, 'withdrawals', txId), {
            id: txId,
            userId: auth.currentUser.uid,
            amount: totalDeducted,
            fee: feeAmount,
            netAmount: payoutAmount,
            payoutSource,
            phone: profile.phone,
            status: 'pending',
            createdAt: serverTimestamp(),
          });
          batch.update(doc(db, 'users', auth.currentUser.uid), {
            balance: Math.max(0, profile.balance - totalDeducted),
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
          setMemberWithdrawals((prev) => [
            {
              id: txId,
              amount: totalDeducted,
              fee: feeAmount,
              netAmount: payoutAmount,
              payoutSource,
              date: new Date().toISOString(),
              status: 'pending',
            },
            ...prev,
          ]);
        } catch (error) {
          if (isFirestoreQuotaError(error)) {
            setQuotaExceeded(true);
            throw new Error(
              'Kikomo cha matumizi ya database kwa leo kimefikiwa. Tafadhali jaribu tena baadaye.',
            );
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
    [isImpersonating, profile, memberWithdrawals],
  );

  const refreshMemberData = useCallback(async () => {
    setQuotaExceeded(false);
    const uid = effectiveUid;
    if (!uid) return;
    teamLoadedForUidRef.current = null;
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (snap.exists()) {
        const mapped = mapUserDocToProfile(uid, snap.data() as Record<string, unknown>);
        setProfile(mapped);
        if (mapped.activationStatus === 'active') {
          teamLoadedForUidRef.current = uid;
          await fetchTeamData(uid);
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
  }, [effectiveUid, fetchWithdrawals, fetchCommissions, fetchTeamData]);

  const refreshWithdrawals = useCallback(async () => {
    const uid = effectiveUid;
    if (!uid || quotaExceeded) return;
    await fetchWithdrawals(uid);
  }, [effectiveUid, quotaExceeded, fetchWithdrawals]);

  const refreshTeamData = useCallback(async () => {
    const uid = effectiveUid;
    if (!uid || quotaExceeded || profile?.activationStatus !== 'active') return;
    await fetchTeamData(uid);
  }, [effectiveUid, quotaExceeded, profile?.activationStatus, fetchTeamData]);

  const logout = useCallback(async () => {
    setWelcomeSmsNotice({ status: 'idle' });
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
    watchedIds: profile ? profile.watchedIds : guestWallet.watchedIds,
    withdrawHistory: profile ? memberWithdrawals : guestWallet.withdrawHistory,
    commissions,
    teamMembers,
    refreshMemberData,
    refreshWithdrawals,
    refreshTeamData,
    welcomeSmsNotice,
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
