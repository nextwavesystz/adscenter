import {
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  collectionGroup,
  deleteField,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type FieldValue,
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  Activity,
  AlertCircle,
  ArrowDownCircle,
  ArrowLeft,
  ArrowRightLeft,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Phone,
  Power,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatTsh } from '../constants/config';
import { getWithdrawBreakdown } from '../constants/withdrawFees';
import {
  getPackageById,
  PACKAGE_COMMISSIONS,
  PACKAGE_RANK,
  PAYMENT_PACKAGES,
  type PackageId,
} from '../constants/packages';
import type { CommissionRecord, MemberProfile } from '../hooks/useMemberSession';
import {
  auth,
  db,
  googleProvider,
  isFirestoreQuotaError,
  isFirestoreUnavailableError,
} from '../lib/firebase';
import {
  clearLegacyAdminLocalSnapshots,
  idbGetAdminSnapshot,
  idbSetAdminSnapshot,
} from '../utils/adminSnapshotDb';
import { OS_SPRING_CONTROL, OS_SPRING_ELASTIC, OS_SPRING_PAGE, OS_SPRING_SOFT, triggerHapticTap } from '../utils/motion';
import { hashPhoneForRefLock, NO_REF_SENTINEL } from '../utils/referralLock';
import { AdminTillSmsPanel } from './AdminTillSmsPanel';
import { AdminNeonPanel } from './AdminNeonPanel';
import { LiveSpringCard } from './LiveSpringCard';
import { OneUITabButton } from './OneUITabButton';
import {
  fetchDbBackendMode,
  getLastConfirmedDbBackendMode,
  neonAdminActivate,
  neonAdminGetOverview,
  neonAdminReconcileCommission,
  neonAdminWithdrawalDecision,
  type DbBackendMode,
} from '../lib/neonClient';

const OWNER_ADMIN_EMAIL = 'nextwavestore322@gmail.com';

interface AdminOrderRow {
  orderId: string;
  status: string;
  paymentStatus?: string;
  amount: number;
  phone: string;
  packageId: string;
  username?: string | null;
  activatedByUsername?: string | null;
  reference?: string | null;
  transId?: string | null;
  channel?: string | null;
  updatedAt: string;
}

interface AdminWithdrawalRow {
  id: string;
  userId: string;
  amount: number;
  fee: number;
  netAmount: number;
  payoutSource: 'referral' | 'video_special';
  phone: string;
  status: 'pending' | 'approved' | 'cancelled';
  createdAt: string;
}

interface LevelBreakdown {
  total: number;
  active: number;
  starterActive: number;
  proActive: number;
  vipActive: number;
  expectedTsh: number;
  ledgerTsh: number;
  ledgerCount: number;
}

interface ReferralBalanceRow {
  member: MemberProfile;
  totalReferralEarned: number;
  ledgerSum: number;
  expectedTeamTotal: number;
  l1: LevelBreakdown;
  l2: LevelBreakdown;
  l3: LevelBreakdown;
  totalPaid: number;
  pendingReserved: number;
  owedBalance: number;
  currentBalance: number;
  pendingPayableSum: number;
  directInviteCount: number;
  activeDirectCount: number;
  teamInviteCount: number;
  teamActiveCount: number;
  commissionTxCount: number;
}

type AdminConfirmAction =
  | {
      kind: 'package';
      member: MemberProfile;
      targetPkg: PackageId;
    }
  | {
      kind: 'deactivate';
      member: MemberProfile;
    }
  | {
      kind: 'video_access';
      member: MemberProfile;
      allow: boolean;
    }
  | {
      kind: 'withdrawal';
      row: AdminWithdrawalRow;
    }
  | {
      kind: 'cancel_withdrawal';
      row: AdminWithdrawalRow;
    }
  | {
      kind: 'clawback_commissions';
      member: MemberProfile;
    }
  | {
      kind: 'reconcile_commission';
      member: MemberProfile;
      beforeAmount: number;
      targetAmount: number;
      source: 'team' | 'ledger';
    };

interface SelcomCheckoutDiagnostic {
  ok: boolean;
  at?: string;
  step?: string;
  orderId?: string;
  phoneMasked?: string;
  viaRelay?: boolean;
  httpStatus?: number;
  result?: string | null;
  resultcode?: string | null;
  gatewayMessage?: string | null;
  paymentGatewayUrl?: string | null;
  message?: string;
  error?: string;
}

interface SelcomDiagnosticResult {
  configured: boolean;
  egressIp: string;
  ipWhitelisted: boolean;
  relayPingOk?: boolean | null;
  relayNuntioReady?: boolean | null;
  lastSelcomStatus?: SelcomCheckoutDiagnostic | null;
  gatewayResponse?: string;
  message: string;
}

interface NuntioStatusEntry {
  ok: boolean;
  at?: string;
  phoneMasked?: string;
  senderId?: string;
  status?: string;
  messageId?: string | number | null;
  httpStatus?: number;
  error?: string;
  errorCode?: string | null;
  senderFallbackUsed?: boolean;
  senderWarning?: string | null;
  approvedSenders?: string[];
  isWafBlock?: boolean;
  needsRelayUpdate?: boolean;
  viaRelay?: boolean;
}

const INITIAL_MEMBERS_VISIBLE = 5;
const MEMBERS_LOAD_STEP = 10;

interface AdminPageProps {
  firebaseUser: FirebaseUser | null;
  onExit: () => void;
  initialAdminToken?: string | null;
  initialAdminUsername?: string;
  onAdminSessionChange?: (token: string | null, username: string) => void;
  onSecureLoginMember?: (member: MemberProfile, adminToken: string) => void;
}

function tsToIso(value: unknown): string {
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

function maskPublicPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  const normalized =
    digits.startsWith('255') && digits.length === 12
      ? digits
      : digits.startsWith('0') && digits.length === 10
        ? `255${digits.slice(1)}`
        : digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))
          ? `255${digits}`
          : '255755000100';
  return `+255 ${normalized.slice(3, 6)}...${normalized.slice(-3)}`;
}

const EAT_TIME_ZONE = 'Africa/Dar_es_Salaam';
const ADMIN_SNAPSHOT_CACHE_PREFIX = 'adscenter:admin_snapshot_v3:';
const ADMIN_SNAPSHOT_TTL_MS = 2 * 60 * 60 * 1000;
const ADMIN_DELTA_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_STORAGE_KEY = 'adscenter:admin_session_v1';
const ADMIN_IDLE_LOCK_MS = 10 * 60 * 1000; // Auto-lock Admin after 10 minutes of inactivity
const ADMIN_PAGE_SIZE = 500;
const ADMIN_USER_MAX_PAGES = 6;
const ADMIN_INITIAL_AUX_MAX_PAGES = 6;
const ADMIN_MAX_PAGES = 20;

interface PersistedAdminSession {
  token: string;
  username: string;
  lastActiveAt: number;
}

function clearPersistedAdminSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
  try {
    window.sessionStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

function parsePersistedAdminSession(raw: string | null): PersistedAdminSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedAdminSession>;
    if (
      !parsed ||
      typeof parsed.token !== 'string' ||
      !parsed.token.trim() ||
      typeof parsed.lastActiveAt !== 'number' ||
      !Number.isFinite(parsed.lastActiveAt)
    ) {
      return null;
    }
    if (Date.now() - parsed.lastActiveAt > ADMIN_IDLE_LOCK_MS) {
      return null;
    }
    return {
      token: parsed.token,
      username: typeof parsed.username === 'string' ? parsed.username : '',
      lastActiveAt: parsed.lastActiveAt,
    };
  } catch {
    return null;
  }
}

function readPersistedAdminSession(): PersistedAdminSession | null {
  if (typeof window === 'undefined') return null;
  let localRaw: string | null = null;
  let sessionRaw: string | null = null;
  try {
    localRaw = window.localStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {
    localRaw = null;
  }
  try {
    sessionRaw = window.sessionStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {
    sessionRaw = null;
  }
  const fromLocal = parsePersistedAdminSession(localRaw);
  const fromSession = parsePersistedAdminSession(sessionRaw);
  if (fromLocal && fromSession) {
    return fromSession.lastActiveAt > fromLocal.lastActiveAt ? fromSession : fromLocal;
  }
  if (fromLocal) return fromLocal;
  if (fromSession) return fromSession;
  if (localRaw || sessionRaw) {
    clearPersistedAdminSession();
  }
  return null;
}

function writePersistedAdminSession(token: string, username: string, lastActiveAt = Date.now()): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify({ token, username, lastActiveAt } satisfies PersistedAdminSession);
  try {
    window.localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, serialized);
  } catch {
    // If localStorage is full (e.g. large member snapshot cache), drop stale snapshots and retry once
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(ADMIN_SNAPSHOT_CACHE_PREFIX)) keysToRemove.push(k);
      }
      for (const k of keysToRemove) window.localStorage.removeItem(k);
      window.localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, serialized);
    } catch {
      // Fall back to sessionStorage below
    }
  }
  try {
    window.sessionStorage.setItem(ADMIN_SESSION_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota errors cleanly
  }
}

interface ServerUserCounts {
  total: number;
  active: number;
}

interface AdminSnapshotCache {
  cachedAt: number;
  syncedIso: string;
  members: MemberProfile[];
  withdrawals: AdminWithdrawalRow[];
  commissions: CommissionRecord[];
  serverUserCounts?: ServerUserCounts | null;
}

const memorySnapshotCache = new Map<string, AdminSnapshotCache>();

function parseMemberDoc(dSnap: QueryDocumentSnapshot<DocumentData>): MemberProfile {
  const d = dSnap.data();
  return {
    uid: String(d.uid ?? dSnap.id),
    username: String(d.username ?? ''),
    email: typeof d.email === 'string' ? d.email : undefined,
    fullName: String(d.fullName ?? ''),
    phone: String(d.phone ?? ''),
    packageId: (d.packageId as PackageId) ?? 'starter',
    activationStatus: (d.activationStatus as MemberProfile['activationStatus']) ?? 'unpaid',
    lastOrderId: typeof d.lastOrderId === 'string' ? d.lastOrderId : undefined,
    invitedByCode: typeof d.invitedByCode === 'string' ? d.invitedByCode : undefined,
    commissionEarned: typeof d.commissionEarned === 'number' ? d.commissionEarned : 0,
    lastClaimedCommissionId:
      typeof d.lastClaimedCommissionId === 'string' ? d.lastClaimedCommissionId : undefined,
    profit: typeof d.profit === 'number' ? d.profit : 0,
    balance: typeof d.balance === 'number' ? d.balance : 0,
    watchedIds: Array.isArray(d.watchedIds)
      ? d.watchedIds.filter((id): id is number => typeof id === 'number')
      : [],
    videoWithdrawAllowed: d.videoWithdrawAllowed === true,
    activatedAt: d.activatedAt ? tsToIso(d.activatedAt) : undefined,
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt ?? d.createdAt),
  };
}

function parseWithdrawalDoc(
  dSnap: QueryDocumentSnapshot<DocumentData>,
  fallbackUserId = '',
): AdminWithdrawalRow {
  const d = dSnap.data();
  const rawAmount = typeof d.amount === 'number' ? d.amount : 0;
  const storedFee = typeof d.fee === 'number' ? d.fee : undefined;
  const storedNet = typeof d.netAmount === 'number' ? d.netAmount : undefined;
  const { feeAmount, netAmount } = getWithdrawBreakdown(rawAmount, storedFee, storedNet);
  return {
    id: String(d.id ?? dSnap.id),
    userId: String(d.userId ?? dSnap.ref.parent.parent?.id ?? fallbackUserId),
    amount: rawAmount,
    fee: feeAmount,
    netAmount,
    payoutSource: d.payoutSource === 'video_special' ? 'video_special' : 'referral',
    phone: String(d.phone ?? ''),
    status:
      d.status === 'approved'
        ? 'approved'
        : d.status === 'cancelled'
          ? 'cancelled'
          : 'pending',
    createdAt: tsToIso(d.createdAt),
  };
}

function parseCommissionDoc(dSnap: QueryDocumentSnapshot<DocumentData>): CommissionRecord {
  const d = dSnap.data();
  const lvl = d.level === 2 ? 2 : d.level === 3 ? 3 : 1;
  return {
    id: String(d.id ?? dSnap.id),
    recipientUid: String(d.recipientUid ?? ''),
    buyerUid: String(d.buyerUid ?? ''),
    buyerUsername: String(d.buyerUsername ?? ''),
    packageId: (d.packageId as PackageId) ?? 'starter',
    level: lvl,
    amount: typeof d.amount === 'number' ? d.amount : 0,
    orderId: String(d.orderId ?? ''),
    status: d.status === 'claimed' ? 'claimed' : 'earned',
    createdAt: tsToIso(d.createdAt),
  };
}

async function fetchAllQueryDocs(
  buildQuery: (cursor?: QueryDocumentSnapshot<DocumentData>) => Query<DocumentData>,
  pageSize = ADMIN_PAGE_SIZE,
  maxPages = ADMIN_MAX_PAGES,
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

function isValidAdminSnapshotCache(parsed: unknown): parsed is AdminSnapshotCache {
  if (!parsed || typeof parsed !== 'object') return false;
  const candidate = parsed as Partial<AdminSnapshotCache>;
  return (
    typeof candidate.cachedAt === 'number' &&
    Array.isArray(candidate.members) &&
    Array.isArray(candidate.withdrawals) &&
    Array.isArray(candidate.commissions)
  );
}

function readAdminSnapshotCache(
  uid: string,
  maxAgeMs = ADMIN_SNAPSHOT_TTL_MS,
): AdminSnapshotCache | null {
  const mem = memorySnapshotCache.get(uid);
  if (mem && Date.now() - mem.cachedAt <= maxAgeMs) {
    return mem;
  }
  try {
    const raw = window.localStorage.getItem(`${ADMIN_SNAPSHOT_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isValidAdminSnapshotCache(parsed)) return null;
    if (Date.now() - parsed.cachedAt > maxAgeMs) return null;
    memorySnapshotCache.set(uid, parsed);
    // Migrate legacy localStorage snapshot into IndexedDB and free localStorage immediately
    void idbSetAdminSnapshot(uid, parsed);
    return parsed;
  } catch {
    return null;
  }
}

async function readAdminSnapshotCacheAsync(
  uid: string,
  maxAgeMs = ADMIN_SNAPSHOT_TTL_MS,
): Promise<AdminSnapshotCache | null> {
  const syncHit = readAdminSnapshotCache(uid, maxAgeMs);
  if (syncHit) return syncHit;

  const idbHit = await idbGetAdminSnapshot<AdminSnapshotCache>(uid);
  if (idbHit && isValidAdminSnapshotCache(idbHit)) {
    if (Date.now() - idbHit.cachedAt <= maxAgeMs) {
      memorySnapshotCache.set(uid, idbHit);
      clearLegacyAdminLocalSnapshots();
      return idbHit;
    }
  }
  return null;
}

function writeAdminSnapshotCache(uid: string, payload: Omit<AdminSnapshotCache, 'cachedAt'>): void {
  const data: AdminSnapshotCache = {
    ...payload,
    cachedAt: Date.now(),
  };
  memorySnapshotCache.set(uid, data);
  void idbSetAdminSnapshot(uid, data);
}

function patchAdminSnapshotCache(
  uid: string,
  updater: (prev: AdminSnapshotCache) => Partial<AdminSnapshotCache>,
): void {
  const existing = readAdminSnapshotCache(uid, ADMIN_DELTA_MAX_AGE_MS);
  if (!existing) return;
  const nextPartial = updater(existing);
  const next: AdminSnapshotCache = {
    ...existing,
    ...nextPartial,
    cachedAt: Date.now(),
  };
  memorySnapshotCache.set(uid, next);
  void idbSetAdminSnapshot(uid, next);
}

function toEatDateKey(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: EAT_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function formatDateTime(iso?: string): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('en-GB', {
    timeZone: EAT_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function parseSelcomOrderIso(orderId?: string): string | null {
  if (!orderId) return null;
  const match = orderId.trim().match(/^AC(\d{13})[A-F0-9]{4,8}$/i);
  if (!match) return null;
  const ms = Number(match[1]);
  const minMs = Date.UTC(2024, 0, 1);
  const maxMs = Date.now() + 24 * 60 * 60 * 1000;
  if (!Number.isFinite(ms) || ms < minMs || ms > maxMs) return null;
  return new Date(ms).toISOString();
}

function resolveMemberActivationMeta(
  member: MemberProfile,
  firstCommIso?: string,
): { activatedIso: string; activatedExact: boolean } {
  if (member.activatedAt) {
    return { activatedIso: member.activatedAt, activatedExact: true };
  }
  if (firstCommIso) {
    return { activatedIso: firstCommIso, activatedExact: true };
  }
  const parsedOrderIso = parseSelcomOrderIso(member.lastOrderId);
  if (parsedOrderIso) {
    return { activatedIso: parsedOrderIso, activatedExact: true };
  }
  return {
    activatedIso: member.createdAt || new Date().toISOString(),
    activatedExact: false,
  };
}

function formatPhone(msisdn: string): string {
  if (msisdn.startsWith('255') && msisdn.length === 12) {
    return `+255 ${msisdn.slice(3, 6)} ${msisdn.slice(6, 9)} ${msisdn.slice(9)}`;
  }
  return msisdn || '-';
}

function toLocalCopyPhone(msisdn: string): string {
  const digits = (msisdn || '').replace(/\D/g, '');
  if (digits.startsWith('255') && digits.length === 12) {
    return `0${digits.slice(3)}`;
  }
  if (digits.startsWith('0') && digits.length === 10) {
    return digits;
  }
  if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    return `0${digits}`;
  }
  return msisdn.trim();
}

function matchesMemberQuery(m: MemberProfile, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const cleanHandle = q.replace(/^@+/, '').trim();
  const isPhoneLikeQuery =
    Boolean(cleanHandle) && /^[+\d\s()-]+$/.test(cleanHandle);
  const qDigits = isPhoneLikeQuery ? cleanHandle.replace(/\D/g, '') : '';
  const normalizedPhoneDigits =
    qDigits.startsWith('0') && qDigits.length >= 2 ? `255${qDigits.slice(1)}` : qDigits;
  const memberDigits = m.phone.replace(/\D/g, '');
  const memberLocalDigits = memberDigits.startsWith('255')
    ? `0${memberDigits.slice(3)}`
    : memberDigits;

  return (
    m.username.toLowerCase().includes(cleanHandle) ||
    m.fullName.toLowerCase().includes(q) ||
    m.phone.toLowerCase().includes(q) ||
    (qDigits.length >= 4 &&
      (memberDigits.includes(qDigits) ||
        memberDigits.includes(normalizedPhoneDigits) ||
        memberLocalDigits.includes(qDigits))) ||
    (m.email ?? '').toLowerCase().includes(q) ||
    (m.lastOrderId ?? '').toLowerCase().includes(q)
  );
}

export function AdminPage({
  firebaseUser,
  onExit,
  initialAdminToken = null,
  initialAdminUsername = '',
  onAdminSessionChange,
  onSecureLoginMember,
}: AdminPageProps) {
  // Server-verified session token persisted across app switches/reloads, auto-locked after 10 minutes idle
  const [adminToken, setAdminToken] = useState<string | null>(() => {
    if (initialAdminToken) return initialAdminToken;
    return readPersistedAdminSession()?.token ?? null;
  });
  const [adminUsername, setAdminUsername] = useState<string>(() => {
    if (initialAdminUsername) return initialAdminUsername;
    return readPersistedAdminSession()?.username ?? '';
  });
  const [envLocked, setEnvLocked] = useState(false);
  const lastActivityRef = useRef<number>(Date.now());
  const lastPersistedActivityWriteRef = useRef<number>(0);

  useEffect(() => {
    onAdminSessionChange?.(adminToken, adminUsername);
  }, [adminToken, adminUsername, onAdminSessionChange]);

  // Keep Admin unlocked across brief switches (e.g. checking Selcom SMS) and auto-lock only after 10 minutes idle
  useEffect(() => {
    if (!adminToken) return;

    const existing = readPersistedAdminSession();
    const initialActiveAt =
      existing && existing.token === adminToken ? existing.lastActiveAt : Date.now();
    lastActivityRef.current = initialActiveAt;
    writePersistedAdminSession(adminToken, adminUsername, initialActiveAt);
    lastPersistedActivityWriteRef.current = Date.now();

    const lockForInactivity = () => {
      clearPersistedAdminSession();
      setAdminToken(null);
      setAdminUsername('');
      setAuthError('Kwa usalama, Admin imejifunga baada ya dakika 10 bila kutumika. Ingia tena kuendelea.');
    };

    const markActive = () => {
      const now = Date.now();
      if (now - lastActivityRef.current > ADMIN_IDLE_LOCK_MS) {
        lockForInactivity();
        return;
      }
      lastActivityRef.current = now;
      if (now - lastPersistedActivityWriteRef.current >= 15_000) {
        lastPersistedActivityWriteRef.current = now;
        writePersistedAdminSession(adminToken, adminUsername, now);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        writePersistedAdminSession(adminToken, adminUsername, lastActivityRef.current);
        lastPersistedActivityWriteRef.current = Date.now();
        return;
      }
      const saved = readPersistedAdminSession();
      const latestActive =
        saved && saved.token === adminToken
          ? Math.max(saved.lastActiveAt, lastActivityRef.current)
          : lastActivityRef.current;
      if (Date.now() - latestActive > ADMIN_IDLE_LOCK_MS) {
        lockForInactivity();
      } else {
        const now = Date.now();
        lastActivityRef.current = now;
        lastPersistedActivityWriteRef.current = now;
        writePersistedAdminSession(adminToken, adminUsername, now);
      }
    };

    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    for (const evt of events) {
      window.addEventListener(evt, markActive, { passive: true });
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const intervalId = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current > ADMIN_IDLE_LOCK_MS) {
        lockForInactivity();
      }
    }, 30_000);

    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, markActive);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [adminToken, adminUsername]);

  const [statusLoading, setStatusLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [serverlessEphemeral, setServerlessEphemeral] = useState(false);

  // Auth form state
  const [usernameInput, setUsernameInput] = useState('Admin350');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Change password panel state
  const [showPasswordChange, setShowPasswordChange] = useState(false);
  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [pwChangeLoading, setPwChangeLoading] = useState(false);
  const [pwChangeMsg, setPwChangeMsg] = useState<string | null>(null);
  const [pwChangeErr, setPwChangeErr] = useState<string | null>(null);

  // Server overview & Selcom / Nuntio diagnostic state
  const [selcomConfigured, setSelcomConfigured] = useState(false);
  const [selcomVendor, setSelcomVendor] = useState<string | null>(null);
  const [relayConfigured, setRelayConfigured] = useState(false);
  const [nuntioConfigured, setNuntioConfigured] = useState(false);
  const [nuntioSenderId, setNuntioSenderId] = useState('NEXTWAVETZ');
  const [lastNuntioStatus, setLastNuntioStatus] = useState<NuntioStatusEntry | null>(null);
  const [nuntioTestPhone, setNuntioTestPhone] = useState('');
  const [nuntioTestLoading, setNuntioTestLoading] = useState(false);
  const [nuntioTestResult, setNuntioTestResult] = useState<NuntioStatusEntry | null>(null);
  const [serverOrders, setServerOrders] = useState<AdminOrderRow[]>([]);
  const [serverOrderFilter, setServerOrderFilter] = useState<'all' | 'completed' | 'pending'>('all');
  const [lastSelcomStatus, setLastSelcomStatus] = useState<SelcomCheckoutDiagnostic | null>(null);
  const [selcomTestPhone, setSelcomTestPhone] = useState('');
  const [selcomTestLoading, setSelcomTestLoading] = useState(false);
  const [selcomTestResult, setSelcomTestResult] = useState<SelcomCheckoutDiagnostic | null>(null);
  const [autoLookupQuery, setAutoLookupQuery] = useState('');
  const [autoLookupLoading, setAutoLookupLoading] = useState(false);
  const [autoLookupError, setAutoLookupError] = useState<string | null>(null);
  const [autoLookupResult, setAutoLookupResult] = useState<{
    ok: boolean;
    query: string;
    verdict?: {
      kind: 'activated' | 'paid_stuck' | 'pending' | 'failed' | 'not_found';
      orderId: string | null;
      ownerUsername: string | null;
      packageId: string | null;
      amount: number | null;
      status: string | null;
      reference?: string | null;
      transId?: string | null;
      channel?: string | null;
      autoActivatedNow?: boolean;
      missingInNeon?: boolean;
      cancelledAttempts?: number;
      sharedPhoneAccounts?: Array<{
        username: string;
        activationStatus: string;
      }>;
    } | null;
    liveSelcom?: {
      orderId: string;
      ok: boolean;
      paymentStatus: string | null;
      amount?: number | null;
      reference?: string | null;
      transId?: string | null;
      channel?: string | null;
      msisdn?: string | null;
      creationDate?: string | null;
      message?: string | null;
    } | null;
    orders?: Array<{
      orderId: string;
      transId: string | null;
      reference: string | null;
      username: string | null;
      fullName: string | null;
      msisdn: string | null;
      packageId: string | null;
      amount: number | null;
      channel: string | null;
      paymentStatus: string;
      activatedByUsername: string | null;
      createdAt: string;
    }>;
    usedLocks?: Array<{
      orderId: string;
      ownerUid: string;
      packageId: string;
      usedAt: string;
      username: string | null;
      fullName: string | null;
      phone: string | null;
      activationStatus: string | null;
    }>;
    users?: Array<{
      uid: string;
      username: string;
      fullName: string;
      phone: string;
      packageId: string;
      activationStatus: string;
      lastOrderId: string | null;
      matchSource?: 'order_owner' | 'phone' | 'search';
      activatedAt: string | null;
    }>;
  } | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagResult, setDiagResult] = useState<SelcomDiagnosticResult | null>(null);

  // Firestore admin collections state (bounded reads + live server counts via getCountFromServer)
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [serverUserCounts, setServerUserCounts] = useState<ServerUserCounts | null>(null);
  const [withdrawals, setWithdrawals] = useState<AdminWithdrawalRow[]>([]);
  const [commissions, setCommissions] = useState<CommissionRecord[]>([]);
  const [adminDataLoading, setAdminDataLoading] = useState(false);
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true);
  const [activeBackendMode, setActiveBackendMode] = useState<DbBackendMode>('neon');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);
  const [firestoreQuotaExceeded, setFirestoreQuotaExceeded] = useState(false);
  const [googleAuthLoading, setGoogleAuthLoading] = useState(false);
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null);

  // Workspace tabs & filters
  const [activeTab, setActiveTab] = useState<
    | 'members'
    | 'referral_balances'
    | 'today_active'
    | 'withdrawals'
    | 'commissions'
    | 'today_paid'
    | 'today_inactive'
  >('members');
  const [systemEarningsModalOpen, setSystemEarningsModalOpen] = useState(false);
  const [systemSearchQuery, setSystemSearchQuery] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [memberFilter, setMemberFilter] = useState<'all' | 'active' | 'pending'>('all');
  const [memberVisibleCount, setMemberVisibleCount] = useState(INITIAL_MEMBERS_VISIBLE);
  const [todayFilter, setTodayFilter] = useState<
    'joined_today' | 'paid_today' | 'inactive_today' | 'all_active'
  >('joined_today');
  const [systemPkgFilter, setSystemPkgFilter] = useState<'all' | PackageId>('all');
  const [withdrawalFilter, setWithdrawalFilter] = useState<'all' | 'pending' | 'approved' | 'cancelled'>('pending');
  const [referralFilter, setReferralFilter] = useState<'earners' | 'owed' | 'paid' | 'all'>('earners');
  const [referralModalOpen, setReferralModalOpen] = useState(false);
  const [referralSearchQuery, setReferralSearchQuery] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<AdminConfirmAction | null>(null);
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [reassignMemberUid, setReassignMemberUid] = useState<string | null>(null);
  const [reassignTargetCode, setReassignTargetCode] = useState<string>('');
  const [reassignSponsorQuery, setReassignSponsorQuery] = useState<string>('');
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);
  const [initialSharedSms, setInitialSharedSms] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimeoutRef = useRef<number | null>(null);
  const lastSyncedAtRef = useRef<string | null>(null);
  const syncedPublicPayoutIdsRef = useRef<Set<string>>(new Set());
  const isFetchingAdminDataRef = useRef(false);

  const isEmbeddedIframe = typeof window !== 'undefined' && window.self !== window.top;
  const isOwnerGoogleVerified =
    Boolean(firebaseUser?.email) &&
    firebaseUser?.email?.toLowerCase() === OWNER_ADMIN_EMAIL &&
    firebaseUser?.emailVerified !== false;

  const pushToast = useCallback((type: 'ok' | 'err', text: string) => {
    setActionToast({ type, text });
    window.setTimeout(() => {
      setActionToast((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  }, []);

  const handleCopyField = useCallback(
    async (key: string, value: string, label: string) => {
      const clean = value.trim();
      if (!clean) return;

      let copied = false;
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(clean);
          copied = true;
        }
      } catch {
        copied = false;
      }

      if (!copied && typeof document !== 'undefined') {
        try {
          const ta = document.createElement('textarea');
          ta.value = clean;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          ta.style.left = '-9999px';
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand('copy');
          document.body.removeChild(ta);
        } catch {
          copied = false;
        }
      }

      if (copied) {
        triggerHapticTap(6);
        setCopiedKey(key);
        if (copyTimeoutRef.current !== null) {
          window.clearTimeout(copyTimeoutRef.current);
        }
        copyTimeoutRef.current = window.setTimeout(() => {
          setCopiedKey((curr) => (curr === key ? null : curr));
        }, 1800);
        pushToast('ok', `Imenakiliwa ${label}: ${clean}`);
      } else {
        pushToast('err', `Imeshindwa kunakili ${label}. Jaribu kushikilia namba kwa kidole.`);
      }
    },
    [pushToast],
  );

  // Load initial Admin status from backend
  const loadAdminStatus = useCallback(async () => {
    setStatusLoading(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/admin/status');
      const data = (await res.json().catch(() => ({}))) as {
        configured?: boolean;
        envLocked?: boolean;
        serverlessEphemeral?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setAuthError(data.error || `Seva ya Admin haijajibu vizuri (HTTP ${res.status}).`);
        setNeedsSetup(false);
        return;
      }
      setNeedsSetup(!data.configured);
      setEnvLocked(Boolean(data.envLocked));
      setServerlessEphemeral(Boolean(data.serverlessEphemeral));
    } catch {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      setAuthError(
        host && !host.includes('vercel.app') && !host.includes('localhost') && !host.includes('run.app')
          ? `Seva ya Admin haipatikani kwenye ${host}. Hakikisha domain "${host}" imeunganishwa kwenye Vercel (Project → Settings → Domains) ili /admin na /api/* zifanye kazi moja kwa moja.`
          : 'Imeshindwa kuwasiliana na seva ya Admin.',
      );
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAdminStatus();
  }, [loadAdminStatus]);

  // Handle pending Google sign-in redirect result (e.g. mobile browsers on custom domains)
  useEffect(() => {
    let active = true;
    void getRedirectResult(auth)
      .then((cred) => {
        if (!active || !cred?.user) return;
        if (cred.user.email?.toLowerCase() !== OWNER_ADMIN_EMAIL) {
          setGoogleAuthError(
            `Akaunti iliyochaguliwa (${cred.user.email || 'haijulikani'}) si akaunti ya mmiliki (${OWNER_ADMIN_EMAIL}).`,
          );
        } else {
          setGoogleAuthError(null);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        if (code === 'auth/unauthorized-domain') {
          setGoogleAuthError(
            `Domain hii (${host}) haijaidhinishwa kwenye Firebase (${code}). Ongeza "${host}" kwenye Firebase Console → Authentication → Settings → Authorized domains.`,
          );
        } else if (code) {
          setGoogleAuthError(`Imeshindwa kuthibitisha Google (${code}).`);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  // Capture SMS shared via Android PWA Share Target (/admin?share_text=...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const sharedText = (params.get('share_text') || '').trim();
    const sharedTitle = (params.get('share_title') || '').trim();
    const combined = [sharedTitle, sharedText].filter(Boolean).join('\n').trim();
    if (combined.length >= 5) {
      setInitialSharedSms(combined);
      window.history.replaceState({}, '', '/admin');
    }
  }, []);

  const fetchOverview = useCallback(async (token: string) => {
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        clearPersistedAdminSession();
        setAdminToken(null);
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        username?: string;
        selcomConfigured?: boolean;
        selcomVendor?: string | null;
        relayConfigured?: boolean;
        lastSelcomStatus?: SelcomCheckoutDiagnostic | null;
        nuntioConfigured?: boolean;
        nuntioSenderId?: string;
        lastNuntioStatus?: NuntioStatusEntry | null;
        envLocked?: boolean;
        orders?: AdminOrderRow[];
      };
      if (data.username) setAdminUsername(data.username);
      setSelcomConfigured(Boolean(data.selcomConfigured));
      setSelcomVendor(data.selcomVendor ?? null);
      setRelayConfigured(Boolean(data.relayConfigured));
      setLastSelcomStatus(data.lastSelcomStatus ?? null);
      setNuntioConfigured(Boolean(data.nuntioConfigured));
      if (data.nuntioSenderId) setNuntioSenderId(data.nuntioSenderId);
      setLastNuntioStatus(data.lastNuntioStatus ?? null);
      setEnvLocked(Boolean(data.envLocked));
      if (Array.isArray(data.orders)) setServerOrders(data.orders);
    } catch {
      // Non-fatal overview fetch error
    }
  }, []);

  useEffect(() => {
    if (!adminToken) return;
    void fetchOverview(adminToken);
  }, [adminToken, fetchOverview]);

  const loadAdminFirestoreData = useCallback(
    async (
      forceRefreshToken = false,
      bypassCache = forceRefreshToken,
      forceFullResync = false,
    ) => {
      if (!adminToken || !isOwnerGoogleVerified) {
        setMembers([]);
        setServerUserCounts(null);
        setWithdrawals([]);
        setCommissions([]);
        setFirestoreError(null);
        setFirestoreQuotaExceeded(false);
        return;
      }

      const activeMode = await fetchDbBackendMode(bypassCache);
      setActiveBackendMode(activeMode);
      if (activeMode === 'neon') {
        if (isFetchingAdminDataRef.current) return;
        isFetchingAdminDataRef.current = true;
        setAdminDataLoading(true);
        try {
          const overview = await neonAdminGetOverview(adminToken);
          if (overview && overview.ok) {
            setMembers(overview.members);
            const activeCnt = overview.members.filter((m) => m.activationStatus === 'active').length;
            setServerUserCounts({
              total: overview.members.length,
              active: activeCnt,
            });
            setWithdrawals(
              overview.withdrawals.map((w) => {
                const netAmount = w.netAmount ?? w.amount;
                const fee = w.fee ?? Math.max(0, w.amount - netAmount);
                return {
                  id: w.id,
                  userId: w.userId,
                  amount: w.amount,
                  fee,
                  netAmount,
                  payoutSource: w.payoutSource === 'video_special' ? 'video_special' : 'referral',
                  phone: w.phone,
                  status: w.status,
                  createdAt: w.createdAt,
                };
              }),
            );
            setCommissions(overview.commissions);
            setFirestoreError(null);
            setFirestoreQuotaExceeded(false);
            const syncedIso = new Date().toISOString();
            lastSyncedAtRef.current = syncedIso;
            setLastSyncedAt(syncedIso);
            return;
          }
          // Neon is locked ON — do NOT fall through to Firestore (prevents false quota banners)
          setFirestoreQuotaExceeded(false);
          setFirestoreError(
            'Imeshindwa kupata data kutoka Neon kwa muda mfupi. Neon bado imefungwa ON — bonyeza "Jaribu Tena".',
          );
          return;
        } finally {
          isFetchingAdminDataRef.current = false;
          setAdminDataLoading(false);
        }
      }

      const adminUid = firebaseUser?.uid ?? 'owner';
      if (!bypassCache) {
        const freshCached = await readAdminSnapshotCacheAsync(adminUid, ADMIN_SNAPSHOT_TTL_MS);
        if (freshCached) {
          setMembers(freshCached.members);
          setServerUserCounts(freshCached.serverUserCounts ?? null);
          setWithdrawals(freshCached.withdrawals);
          setCommissions(freshCached.commissions);
          setFirestoreError(null);
          setFirestoreQuotaExceeded(false);
          lastSyncedAtRef.current = freshCached.syncedIso;
          setLastSyncedAt(freshCached.syncedIso);
          return;
        }
      }

      const deltaBase = !forceFullResync
        ? await readAdminSnapshotCacheAsync(adminUid, ADMIN_DELTA_MAX_AGE_MS)
        : null;

      // Paint warm IndexedDB data immediately so UI stays responsive even on slow network or daily quota limits
      if (deltaBase && deltaBase.members.length > 0) {
        setMembers(deltaBase.members);
        if (deltaBase.serverUserCounts) setServerUserCounts(deltaBase.serverUserCounts);
        setWithdrawals(deltaBase.withdrawals);
        setCommissions(deltaBase.commissions);
        lastSyncedAtRef.current = deltaBase.syncedIso;
        setLastSyncedAt(deltaBase.syncedIso);
      }

      setAdminDataLoading(true);
      setFirestoreError(null);
      setFirestoreQuotaExceeded(false);

      try {
        if (forceRefreshToken && auth.currentUser) {
          await auth.currentUser.getIdToken(true).catch(() => {});
        }

        const fetchLiveUserCounts = async (): Promise<ServerUserCounts | null> => {
          const [totalRes, activeRes] = await Promise.allSettled([
            getCountFromServer(collection(db, 'users')),
            getCountFromServer(
              query(collection(db, 'users'), where('activationStatus', '==', 'active')),
            ),
          ]);
          if (totalRes.status !== 'fulfilled') return null;
          const total = totalRes.value.data().count;
          const active = activeRes.status === 'fulfilled' ? activeRes.value.data().count : 0;
          return { total, active };
        };

        const fetchAllUsersPaginated = async (
          expectedTotal: number | null,
        ): Promise<MemberProfile[]> => {
          const orderedDocs = await fetchAllQueryDocs(
            (cursor) =>
              cursor
                ? query(
                    collection(db, 'users'),
                    orderBy('createdAt', 'desc'),
                    limit(ADMIN_PAGE_SIZE),
                    startAfter(cursor),
                  )
                : query(
                    collection(db, 'users'),
                    orderBy('createdAt', 'desc'),
                    limit(ADMIN_PAGE_SIZE),
                  ),
            ADMIN_PAGE_SIZE,
            ADMIN_USER_MAX_PAGES,
          );

          const maxLoadedCap = ADMIN_PAGE_SIZE * ADMIN_USER_MAX_PAGES;
          // Safety fallback if any legacy document lacked createdAt
          if (
            expectedTotal !== null &&
            orderedDocs.length < Math.min(expectedTotal, maxLoadedCap)
          ) {
            const rawDocs = await fetchAllQueryDocs(
              (cursor) =>
                cursor
                  ? query(collection(db, 'users'), limit(ADMIN_PAGE_SIZE), startAfter(cursor))
                  : query(collection(db, 'users'), limit(ADMIN_PAGE_SIZE)),
              ADMIN_PAGE_SIZE,
              ADMIN_USER_MAX_PAGES,
            );
            return rawDocs.map(parseMemberDoc);
          }
          return orderedDocs.map(parseMemberDoc);
        };

        const fetchUsersSmart = async (
          liveCounts: ServerUserCounts | null,
        ): Promise<MemberProfile[]> => {
          const expectedTotal = liveCounts?.total ?? null;
          const maxLoadedCap = ADMIN_PAGE_SIZE * ADMIN_USER_MAX_PAGES;
          if (deltaBase && deltaBase.members.length > 0 && deltaBase.syncedIso) {
            const sinceMs = new Date(deltaBase.syncedIso).getTime();
            if (!Number.isNaN(sinceMs)) {
              const sinceTs = Timestamp.fromMillis(Math.max(0, sinceMs - 180_000));
              const deltaRes = await getDocs(
                query(
                  collection(db, 'users'),
                  where('updatedAt', '>=', sinceTs),
                  limit(ADMIN_PAGE_SIZE),
                ),
              );
              if (deltaRes.docs.length < ADMIN_PAGE_SIZE) {
                const byUid = new Map<string, MemberProfile>();
                for (const existing of deltaBase.members) {
                  byUid.set(existing.uid, existing);
                }
                for (const dSnap of deltaRes.docs) {
                  const updatedMember = parseMemberDoc(dSnap);
                  byUid.set(updatedMember.uid, updatedMember);
                }
                const merged = Array.from(byUid.values());
                // Avoid catastrophic 2,269+ read full rescan when count differs only slightly (e.g. a deleted test doc)
                const withinTolerance =
                  expectedTotal === null ||
                  (expectedTotal <= maxLoadedCap
                    ? Math.abs(merged.length - expectedTotal) <= 50
                    : merged.length >= maxLoadedCap - 50);
                if (withinTolerance) {
                  return merged;
                }
              }
            }
          }
          return fetchAllUsersPaginated(expectedTotal);
        };

        const fetchWithdrawalsSmart = async (): Promise<AdminWithdrawalRow[]> => {
          if (deltaBase && deltaBase.withdrawals.length > 0 && deltaBase.syncedIso) {
            const sinceMs = new Date(deltaBase.syncedIso).getTime();
            if (!Number.isNaN(sinceMs)) {
              const sinceTs = Timestamp.fromMillis(Math.max(0, sinceMs - 180_000));
              try {
                const [pendingSnap, recentSnap] = await Promise.all([
                  getDocs(
                    query(
                      collectionGroup(db, 'withdrawals'),
                      where('status', '==', 'pending'),
                      limit(200),
                    ),
                  ),
                  getDocs(
                    query(
                      collectionGroup(db, 'withdrawals'),
                      where('createdAt', '>=', sinceTs),
                      limit(200),
                    ),
                  ),
                ]);
                if (pendingSnap.docs.length < 200 && recentSnap.docs.length < 200) {
                  const livePendingIds = new Set<string>();
                  const byKey = new Map<string, AdminWithdrawalRow>();
                  for (const existing of deltaBase.withdrawals) {
                    byKey.set(`${existing.userId}:${existing.id}`, existing);
                  }
                  for (const dSnap of recentSnap.docs) {
                    const row = parseWithdrawalDoc(dSnap);
                    byKey.set(`${row.userId}:${row.id}`, row);
                    if (row.status === 'pending') livePendingIds.add(`${row.userId}:${row.id}`);
                  }
                  for (const dSnap of pendingSnap.docs) {
                    const row = parseWithdrawalDoc(dSnap);
                    const key = `${row.userId}:${row.id}`;
                    byKey.set(key, row);
                    livePendingIds.add(key);
                  }
                  // Verify any previously-pending row absent from live pending query (could be approved OR cancelled elsewhere)
                  const missingKeys: Array<{ key: string; row: AdminWithdrawalRow }> = [];
                  for (const [key, row] of byKey.entries()) {
                    if (row.status === 'pending' && !livePendingIds.has(key)) {
                      missingKeys.push({ key, row });
                    }
                  }
                  if (missingKeys.length > 0 && missingKeys.length <= 20) {
                    const resolved = await Promise.allSettled(
                      missingKeys.map(({ row }) =>
                        getDoc(doc(db, 'users', row.userId, 'withdrawals', row.id)),
                      ),
                    );
                    resolved.forEach((res, idx) => {
                      const { key, row } = missingKeys[idx];
                      if (res.status === 'fulfilled' && res.value.exists()) {
                        const rawStatus = res.value.data().status;
                        const nextStatus: AdminWithdrawalRow['status'] =
                          rawStatus === 'approved'
                            ? 'approved'
                            : rawStatus === 'cancelled'
                              ? 'cancelled'
                              : 'pending';
                        byKey.set(key, { ...row, status: nextStatus });
                      }
                    });
                  }
                  return Array.from(byKey.values());
                }
              } catch (err) {
                const code =
                  typeof err === 'object' && err !== null && 'code' in err
                    ? String((err as { code?: unknown }).code)
                    : '';
                // Only fall through to full scan if collectionGroup lacks a single-field index
                if (code !== 'failed-precondition') {
                  throw err;
                }
              }
            }
          }
          const docs = await fetchAllQueryDocs(
            (cursor) =>
              cursor
                ? query(
                    collectionGroup(db, 'withdrawals'),
                    limit(ADMIN_PAGE_SIZE),
                    startAfter(cursor),
                  )
                : query(collectionGroup(db, 'withdrawals'), limit(ADMIN_PAGE_SIZE)),
            ADMIN_PAGE_SIZE,
            ADMIN_INITIAL_AUX_MAX_PAGES,
          );
          return docs.map((dSnap) => parseWithdrawalDoc(dSnap));
        };

        const fetchCommissionsSmart = async (): Promise<CommissionRecord[]> => {
          if (deltaBase && deltaBase.commissions.length > 0 && deltaBase.syncedIso) {
            const sinceMs = new Date(deltaBase.syncedIso).getTime();
            if (!Number.isNaN(sinceMs)) {
              const sinceTs = Timestamp.fromMillis(Math.max(0, sinceMs - 180_000));
              const deltaSnap = await getDocs(
                query(
                  collection(db, 'commissions'),
                  where('createdAt', '>=', sinceTs),
                  limit(ADMIN_PAGE_SIZE),
                ),
              );
              if (deltaSnap.docs.length < ADMIN_PAGE_SIZE) {
                const byId = new Map<string, CommissionRecord>();
                for (const existing of deltaBase.commissions) {
                  byId.set(existing.id, existing);
                }
                for (const dSnap of deltaSnap.docs) {
                  const row = parseCommissionDoc(dSnap);
                  byId.set(row.id, row);
                }
                return Array.from(byId.values());
              }
            }
          }
          const docs = await fetchAllQueryDocs(
            (cursor) =>
              cursor
                ? query(
                    collection(db, 'commissions'),
                    orderBy('createdAt', 'desc'),
                    limit(ADMIN_PAGE_SIZE),
                    startAfter(cursor),
                  )
                : query(
                    collection(db, 'commissions'),
                    orderBy('createdAt', 'desc'),
                    limit(ADMIN_PAGE_SIZE),
                  ),
            ADMIN_PAGE_SIZE,
            ADMIN_INITIAL_AUX_MAX_PAGES,
          );
          return docs.map(parseCommissionDoc);
        };

        const liveCountsPromise = fetchLiveUserCounts();
        const [liveCountsRes, usersRes, withdrawalsRes, commissionsRes] = await Promise.allSettled([
          liveCountsPromise,
          liveCountsPromise.then((counts) => fetchUsersSmart(counts)),
          fetchWithdrawalsSmart(),
          fetchCommissionsSmart(),
        ]);

        let parsedMembers: MemberProfile[] = [];
        let parsedWithdrawals: AdminWithdrawalRow[] = [];
        let parsedCommissions: CommissionRecord[] = [];
        let hitQuota = false;

        if (usersRes.status === 'fulfilled') {
          parsedMembers = [...usersRes.value].sort(
            (a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime(),
          );
          setMembers(parsedMembers);
        } else if (!isFirestoreUnavailableError(usersRes.reason)) {
          const err = usersRes.reason;
          console.error('Admin users read error:', err);
          const code =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: unknown }).code)
              : '';
          const msg = err instanceof Error ? err.message : String(err ?? '');
          const isQuota =
            code === 'resource-exhausted' || /quota exceeded|free daily/i.test(msg);
          if (isQuota) {
            hitQuota = true;
            setFirestoreQuotaExceeded(true);
            setFirestoreError(
              'Kikomo cha matumizi ya bure ya database kwa leo (Firestore Free Daily Read Quota) kimefikiwa. Kikomo hurudi upya kesho (Midnight Pacific / Saa 5:00 Asubuhi EAT).',
            );
          } else {
            setFirestoreError(
              `Imeshindwa kusoma orodha ya wanachama (${code || 'hitilafu'}${
                msg ? `: ${msg}` : ''
              }). Akaunti ya Google: ${firebaseUser?.email || 'haijulikani'} (${
                firebaseUser?.emailVerified ? 'verified' : 'unverified'
              }).`,
            );
          }
        }

        if (withdrawalsRes.status === 'fulfilled') {
          const list: AdminWithdrawalRow[] = [...withdrawalsRes.value];
          list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          parsedWithdrawals = list;
          setWithdrawals(list);
        } else if (!isFirestoreUnavailableError(withdrawalsRes.reason)) {
          const wdErr = withdrawalsRes.reason;
          const wdCode =
            typeof wdErr === 'object' && wdErr !== null && 'code' in wdErr
              ? String((wdErr as { code?: unknown }).code)
              : '';
          const wdMsg = wdErr instanceof Error ? wdErr.message : String(wdErr ?? '');
          const wdIsQuota =
            wdCode === 'resource-exhausted' || /quota exceeded|free daily/i.test(wdMsg);
          if (wdIsQuota) {
            hitQuota = true;
            setFirestoreQuotaExceeded(true);
            setFirestoreError((prev) =>
              prev ??
              'Kikomo cha matumizi ya bure ya database kwa leo (Firestore Free Daily Read Quota) kimefikiwa. Kikomo hurudi upya kesho (Midnight Pacific / Saa 5:00 Asubuhi EAT).',
            );
          } else if (wdCode === 'failed-precondition' && parsedMembers.length > 0 && parsedMembers.length <= 200) {
            // One-time bounded fallback ONLY when collectionGroup lacks an index (never on quota errors)
            const results = await Promise.allSettled(
              parsedMembers.map((m) =>
                getDocs(query(collection(db, 'users', m.uid, 'withdrawals'), limit(50))),
              ),
            );
            const merged: AdminWithdrawalRow[] = [];
            results.forEach((res, idx) => {
              if (res.status !== 'fulfilled') return;
              const memberUid = parsedMembers[idx]?.uid ?? '';
              for (const dSnap of res.value.docs) {
                merged.push(parseWithdrawalDoc(dSnap, memberUid));
              }
            });
            merged.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            parsedWithdrawals = merged;
            setWithdrawals(merged);
          } else {
            console.warn('Admin withdrawals read skipped:', wdCode, wdMsg);
          }
        }

        if (commissionsRes.status === 'fulfilled') {
          const list: CommissionRecord[] = [...commissionsRes.value];
          list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          parsedCommissions = list;
          setCommissions(list);
        } else if (!isFirestoreUnavailableError(commissionsRes.reason)) {
          const commErr = commissionsRes.reason;
          const commCode =
            typeof commErr === 'object' && commErr !== null && 'code' in commErr
              ? String((commErr as { code?: unknown }).code)
              : '';
          const commMsg = commErr instanceof Error ? commErr.message : String(commErr ?? '');
          if (
            commCode === 'resource-exhausted' ||
            /quota exceeded|free daily/i.test(commMsg)
          ) {
            hitQuota = true;
            setFirestoreQuotaExceeded(true);
            setFirestoreError((prev) =>
              prev ??
              'Kikomo cha matumizi ya bure ya database kwa leo (Firestore Free Daily Read Quota) kimefikiwa. Kikomo hurudi upya kesho (Midnight Pacific / Saa 5:00 Asubuhi EAT).',
            );
          } else {
            console.error('Admin commissions read error:', commErr);
          }
        }
        const resolvedCounts =
          liveCountsRes.status === 'fulfilled' && liveCountsRes.value
            ? liveCountsRes.value
            : (deltaBase?.serverUserCounts ?? null);
        if (resolvedCounts) {
          setServerUserCounts(resolvedCounts);
        }

        const nowIso = new Date().toISOString();
        if (!hitQuota) {
          lastSyncedAtRef.current = nowIso;
          setLastSyncedAt(nowIso);
        }
        if (!hitQuota && usersRes.status === 'fulfilled') {
          writeAdminSnapshotCache(adminUid, {
            syncedIso: nowIso,
            members: parsedMembers,
            serverUserCounts: resolvedCounts,
            withdrawals:
              withdrawalsRes.status === 'fulfilled' || parsedWithdrawals.length > 0
                ? parsedWithdrawals
                : (deltaBase?.withdrawals ?? []),
            commissions:
              commissionsRes.status === 'fulfilled'
                ? parsedCommissions
                : (deltaBase?.commissions ?? []),
          });
        }
      } finally {
        isFetchingAdminDataRef.current = false;
        setAdminDataLoading(false);
      }
    },
    [
      adminToken,
      isOwnerGoogleVerified,
      firebaseUser?.uid,
      firebaseUser?.email,
      firebaseUser?.emailVerified,
    ],
  );

  useEffect(() => {
    isFetchingAdminDataRef.current = adminDataLoading;
  }, [adminDataLoading]);

  useEffect(() => {
    void loadAdminFirestoreData(false);
  }, [loadAdminFirestoreData]);

  const handleRefreshAll = useCallback(
    async (forceRefreshToken = true) => {
      if (adminToken) {
        void fetchOverview(adminToken);
      }
      await loadAdminFirestoreData(forceRefreshToken, true);
    },
    [adminToken, fetchOverview, loadAdminFirestoreData],
  );

  // Visibility-aware Auto-Refresh: fast 20s live polling on Neon, safe 10m safeguard on Firestore
  useEffect(() => {
    const isNeonLive = activeBackendMode === 'neon';
    if (
      !autoRefreshEnabled ||
      !adminToken ||
      !isOwnerGoogleVerified ||
      (!isNeonLive && firestoreQuotaExceeded)
    ) {
      return;
    }

    const intervalMs = isNeonLive ? 20_000 : 600_000;
    const minResumeMs = isNeonLive ? 15_000 : 585_000;

    const tick = () => {
      if (
        isFetchingAdminDataRef.current ||
        (typeof document !== 'undefined' && document.visibilityState !== 'visible')
      ) {
        return;
      }
      void fetchOverview(adminToken);
      void loadAdminFirestoreData(false, true);
    };

    const intervalId = window.setInterval(tick, intervalMs);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const lastMs = lastSyncedAtRef.current ? new Date(lastSyncedAtRef.current).getTime() : 0;
        if (Date.now() - lastMs >= minResumeMs) {
          tick();
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    activeBackendMode,
    autoRefreshEnabled,
    adminToken,
    isOwnerGoogleVerified,
    firestoreQuotaExceeded,
    fetchOverview,
    loadAdminFirestoreData,
  ]);

  useEffect(() => {
    setMemberVisibleCount(INITIAL_MEMBERS_VISIBLE);
  }, [memberFilter, searchQuery]);

  const membersByUid = useMemo(() => {
    const map = new Map<string, MemberProfile>();
    for (const m of members) {
      map.set(m.uid, m);
    }
    return map;
  }, [members]);

  const payableCommissionByUid = useMemo(() => {
    const approvedSumByUid = new Map<string, number>();
    for (const w of withdrawals) {
      if (w.status === 'approved' && w.payoutSource !== 'video_special') {
        approvedSumByUid.set(w.userId, (approvedSumByUid.get(w.userId) ?? 0) + w.amount);
      }
    }
    const map = new Map<string, number>();
    for (const m of members) {
      const alreadyPaid = approvedSumByUid.get(m.uid) ?? 0;
      map.set(m.uid, Math.max(0, m.commissionEarned - alreadyPaid));
    }
    return map;
  }, [members, withdrawals]);

  const withdrawalReservationState = useMemo(() => {
    const getCreatedMs = (iso: string) => {
      const ms = new Date(iso).getTime();
      return Number.isFinite(ms) ? ms : 0;
    };
    const pendingByUid = new Map<string, AdminWithdrawalRow[]>();
    for (const w of withdrawals) {
      if (w.status === 'pending' && w.payoutSource !== 'video_special') {
        const list = pendingByUid.get(w.userId) ?? [];
        list.push(w);
        pendingByUid.set(w.userId, list);
      }
    }
    const approvablePendingKeys = new Set<string>();
    const blockedReasonByKey = new Map<string, 'exceeds_reserved' | 'exceeds_commission' | 'video_only'>();
    const reservedPendingByUid = new Map<string, number>();

    for (const [uid, list] of pendingByUid.entries()) {
      const member = membersByUid.get(uid);
      const commissionEarned = member?.commissionEarned ?? 0;
      const remainingAfterApproved = payableCommissionByUid.get(uid) ?? 0;
      const sorted = [...list].sort(
        (a, b) => getCreatedMs(a.createdAt) - getCreatedMs(b.createdAt) || a.id.localeCompare(b.id),
      );
      let runningAllowance = remainingAfterApproved;
      let reservedSum = 0;

      for (const w of sorted) {
        const key = `${w.userId}::${w.id}`;
        if (w.amount > 0 && w.amount <= runningAllowance) {
          approvablePendingKeys.add(key);
          runningAllowance -= w.amount;
          reservedSum += w.amount;
        } else if (remainingAfterApproved >= w.amount && w.amount > 0) {
          blockedReasonByKey.set(key, 'exceeds_reserved');
        } else if (commissionEarned > 0) {
          blockedReasonByKey.set(key, 'exceeds_commission');
        } else {
          blockedReasonByKey.set(key, 'video_only');
        }
      }
      reservedPendingByUid.set(uid, reservedSum);
    }

    return { approvablePendingKeys, blockedReasonByKey, reservedPendingByUid };
  }, [withdrawals, membersByUid, payableCommissionByUid]);

  const isWithdrawalApprovable = useCallback(
    (w: AdminWithdrawalRow) => {
      if (w.payoutSource === 'video_special') {
        return false;
      }
      if (w.status === 'pending') {
        return withdrawalReservationState.approvablePendingKeys.has(`${w.userId}::${w.id}`);
      }
      return w.status === 'approved' && (payableCommissionByUid.get(w.userId) ?? 0) >= w.amount;
    },
    [payableCommissionByUid, withdrawalReservationState.approvablePendingKeys],
  );

  const stats = useMemo(() => {
    let activeCount = 0;
    let totalBalance = 0;
    let totalPackageRevenue = 0;
    for (const m of members) {
      if (m.activationStatus === 'active') {
        activeCount += 1;
        totalPackageRevenue += getPackageById(m.packageId).priceTsh;
      }
      totalBalance += m.balance;
    }
    let pendingWithdrawCount = 0;
    let pendingWithdrawSum = 0;
    let pendingPayableFees = 0;
    let pendingWithdrawNetSum = 0;
    let totalApprovedFees = 0;
    let totalApprovedNet = 0;
    for (const w of withdrawals) {
      const isSpecial = w.payoutSource === 'video_special';
      if (w.status === 'approved') {
        if (!isSpecial) {
          totalApprovedFees += w.fee;
          totalApprovedNet += w.netAmount;
        }
      } else if (w.status === 'pending') {
        if (isWithdrawalApprovable(w)) {
          pendingWithdrawCount += 1;
          pendingWithdrawSum += w.amount;
          if (!isSpecial) {
            pendingPayableFees += w.fee;
            pendingWithdrawNetSum += w.netAmount;
          }
        }
      }
    }
    let totalCommissionSum = 0;
    for (const c of commissions) {
      totalCommissionSum += c.amount;
    }
    const totalMembers =
      serverUserCounts !== null
        ? Math.max(serverUserCounts.total, members.length)
        : members.length;
    const effectiveActiveCount =
      serverUserCounts !== null
        ? Math.max(serverUserCounts.active, activeCount)
        : activeCount;
    return {
      totalMembers,
      activeCount: effectiveActiveCount,
      pendingCount: Math.max(0, totalMembers - effectiveActiveCount),
      totalBalance,
      totalPackageRevenue,
      pendingWithdrawCount,
      pendingWithdrawSum,
      pendingPayableFees,
      pendingWithdrawNetSum,
      totalApprovedFees,
      totalApprovedNet,
      totalCommissionSum,
    };
  }, [members, serverUserCounts, withdrawals, commissions, isWithdrawalApprovable]);

  const filteredMembers = useMemo(() => {
    return members.filter((m) => {
      if (memberFilter === 'active' && m.activationStatus !== 'active') return false;
      if (memberFilter === 'pending' && m.activationStatus === 'active') return false;
      return matchesMemberQuery(m, searchQuery);
    });
  }, [members, memberFilter, searchQuery]);

  const filteredWithdrawals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return withdrawals
      .filter((w) => {
        if (withdrawalFilter !== 'all' && w.status !== withdrawalFilter) return false;
        if (!q) return true;
        const member = membersByUid.get(w.userId);
        return (
          w.id.toLowerCase().includes(q) ||
          w.phone.toLowerCase().includes(q) ||
          (member?.username ?? '').toLowerCase().includes(q) ||
          (member?.fullName ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // Prioritize payable withdrawals (referral or special video access) above blocked video requests
        const aPayable = a.status === 'pending' && isWithdrawalApprovable(a) ? 0 : 1;
        const bPayable = b.status === 'pending' && isWithdrawalApprovable(b) ? 0 : 1;
        if (aPayable !== bPayable) return aPayable - bPayable;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [withdrawals, withdrawalFilter, searchQuery, membersByUid, isWithdrawalApprovable]);

  const filteredCommissions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return commissions;
    return commissions.filter((c) => {
      const recipient = membersByUid.get(c.recipientUid);
      return (
        c.buyerUsername.toLowerCase().includes(q) ||
        (recipient?.username ?? '').toLowerCase().includes(q) ||
        c.orderId.toLowerCase().includes(q) ||
        `level ${c.level}`.includes(q)
      );
    });
  }, [commissions, searchQuery, membersByUid]);

  const commissionsByBuyerUid = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>();
    for (const c of commissions) {
      const prev = map.get(c.buyerUid) ?? { count: 0, total: 0 };
      prev.count += 1;
      prev.total += Math.max(0, Math.round(Number(c.amount || 0)));
      map.set(c.buyerUid, prev);
    }
    return map;
  }, [commissions]);

  const referralBalanceData = useMemo(() => {
    const directStatsByCode = new Map<string, { total: number; active: number }>();
    const childrenByCode = new Map<string, MemberProfile[]>();
    for (const m of members) {
      const code = (m.invitedByCode ?? '').trim().toLowerCase();
      if (!code) continue;
      const entry = directStatsByCode.get(code) ?? { total: 0, active: 0 };
      entry.total += 1;
      if (m.activationStatus === 'active') entry.active += 1;
      directStatsByCode.set(code, entry);

      const list = childrenByCode.get(code) ?? [];
      list.push(m);
      childrenByCode.set(code, list);
    }

    const makeEmptyLevel = (): LevelBreakdown => ({
      total: 0,
      active: 0,
      starterActive: 0,
      proActive: 0,
      vipActive: 0,
      expectedTsh: 0,
      ledgerTsh: 0,
      ledgerCount: 0,
    });

    const getSubtreeStats = (rootUsername: string, rootUid: string) => {
      const l1 = makeEmptyLevel();
      const l2 = makeEmptyLevel();
      const l3 = makeEmptyLevel();
      const rootCode = rootUsername.trim().toLowerCase();
      if (!rootCode) return { total: 0, active: 0, l1, l2, l3 };
      const visited = new Set<string>([rootUid]);
      let frontier = childrenByCode.get(rootCode) ?? [];
      let total = 0;
      let active = 0;
      const levels: [LevelBreakdown, LevelBreakdown, LevelBreakdown] = [l1, l2, l3];
      for (let depth = 1; depth <= 3 && frontier.length > 0; depth += 1) {
        const nextFrontier: MemberProfile[] = [];
        const bucket = levels[depth - 1];
        for (const node of frontier) {
          if (visited.has(node.uid)) continue;
          visited.add(node.uid);
          total += 1;
          bucket.total += 1;
          if (node.activationStatus === 'active') {
            active += 1;
            bucket.active += 1;
            const pkg = getPackageById(node.packageId);
            if (pkg.id === 'vip') bucket.vipActive += 1;
            else if (pkg.id === 'pro') bucket.proActive += 1;
            else bucket.starterActive += 1;
            bucket.expectedTsh +=
              depth === 1
                ? pkg.commissions.level1
                : depth === 2
                  ? pkg.commissions.level2
                  : pkg.commissions.level3;
          }
          if (depth < 3) {
            const nodeCode = node.username.trim().toLowerCase();
            if (nodeCode) {
              const kids = childrenByCode.get(nodeCode);
              if (kids) nextFrontier.push(...kids);
            }
          }
        }
        frontier = nextFrontier;
      }
      return { total, active, l1, l2, l3 };
    };

    const commSumByUid = new Map<string, number>();
    const commCountByUid = new Map<string, number>();
    const commByUidLevel = new Map<
      string,
      { l1Tsh: number; l1Cnt: number; l2Tsh: number; l2Cnt: number; l3Tsh: number; l3Cnt: number }
    >();
    for (const c of commissions) {
      commSumByUid.set(c.recipientUid, (commSumByUid.get(c.recipientUid) ?? 0) + c.amount);
      commCountByUid.set(c.recipientUid, (commCountByUid.get(c.recipientUid) ?? 0) + 1);
      const lv = commByUidLevel.get(c.recipientUid) ?? {
        l1Tsh: 0,
        l1Cnt: 0,
        l2Tsh: 0,
        l2Cnt: 0,
        l3Tsh: 0,
        l3Cnt: 0,
      };
      if (c.level === 2) {
        lv.l2Tsh += c.amount;
        lv.l2Cnt += 1;
      } else if (c.level === 3) {
        lv.l3Tsh += c.amount;
        lv.l3Cnt += 1;
      } else {
        lv.l1Tsh += c.amount;
        lv.l1Cnt += 1;
      }
      commByUidLevel.set(c.recipientUid, lv);
    }

    const approvedPaidByUid = new Map<string, number>();
    const pendingReservedByUid = new Map<string, number>();
    const pendingByUid = new Map<string, AdminWithdrawalRow[]>();
    for (const w of withdrawals) {
      if (w.payoutSource === 'video_special') continue;
      if (w.status === 'approved') {
        approvedPaidByUid.set(w.userId, (approvedPaidByUid.get(w.userId) ?? 0) + w.amount);
      } else if (w.status === 'pending') {
        pendingReservedByUid.set(w.userId, (pendingReservedByUid.get(w.userId) ?? 0) + w.amount);
        const list = pendingByUid.get(w.userId) ?? [];
        list.push(w);
        pendingByUid.set(w.userId, list);
      }
    }

    const rows: ReferralBalanceRow[] = [];
    const byUid = new Map<string, ReferralBalanceRow>();
    let totalEarnedAcrossMembers = 0;
    let totalPaid = 0;
    let totalOwed = 0;
    let totalCurrentBalance = 0;
    let totalPendingRequested = 0;
    let earnersCount = 0;
    let owedCount = 0;
    let paidCount = 0;
    let invitersCount = 0;
    let invitedMembersTotal = 0;
    let invitedActiveCount = 0;
    let invitedRevenueSum = 0;

    for (const m of members) {
      if ((m.invitedByCode ?? '').trim().length > 0) {
        invitedMembersTotal += 1;
        if (m.activationStatus === 'active') {
          invitedActiveCount += 1;
          invitedRevenueSum += getPackageById(m.packageId).priceTsh;
        }
      }

      const ledgerSum = commSumByUid.get(m.uid) ?? 0;
      // Single stable source of truth: m.commissionEarned (enforced by Firestore withdrawals & Admin approval).
      // Ledger differences are shown separately as a diagnostic label instead of making the balance jump.
      const totalReferralEarned = Math.max(0, m.commissionEarned);
      const rawApproved = approvedPaidByUid.get(m.uid) ?? 0;
      const rawPending = pendingReservedByUid.get(m.uid) ?? 0;
      const paidForUser = totalReferralEarned > 0 ? Math.min(totalReferralEarned, rawApproved) : 0;
      const owedBalance = Math.max(0, totalReferralEarned - rawApproved);
      const currentBalance = Math.max(0, owedBalance - rawPending);

      let remainingAllowance = owedBalance;
      let pendingPayableSum = 0;
      const sortedPending = [...(pendingByUid.get(m.uid) ?? [])].sort((a, b) => {
        const aMs = new Date(a.createdAt).getTime();
        const bMs = new Date(b.createdAt).getTime();
        return (Number.isFinite(aMs) ? aMs : 0) - (Number.isFinite(bMs) ? bMs : 0) || a.id.localeCompare(b.id);
      });
      for (const w of sortedPending) {
        if (w.amount > 0 && w.amount <= remainingAllowance) {
          pendingPayableSum += w.amount;
          remainingAllowance -= w.amount;
        }
      }

      const direct = directStatsByCode.get(m.username.trim().toLowerCase()) ?? {
        total: 0,
        active: 0,
      };
      if (direct.total > 0) invitersCount += 1;
      const commissionTxCount = commCountByUid.get(m.uid) ?? 0;

      if (totalReferralEarned > 0) {
        earnersCount += 1;
        totalEarnedAcrossMembers += totalReferralEarned;
        totalPaid += paidForUser;
        totalOwed += owedBalance;
        totalCurrentBalance += currentBalance;
        totalPendingRequested += pendingPayableSum;
      }
      if (currentBalance > 0 || owedBalance > 0) owedCount += 1;
      if (paidForUser > 0) paidCount += 1;

      const rowItem: ReferralBalanceRow = {
        member: m,
        totalReferralEarned,
        ledgerSum,
        expectedTeamTotal: 0,
        l1: makeEmptyLevel(),
        l2: makeEmptyLevel(),
        l3: makeEmptyLevel(),
        totalPaid: paidForUser,
        pendingReserved: pendingPayableSum,
        owedBalance,
        currentBalance,
        pendingPayableSum,
        directInviteCount: direct.total,
        activeDirectCount: direct.active,
        teamInviteCount: 0,
        teamActiveCount: 0,
        commissionTxCount,
      };
      byUid.set(m.uid, rowItem);

      if (totalReferralEarned > 0 || ledgerSum > 0 || direct.total > 0 || commissionTxCount > 0) {
        const teamStats = getSubtreeStats(m.username, m.uid);
        const lv = commByUidLevel.get(m.uid);
        if (lv) {
          teamStats.l1.ledgerTsh = lv.l1Tsh;
          teamStats.l1.ledgerCount = lv.l1Cnt;
          teamStats.l2.ledgerTsh = lv.l2Tsh;
          teamStats.l2.ledgerCount = lv.l2Cnt;
          teamStats.l3.ledgerTsh = lv.l3Tsh;
          teamStats.l3.ledgerCount = lv.l3Cnt;
        }
        rowItem.l1 = teamStats.l1;
        rowItem.l2 = teamStats.l2;
        rowItem.l3 = teamStats.l3;
        rowItem.expectedTeamTotal =
          teamStats.l1.expectedTsh + teamStats.l2.expectedTsh + teamStats.l3.expectedTsh;
        rowItem.teamInviteCount = teamStats.total;
        rowItem.teamActiveCount = teamStats.active;
        rows.push(rowItem);
      }
    }

    rows.sort((a, b) => {
      if (b.currentBalance !== a.currentBalance) return b.currentBalance - a.currentBalance;
      if (b.owedBalance !== a.owedBalance) return b.owedBalance - a.owedBalance;
      if (b.totalReferralEarned !== a.totalReferralEarned) {
        return b.totalReferralEarned - a.totalReferralEarned;
      }
      return b.directInviteCount - a.directInviteCount;
    });

    const totalReferralCommissions = totalEarnedAcrossMembers;
    const totalOwedAdjusted = Math.max(0, totalOwed);

    return {
      rows,
      byUid,
      totalReferralCommissions,
      totalPaid,
      totalOwed: totalOwedAdjusted,
      totalCurrentBalance,
      totalPendingRequested,
      earnersCount,
      owedCount,
      paidCount,
      invitersCount,
      invitedMembersTotal,
      invitedActiveCount,
      invitedRevenueSum,
    };
  }, [members, commissions, withdrawals]);

  const firstCommByBuyerUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of commissions) {
      if (!c.buyerUid || !c.createdAt) continue;
      const prev = map.get(c.buyerUid);
      if (!prev || new Date(c.createdAt).getTime() < new Date(prev).getTime()) {
        map.set(c.buyerUid, c.createdAt);
      }
    }
    return map;
  }, [commissions]);

  const todayActiveData = useMemo(() => {
    const todayKey = toEatDateKey(new Date().toISOString());
    const latestActivityByUid = new Map<string, string>();
    const bumpActivity = (uid: string, iso?: string) => {
      if (!uid || !iso || toEatDateKey(iso) !== todayKey) return;
      const prev = latestActivityByUid.get(uid);
      if (!prev || new Date(iso).getTime() > new Date(prev).getTime()) {
        latestActivityByUid.set(uid, iso);
      }
    };

    for (const w of withdrawals) {
      bumpActivity(w.userId, w.createdAt);
    }
    for (const c of commissions) {
      bumpActivity(c.buyerUid, c.createdAt);
      bumpActivity(c.recipientUid, c.createdAt);
    }

    const referralByUid = new Map<string, ReferralBalanceRow>();
    for (const r of referralBalanceData.rows) {
      referralByUid.set(r.member.uid, r);
    }

    const activeRows: Array<{
      member: MemberProfile;
      joinedToday: boolean;
      activatedToday: boolean;
      activatedIso: string | null;
      activatedExact: boolean;
      lastActiveIso: string;
      totalReferralEarned: number;
      totalPaid: number;
      pendingReserved: number;
      owedBalance: number;
      currentBalance: number;
      directInviteCount: number;
    }> = [];

    let joinedTodayCount = 0;
    let activatedTodayCount = 0;
    let activatedTodayFromOldCount = 0;
    let joinedTodayPaidCount = 0;
    let joinedTodayInactiveCount = 0;
    let activeReturningNotPaidTodayCount = 0;
    let todayPackageRevenue = 0;

    for (const m of members) {
      const joinedToday = toEatDateKey(m.createdAt) === todayKey;
      const isPaid = m.activationStatus === 'active';
      const activationMeta = isPaid
        ? resolveMemberActivationMeta(m, firstCommByBuyerUid.get(m.uid))
        : null;
      const activatedToday =
        isPaid && activationMeta !== null && toEatDateKey(activationMeta.activatedIso) === todayKey;

      bumpActivity(m.uid, m.createdAt);
      bumpActivity(m.uid, m.updatedAt);
      if (activationMeta) {
        bumpActivity(m.uid, activationMeta.activatedIso);
      }

      const lastActiveIso = latestActivityByUid.get(m.uid);
      if (!joinedToday && !activatedToday && !lastActiveIso) continue;

      if (joinedToday) {
        joinedTodayCount += 1;
        if (isPaid) {
          joinedTodayPaidCount += 1;
        } else {
          joinedTodayInactiveCount += 1;
        }
      }

      if (activatedToday) {
        activatedTodayCount += 1;
        todayPackageRevenue += getPackageById(m.packageId).priceTsh;
        if (!joinedToday) {
          activatedTodayFromOldCount += 1;
        }
      } else if (isPaid && lastActiveIso) {
        activeReturningNotPaidTodayCount += 1;
      }

      const refRow = referralByUid.get(m.uid) ?? referralBalanceData.byUid.get(m.uid);
      activeRows.push({
        member: m,
        joinedToday,
        activatedToday,
        activatedIso: activationMeta?.activatedIso ?? null,
        activatedExact: activationMeta?.activatedExact ?? false,
        lastActiveIso:
          lastActiveIso ||
          activationMeta?.activatedIso ||
          m.updatedAt ||
          m.createdAt ||
          new Date().toISOString(),
        totalReferralEarned: refRow?.totalReferralEarned ?? m.commissionEarned,
        totalPaid: refRow?.totalPaid ?? 0,
        pendingReserved: refRow?.pendingReserved ?? 0,
        owedBalance: refRow?.owedBalance ?? (payableCommissionByUid.get(m.uid) ?? 0),
        currentBalance: refRow?.currentBalance ?? (payableCommissionByUid.get(m.uid) ?? 0),
        directInviteCount: refRow?.directInviteCount ?? 0,
      });
    }

    activeRows.sort(
      (a, b) => new Date(b.lastActiveIso).getTime() - new Date(a.lastActiveIso).getTime(),
    );

    return {
      todayKey,
      rows: activeRows,
      activeTodayCount: activeRows.length,
      joinedTodayCount,
      activatedTodayCount,
      activatedTodayFromOldCount,
      activeReturningNotPaidTodayCount,
      joinedTodayPaidCount,
      joinedTodayInactiveCount,
      todayPackageRevenue,
    };
  }, [
    members,
    withdrawals,
    commissions,
    firstCommByBuyerUid,
    referralBalanceData.rows,
    referralBalanceData.byUid,
    payableCommissionByUid,
  ]);

  const systemEarningsData = useMemo(() => {
    const todayKey = toEatDateKey(new Date().toISOString());
    const tierBuckets = new Map<
      PackageId,
      {
        pkgId: PackageId;
        name: string;
        priceTsh: number;
        commissionPoolPerMember: number;
        systemEarningPerMember: number;
        activeCount: number;
        totalRevenue: number;
        totalCommissionPool: number;
        totalSystemEarning: number;
      }
    >();

    for (const pkg of PAYMENT_PACKAGES) {
      const commissionPoolPerMember =
        pkg.commissions.level1 + pkg.commissions.level2 + pkg.commissions.level3;
      const systemEarningPerMember = Math.max(0, pkg.priceTsh - commissionPoolPerMember);
      tierBuckets.set(pkg.id, {
        pkgId: pkg.id,
        name: pkg.name,
        priceTsh: pkg.priceTsh,
        commissionPoolPerMember,
        systemEarningPerMember,
        activeCount: 0,
        totalRevenue: 0,
        totalCommissionPool: 0,
        totalSystemEarning: 0,
      });
    }

    const activeMemberRows: Array<{
      member: MemberProfile;
      priceTsh: number;
      commissionPool: number;
      systemEarning: number;
    }> = [];

    let totalSystemEarnings = 0;
    let totalCommissionPool = 0;
    let todaySystemEarnings = 0;

    for (const m of members) {
      if (m.activationStatus !== 'active') continue;
      const bucket = tierBuckets.get(m.packageId) ?? tierBuckets.get('starter')!;
      bucket.activeCount += 1;
      bucket.totalRevenue += bucket.priceTsh;
      bucket.totalCommissionPool += bucket.commissionPoolPerMember;
      bucket.totalSystemEarning += bucket.systemEarningPerMember;

      totalSystemEarnings += bucket.systemEarningPerMember;
      totalCommissionPool += bucket.commissionPoolPerMember;

      const actMeta = resolveMemberActivationMeta(m, firstCommByBuyerUid.get(m.uid));
      if (toEatDateKey(actMeta.activatedIso) === todayKey) {
        todaySystemEarnings += bucket.systemEarningPerMember;
      }

      activeMemberRows.push({
        member: m,
        priceTsh: bucket.priceTsh,
        commissionPool: bucket.commissionPoolPerMember,
        systemEarning: bucket.systemEarningPerMember,
      });
    }

    const tiers = PAYMENT_PACKAGES.map((pkg) => tierBuckets.get(pkg.id)!);
    const actualNetAfterCommissions = Math.max(
      0,
      stats.totalPackageRevenue - referralBalanceData.totalReferralCommissions,
    );

    return {
      tiers,
      activeMemberRows,
      activeCount: activeMemberRows.length,
      totalSystemEarnings,
      totalCommissionPool,
      todaySystemEarnings,
      actualNetAfterCommissions,
    };
  }, [
    members,
    firstCommByBuyerUid,
    stats.totalPackageRevenue,
    referralBalanceData.totalReferralCommissions,
  ]);

  const filterReferralRows = useCallback(
    (queryStr: string) => {
      return referralBalanceData.rows.filter((row) => {
        if (referralFilter === 'earners' && row.totalReferralEarned <= 0) return false;
        if (referralFilter === 'owed' && row.owedBalance <= 0) return false;
        if (referralFilter === 'paid' && row.totalPaid <= 0) return false;
        return matchesMemberQuery(row.member, queryStr);
      });
    },
    [referralBalanceData.rows, referralFilter],
  );

  const handleAdminAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const cleanUser = usernameInput.trim();
    if (cleanUser.length < 3) {
      setAuthError('Weka username sahihi ya Admin (mfano: Admin350).');
      return;
    }

    if (needsSetup) {
      if (passwordInput.length < 8) {
        setAuthError('Neno la siri linapaswa kuwa na angalau herufi 8.');
        return;
      }
      if (passwordInput !== confirmPasswordInput) {
        setAuthError('Maneno ya siri hayafanani. Hakikisha yameandikwa sawa.');
        return;
      }
    } else if (!passwordInput) {
      setAuthError('Weka neno la siri.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/admin/setup' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, password: passwordInput }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        username?: string;
        envLocked?: boolean;
        needsSetup?: boolean;
        error?: string;
      };

      if (!res.ok) {
        if (data.needsSetup) setNeedsSetup(true);
        setAuthError(data.error || 'Imeshindwa kuingia.');
        return;
      }

      if (data.token) {
        const nextUsername = data.username || cleanUser;
        const now = Date.now();
        lastActivityRef.current = now;
        lastPersistedActivityWriteRef.current = now;
        writePersistedAdminSession(data.token, nextUsername, now);
        setAdminToken(data.token);
        setAdminUsername(nextUsername);
        setEnvLocked(Boolean(data.envLocked));
        setNeedsSetup(false);
        setPasswordInput('');
        setConfirmPasswordInput('');
        setAuthError(null);
      }
    } catch (err) {
      const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      setAuthError(
        host && !host.includes('vercel.app') && !host.includes('localhost') && !host.includes('run.app')
          ? `Hitilafu ya mtandao kwenye ${host}${detail}. Hakikisha "${host}" imeunganishwa kwenye Vercel Domains ili kuingia moja kwa moja.`
          : `Hitilafu ya mtandao wakati wa kuingia${detail}.`,
      );
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogoutAdmin = async () => {
    if (adminToken) {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }).catch(() => {});
    }
    clearPersistedAdminSession();
    setAdminToken(null);
    setAdminUsername('');
    setPasswordInput('');
  };

  const handlePasswordChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setPwChangeErr(null);
    setPwChangeMsg(null);
    if (newPasswordInput.length < 8) {
      setPwChangeErr('Neno jipya la siri liwe na angalau herufi 8.');
      return;
    }
    setPwChangeLoading(true);
    try {
      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          currentPassword: currentPasswordInput,
          newPassword: newPasswordInput,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setPwChangeErr(data.error || 'Imeshindwa kubadili neno la siri.');
        return;
      }
      setCurrentPasswordInput('');
      setNewPasswordInput('');
      setPwChangeMsg('Neno la siri limebadilishwa kikamilifu.');
    } catch {
      setPwChangeErr('Hitilafu ya mtandao.');
    } finally {
      setPwChangeLoading(false);
    }
  };

  const handleRunSelcomDiagnostic = async () => {
    if (!adminToken) return;
    setDiagLoading(true);
    try {
      const res = await fetch('/api/admin/selcom-check', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as SelcomDiagnosticResult & { error?: string };
      if (!res.ok && !data.egressIp) {
        pushToast('err', data.error || 'Imeshindwa kukagua Selcom.');
        return;
      }
      setDiagResult(data);
      if (data.lastSelcomStatus !== undefined) {
        setLastSelcomStatus(data.lastSelcomStatus);
      }
    } catch {
      pushToast('err', 'Imeshindwa kuwasiliana na seva.');
    } finally {
      setDiagLoading(false);
    }
  };

  const handleRunSelcomTestPush = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    if (!selcomTestPhone.trim()) {
      pushToast('err', 'Weka namba yako ya simu kupokea ombi la PIN la jaribio.');
      return;
    }
    setSelcomTestLoading(true);
    setSelcomTestResult(null);
    try {
      const res = await fetch('/api/admin/selcom-test-push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          phone: selcomTestPhone.trim(),
          amount: 1000,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as SelcomCheckoutDiagnostic & {
        lastSelcomStatus?: SelcomCheckoutDiagnostic | null;
      };
      setSelcomTestResult(data);
      if (data.lastSelcomStatus) {
        setLastSelcomStatus(data.lastSelcomStatus);
      }
      if (data.ok) {
        pushToast(
          'ok',
          `PIN Push ya jaribio imekubaliwa na Selcom (${data.resultcode || '000'})! Angalia simu yako.`,
        );
      } else {
        pushToast('err', data.error || data.message || 'Selcom imekataa kutuma PIN Push.');
      }
    } catch {
      pushToast('err', 'Hitilafu ya mtandao wakati wa kujaribu Selcom PIN Push.');
    } finally {
      setSelcomTestLoading(false);
    }
  };

  const handleRunAutoOrderLookup = async (e?: React.FormEvent, explicitQuery?: string) => {
    if (e) e.preventDefault();
    if (!adminToken) return;
    const q = (explicitQuery ?? autoLookupQuery).trim();
    if (explicitQuery) setAutoLookupQuery(q);
    if (q.length < 3) {
      setAutoLookupError('Andika angalau herufi/namba 3 (Order AC..., Ref, TransID, @username, au simu).');
      return;
    }
    setAutoLookupLoading(true);
    setAutoLookupError(null);
    try {
      const res = await fetch('/api/admin/selcom-lookup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ query: q }),
      });
      const data = (await res.json().catch(() => ({}))) as NonNullable<typeof autoLookupResult> & {
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setAutoLookupResult(null);
        setAutoLookupError(data.error || 'Imeshindwa kukagua muamala wa automatic.');
        return;
      }
      setAutoLookupResult(data);
      setServerOrderFilter('all');
      if (data.verdict?.autoActivatedNow) {
        pushToast(
          'ok',
          `Akaunti ya @${data.verdict.ownerUsername || 'mteja'} imewashwa moja kwa moja baada ya uthibitisho wa malipo.`,
        );
        void fetchOverview(adminToken);
      }
    } catch {
      setAutoLookupResult(null);
      setAutoLookupError('Hitilafu ya mtandao wakati wa kukagua oda ya automatic.');
    } finally {
      setAutoLookupLoading(false);
    }
  };

  const [syncingMissingUser, setSyncingMissingUser] = useState(false);

  const handleSyncMissingUserFromFirestore = async (ownerUsername: string | null, orderId: string | null) => {
    if (!adminToken || !ownerUsername) return;
    if (!isOwnerGoogleVerified) {
      pushToast('err', 'Ingia kwanza kwa akaunti ya Google ya Admin ili kuvuta taarifa kutoka Firestore.');
      return;
    }
    const cleanHandle = ownerUsername.replace(/^@+/, '').trim().toLowerCase();
    if (!cleanHandle) return;
    setSyncingMissingUser(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'users'), where('username', '==', cleanHandle), limit(1)),
      );
      if (snap.empty) {
        pushToast('err', `Akaunti @${cleanHandle} haikupatikana hata kwenye Firestore.`);
        return;
      }
      const userDoc = snap.docs[0];
      const raw = userDoc.data() as Record<string, unknown>;
      const toIso = (val: unknown): string | null => {
        if (!val) return null;
        if (val instanceof Timestamp) return val.toDate().toISOString();
        if (typeof val === 'string') return val;
        if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: unknown }).toDate === 'function') {
          return ((val as { toDate: () => Date }).toDate()).toISOString();
        }
        return null;
      };
      // Import as 'unpaid' so ONLY the server's live Selcom check activates the account atomically!
      const userRow = {
        uid: String(raw.uid ?? userDoc.id),
        username: String(raw.username ?? cleanHandle).toLowerCase(),
        email: typeof raw.email === 'string' ? raw.email : null,
        fullName: String(raw.fullName ?? cleanHandle),
        phone: String(raw.phone ?? ''),
        packageId: typeof raw.packageId === 'string' ? raw.packageId : 'starter',
        activationStatus: 'unpaid',
        lastOrderId: orderId || (typeof raw.lastOrderId === 'string' ? raw.lastOrderId : null),
        invitedByCode: typeof raw.invitedByCode === 'string' ? raw.invitedByCode : null,
        commissionEarned: Number(raw.commissionEarned ?? 0),
        lastClaimedCommissionId:
          typeof raw.lastClaimedCommissionId === 'string' ? raw.lastClaimedCommissionId : null,
        profit: Number(raw.profit ?? 0),
        balance: Number(raw.balance ?? 0),
        watchedIds: Array.isArray(raw.watchedIds) ? raw.watchedIds : [],
        videoWithdrawAllowed: raw.videoWithdrawAllowed === true,
        activatedAt: null,
        createdAt: toIso(raw.createdAt) || new Date().toISOString(),
        updatedAt: toIso(raw.updatedAt) || new Date().toISOString(),
      };

      const importRes = await fetch('/api/admin/neon-import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ table: 'users', rows: [userRow] }),
      });
      const importJson = (await importRes.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!importRes.ok || !importJson.ok) {
        pushToast('err', importJson.error || 'Imeshindwa kuhamisha akaunti kwenda Neon.');
        return;
      }

      // Also sync referral node if present so upline/referral link stays intact in Neon
      try {
        const refSnap = await getDoc(doc(db, 'referrals', cleanHandle));
        if (refSnap.exists()) {
          const rData = refSnap.data() as Record<string, unknown>;
          await fetch('/api/admin/neon-import', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              table: 'referrals',
              rows: [
                {
                  code: String(rData.code ?? cleanHandle).toLowerCase(),
                  ownerUid: String(rData.ownerUid ?? userRow.uid),
                  ownerUsername: String(rData.ownerUsername ?? cleanHandle).toLowerCase(),
                  parentCode: typeof rData.parentCode === 'string' ? rData.parentCode : null,
                  createdAt: toIso(rData.createdAt) || userRow.createdAt,
                },
              ],
            }),
          });
        }
      } catch {
        // Non-blocking referral node copy
      }

      pushToast('ok', `Akaunti @${cleanHandle} imevutwa kwenye Neon! Inathibitisha malipo sasa...`);
      // Re-run server-verified Kagua lookup to check Selcom live & auto-activate atomically
      await handleRunAutoOrderLookup(undefined, orderId || cleanHandle);
      void loadAdminFirestoreData(false, true, false);
    } catch {
      pushToast('err', 'Hitilafu wakati wa kuvuta akaunti kutoka Firestore.');
    } finally {
      setSyncingMissingUser(false);
    }
  };

  const handleRunNuntioTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    if (!nuntioTestPhone.trim()) {
      pushToast('err', 'Weka namba yako ya simu ya kupokea SMS ya jaribio.');
      return;
    }
    setNuntioTestLoading(true);
    setNuntioTestResult(null);
    try {
      const res = await fetch('/api/admin/nuntio-test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          phone: nuntioTestPhone.trim(),
          senderId: nuntioSenderId || 'NEXTWAVETZ',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as NuntioStatusEntry & { configured?: boolean };
      setNuntioTestResult(data);
      if (typeof data.configured === 'boolean') {
        setNuntioConfigured(data.configured);
      }
      if (data.ok) {
        pushToast(
          'ok',
          `SMS ya jaribio imetumwa (${data.status || 'sent'} · Sender: ${data.senderId || nuntioSenderId})!`,
        );
      } else {
        pushToast('err', data.error || 'Nuntio imekataa kutuma SMS.');
      }
    } catch {
      pushToast('err', 'Hitilafu ya mtandao wakati wa kujaribu Nuntio SMS.');
    } finally {
      setNuntioTestLoading(false);
    }
  };

  const formatGoogleAuthFailure = (err: unknown): string => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    const msg = err instanceof Error ? err.message : '';
    const host = typeof window !== 'undefined' ? window.location.hostname : 'domain hii';

    if (code === 'auth/unauthorized-domain') {
      return `Domain hii (${host}) bado haijaidhinishwa kwenye Firebase (${code}). Fungua Firebase Console → Authentication → Settings → Authorized domains kisha uongeze "${host}".`;
    }
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment' ||
      code === 'auth/web-storage-unsupported'
    ) {
      return `Pop-up imezuiwa kwenye kivinjari (${code}). ${
        !isEmbeddedIframe
          ? 'Bonyeza "Google Redirect (Simu)" hapa chini.'
          : 'Bonyeza "Tab Mpya" au ruhusu pop-ups.'
      }`;
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return `Dirisha la Google lilifungwa kabla ya kukamilika (${code}). Jaribu tena${
        !isEmbeddedIframe ? ' au tumia "Google Redirect (Simu)"' : ''
      }.`;
    }
    if (code === 'auth/network-request-failed') {
      return 'Hitilafu ya mtandao wakati wa kuwasiliana na Google (auth/network-request-failed).';
    }
    return `Imeshindwa kuthibitisha Google (${code || msg || 'hitilafu isiyojulikana'}).`;
  };

  const handleGoogleOwnerVerify = async (preferRedirect = false) => {
    setGoogleAuthError(null);
    setGoogleAuthLoading(true);
    try {
      if (preferRedirect && !isEmbeddedIframe) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }

      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user.email?.toLowerCase() !== OWNER_ADMIN_EMAIL) {
        setGoogleAuthError(
          `Akaunti iliyochaguliwa (${cred.user.email || 'haijulikani'}) si akaunti ya mmiliki (${OWNER_ADMIN_EMAIL}).`,
        );
      }
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (
        !preferRedirect &&
        !isEmbeddedIframe &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment' ||
          code === 'auth/web-storage-unsupported')
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          setGoogleAuthError(formatGoogleAuthFailure(redirectErr));
          return;
        }
      }
      setGoogleAuthError(formatGoogleAuthFailure(err));
    } finally {
      setGoogleAuthLoading(false);
    }
  };

  const handleAdminWriteError = (error: unknown, fallbackMessage: string) => {
    if (isFirestoreQuotaError(error)) {
      setFirestoreQuotaExceeded(true);
      pushToast(
        'err',
        'Kikomo cha bure cha database kwa leo kimefikiwa. Mabadiliko yamesimamishwa kwa muda.',
      );
      return;
    }
    pushToast('err', fallbackMessage);
  };

  const handleAdminActivateOrUpgrade = async (
    member: MemberProfile,
    targetPkg: PackageId,
    overrideOrderId?: string,
  ): Promise<boolean> => {
    const isAlreadyActive = member.activationStatus === 'active';
    const isSamePackage = member.packageId === targetPkg;
    if (isAlreadyActive && isSamePackage) {
      return false;
    }
    const isDowngrade =
      isAlreadyActive && PACKAGE_RANK[targetPkg] < PACKAGE_RANK[member.packageId];

    const busyKey = `member-${member.uid}-${targetPkg}`;
    setActionBusyKey(busyKey);
    let orderId =
      overrideOrderId?.trim() ||
      (isAlreadyActive && !isDowngrade
        ? `ADMIN_UPG_${Date.now().toString().slice(-8)}`
        : member.lastOrderId || `ADMIN_${Date.now().toString().slice(-8)}`);

    try {
      if ((await fetchDbBackendMode()) === 'neon') {
        if (!adminToken) {
          pushToast('err', 'Session ya Admin imeisha. Tafadhali ingia tena.');
          return false;
        }
        const res = await neonAdminActivate(adminToken, member.uid, targetPkg, overrideOrderId?.trim());
        if (!res.ok || !res.member) {
          pushToast('err', res.error || 'Imeshindwa kuwasha/kupandisha akaunti kwenye Neon.');
          return false;
        }
        const updatedMember = res.member;
        setMembers((prev) =>
          prev.map((m) => (m.uid === updatedMember.uid ? updatedMember : m)),
        );
        if (res.commissionsCreated && res.commissionsCreated.length > 0) {
          setCommissions((prev) => [...res.commissionsCreated!, ...prev]);
        }
        pushToast(
          'ok',
          `${updatedMember.fullName} (@${updatedMember.username}) amewashwa/amepandishwa kwenye ${targetPkg.toUpperCase()} (Neon)!`,
        );
        return true;
      }
      let shouldWriteUsedOrder = !isDowngrade;
      if (!isDowngrade) {
        const usedSnap = await getDoc(doc(db, 'used_orders', orderId));
        if (usedSnap.exists()) {
          const existingOwnerUid = String(usedSnap.data().ownerUid ?? '');
          if (existingOwnerUid && existingOwnerUid !== member.uid) {
            pushToast(
              'err',
              `Oda/Muamala "${orderId}" tayari ilishatumika kuwasha akaunti nyingine! Haiwezi kutumika mara mbili.`,
            );
            return false;
          }
          if (isAlreadyActive && !overrideOrderId?.trim()) {
            orderId = `ADMIN_UPG_${Date.now().toString().slice(-8)}`;
          } else {
            shouldWriteUsedOrder = false;
          }
        }
      }

      const batch = writeBatch(db);
      batch.update(doc(db, 'users', member.uid), {
        activationStatus: 'active',
        packageId: targetPkg,
        lastOrderId: orderId,
        ...(!isAlreadyActive ? { activatedAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      });

      if (shouldWriteUsedOrder) {
        batch.set(doc(db, 'used_orders', orderId), {
          id: orderId,
          ownerUid: member.uid,
          packageId: targetPkg,
          usedAt: serverTimestamp(),
        });
      }

      const teamSnap = await getDoc(doc(db, 'team_members', member.uid));
      if (teamSnap.exists()) {
        batch.update(doc(db, 'team_members', member.uid), {
          activationStatus: 'active',
          packageId: targetPkg,
          updatedAt: serverTimestamp(),
        });
      }

      // Issue deterministic L1-L3 upline commissions on initial activation or upgrade (skip on downgrade)
      const createdCommissions: CommissionRecord[] = [];
      const nowIso = new Date().toISOString();
      if (!isDowngrade) {
        const schedule = PACKAGE_COMMISSIONS[targetPkg];
        const amounts: [number, number, number] = [
          schedule.level1,
          schedule.level2,
          schedule.level3,
        ];
        let nextCode = member.invitedByCode;
        const seenUids = new Set<string>([member.uid]);

        for (let idx = 0; idx < 3; idx++) {
          if (!nextCode) break;
          const refSnap = await getDoc(doc(db, 'referrals', nextCode));
          if (!refSnap.exists()) break;
          const refData = refSnap.data();
          const recipientUid = String(refData.ownerUid ?? '');
          const level = (idx + 1) as 1 | 2 | 3;

          if (recipientUid && !seenUids.has(recipientUid)) {
            seenUids.add(recipientUid);
            const commissionId = `${member.uid}_${targetPkg}_L${level}`;
            const existingComm = await getDoc(doc(db, 'commissions', commissionId));
            if (!existingComm.exists()) {
              batch.set(doc(db, 'commissions', commissionId), {
                id: commissionId,
                recipientUid,
                buyerUid: member.uid,
                buyerUsername: member.username,
                packageId: targetPkg,
                level,
                amount: amounts[idx],
                orderId,
                status: 'earned',
                createdAt: serverTimestamp(),
              });
              createdCommissions.push({
                id: commissionId,
                recipientUid,
                buyerUid: member.uid,
                buyerUsername: member.username,
                packageId: targetPkg,
                level,
                amount: amounts[idx],
                orderId,
                status: 'earned',
                createdAt: nowIso,
              });
            }
          }
          nextCode = typeof refData.parentCode === 'string' ? refData.parentCode : undefined;
        }
      }

      await batch.commit();
      setMembers((prev) =>
        prev.map((item) =>
          item.uid === member.uid
            ? {
                ...item,
                activationStatus: 'active',
                packageId: targetPkg,
                lastOrderId: orderId,
                ...(!isAlreadyActive ? { activatedAt: nowIso } : {}),
                updatedAt: nowIso,
              }
            : item,
        ),
      );
      if (createdCommissions.length > 0) {
        setCommissions((prev) => {
          const existingIds = new Set(prev.map((c) => c.id));
          const uniqueNew = createdCommissions.filter((c) => !existingIds.has(c.id));
          return uniqueNew.length > 0 ? [...uniqueNew, ...prev] : prev;
        });
      }
      if (!isAlreadyActive) {
        setServerUserCounts((prev) =>
          prev ? { ...prev, active: prev.active + 1 } : prev,
        );
      }
      patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => {
        const nextMembers = cached.members.map((item) =>
          item.uid === member.uid
            ? {
                ...item,
                activationStatus: 'active' as const,
                packageId: targetPkg,
                lastOrderId: orderId,
                ...(!isAlreadyActive ? { activatedAt: nowIso } : {}),
                updatedAt: nowIso,
              }
            : item,
        );
        const existingCommIds = new Set(cached.commissions.map((c) => c.id));
        const uniqueNew = createdCommissions.filter((c) => !existingCommIds.has(c.id));
        const nextCounts =
          cached.serverUserCounts && !isAlreadyActive
            ? {
                ...cached.serverUserCounts,
                active: cached.serverUserCounts.active + 1,
              }
            : cached.serverUserCounts;
        return {
          members: nextMembers,
          serverUserCounts: nextCounts,
          commissions: uniqueNew.length > 0 ? [...uniqueNew, ...cached.commissions] : cached.commissions,
        };
      });
      const targetPkgName = getPackageById(targetPkg).name;
      pushToast(
        'ok',
        !isAlreadyActive
          ? `@${member.username} amethibitishwa kwenye ${targetPkgName}.`
          : isDowngrade
            ? `@${member.username} ameshushwa rasmi kwenda ${targetPkgName}.`
            : `@${member.username} amepandishwa rasmi kwenda ${targetPkgName}.`,
      );
      return true;
    } catch (error) {
      console.error('Admin activation/package change error:', error);
      handleAdminWriteError(
        error,
        'Imeshindwa kusasisha akaunti. Hakikisha umeunganisha Google ya mmiliki.',
      );
      return false;
    } finally {
      setActionBusyKey(null);
    }
  };

  const prepareBuyerCommissionClawback = async (
    buyerUid: string,
    skipRecipientUid?: string,
  ): Promise<{
    commRefs: DocumentReference[];
    commIds: Set<string>;
    uplineAdjustments: Array<{
      uid: string;
      nextCommissionEarned: number;
      nextProfit: number;
      nextBalance: number;
      deductedAmount: number;
    }>;
    totalDeletedAmount: number;
    totalClaimedDeducted: number;
  }> => {
    const commSnap = await getDocs(
      query(collection(db, 'commissions'), where('buyerUid', '==', buyerUid)),
    );
    const commRefs: DocumentReference[] = [];
    const commIds = new Set<string>();
    const claimedByRecipient = new Map<string, number>();
    let totalDeletedAmount = 0;

    for (const dSnap of commSnap.docs) {
      const data = dSnap.data();
      const amount = Math.max(0, Math.round(Number(data.amount ?? 0)));
      const recipientUid = typeof data.recipientUid === 'string' ? data.recipientUid : '';
      const status = typeof data.status === 'string' ? data.status : 'earned';
      commRefs.push(dSnap.ref);
      commIds.add(dSnap.id);
      totalDeletedAmount += amount;

      if (
        status === 'claimed' &&
        amount > 0 &&
        recipientUid &&
        recipientUid !== skipRecipientUid
      ) {
        claimedByRecipient.set(
          recipientUid,
          (claimedByRecipient.get(recipientUid) ?? 0) + amount,
        );
      }
    }

    const uplineEntries = Array.from(claimedByRecipient.entries());
    const uplineSnaps = await Promise.all(
      uplineEntries.map(([uid]) => getDoc(doc(db, 'users', uid))),
    );

    const uplineAdjustments: Array<{
      uid: string;
      nextCommissionEarned: number;
      nextProfit: number;
      nextBalance: number;
      deductedAmount: number;
    }> = [];
    let totalClaimedDeducted = 0;

    uplineEntries.forEach(([uid, claimedAmount], idx) => {
      const uSnap = uplineSnaps[idx];
      if (!uSnap.exists()) return;
      const uData = uSnap.data();
      const currComm = Math.max(0, Math.round(Number(uData.commissionEarned ?? 0)));
      const currProfit = Math.max(0, Math.round(Number(uData.profit ?? 0)));
      const currBalance = Math.max(0, Math.round(Number(uData.balance ?? 0)));
      const nextCommissionEarned = Math.max(0, currComm - claimedAmount);
      const nextProfit = Math.max(0, currProfit - claimedAmount);
      const nextBalance = Math.min(Math.max(0, currBalance - claimedAmount), nextProfit);

      if (
        nextCommissionEarned !== currComm ||
        nextProfit !== currProfit ||
        nextBalance !== currBalance
      ) {
        uplineAdjustments.push({
          uid,
          nextCommissionEarned,
          nextProfit,
          nextBalance,
          deductedAmount: claimedAmount,
        });
        totalClaimedDeducted += claimedAmount;
      }
    });

    return {
      commRefs,
      commIds,
      uplineAdjustments,
      totalDeletedAmount,
      totalClaimedDeducted,
    };
  };

  const handleClawbackMemberCommissions = async (member: MemberProfile): Promise<boolean> => {
    const busyKey = `clawback-${member.uid}`;
    setActionBusyKey(busyKey);
    try {
      const clawback = await prepareBuyerCommissionClawback(member.uid);
      if (clawback.commRefs.length === 0) {
        pushToast('ok', `Hakuna kamisheni zilizobaki za kukata kutoka kwa @${member.username}.`);
        return false;
      }

      const batch = writeBatch(db);
      for (const adj of clawback.uplineAdjustments) {
        batch.update(doc(db, 'users', adj.uid), {
          commissionEarned: adj.nextCommissionEarned,
          profit: adj.nextProfit,
          balance: adj.nextBalance,
          updatedAt: serverTimestamp(),
        });
      }
      for (const ref of clawback.commRefs) {
        batch.delete(ref);
      }
      await batch.commit();

      const nowIso = new Date().toISOString();
      const adjByUid = new Map(clawback.uplineAdjustments.map((a) => [a.uid, a]));
      setMembers((prev) =>
        prev.map((item) => {
          const adj = adjByUid.get(item.uid);
          if (!adj) return item;
          return {
            ...item,
            commissionEarned: adj.nextCommissionEarned,
            profit: adj.nextProfit,
            balance: adj.nextBalance,
            updatedAt: nowIso,
          };
        }),
      );
      setCommissions((prev) => prev.filter((c) => !clawback.commIds.has(c.id)));
      patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => ({
        members: cached.members.map((item) => {
          const adj = adjByUid.get(item.uid);
          if (!adj) return item;
          return {
            ...item,
            commissionEarned: adj.nextCommissionEarned,
            profit: adj.nextProfit,
            balance: adj.nextBalance,
            updatedAt: nowIso,
          };
        }),
        commissions: cached.commissions.filter((c) => !clawback.commIds.has(c.id)),
      }));

      pushToast(
        'ok',
        `Kamisheni ${clawback.commRefs.length} (${formatTsh(clawback.totalDeletedAmount)}) za @${member.username} zimefutwa na kukatwa kwa viongozi ${clawback.uplineAdjustments.length} (L1–L3)!`,
      );
      return true;
    } catch (error) {
      console.error('Admin commission clawback error:', error);
      handleAdminWriteError(
        error,
        'Imeshindwa kukata kamisheni za L1–L3. Hakikisha umeunganisha Google ya mmiliki.',
      );
      return false;
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleAdminDeactivate = async (member: MemberProfile): Promise<boolean> => {
    if (member.activationStatus !== 'active') return false;
    const busyKey = `deactivate-${member.uid}`;
    setActionBusyKey(busyKey);
    try {
      const [teamSnap, clawback] = await Promise.all([
        getDoc(doc(db, 'team_members', member.uid)),
        prepareBuyerCommissionClawback(member.uid),
      ]);

      const batch = writeBatch(db);
      batch.update(doc(db, 'users', member.uid), {
        activationStatus: 'unpaid',
        updatedAt: serverTimestamp(),
      });

      if (teamSnap.exists()) {
        batch.update(doc(db, 'team_members', member.uid), {
          activationStatus: 'unpaid',
          updatedAt: serverTimestamp(),
        });
      }

      for (const adj of clawback.uplineAdjustments) {
        batch.update(doc(db, 'users', adj.uid), {
          commissionEarned: adj.nextCommissionEarned,
          profit: adj.nextProfit,
          balance: adj.nextBalance,
          updatedAt: serverTimestamp(),
        });
      }
      for (const ref of clawback.commRefs) {
        batch.delete(ref);
      }

      await batch.commit();
      const nowIso = new Date().toISOString();
      const adjByUid = new Map(clawback.uplineAdjustments.map((a) => [a.uid, a]));
      setMembers((prev) =>
        prev.map((item) => {
          if (item.uid === member.uid) {
            return { ...item, activationStatus: 'unpaid', updatedAt: nowIso };
          }
          const adj = adjByUid.get(item.uid);
          if (!adj) return item;
          return {
            ...item,
            commissionEarned: adj.nextCommissionEarned,
            profit: adj.nextProfit,
            balance: adj.nextBalance,
            updatedAt: nowIso,
          };
        }),
      );
      if (clawback.commIds.size > 0) {
        setCommissions((prev) => prev.filter((c) => !clawback.commIds.has(c.id)));
      }
      setServerUserCounts((prev) =>
        prev ? { ...prev, active: Math.max(0, prev.active - 1) } : prev,
      );
      patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => ({
        members: cached.members.map((item) => {
          if (item.uid === member.uid) {
            return { ...item, activationStatus: 'unpaid', updatedAt: nowIso };
          }
          const adj = adjByUid.get(item.uid);
          if (!adj) return item;
          return {
            ...item,
            commissionEarned: adj.nextCommissionEarned,
            profit: adj.nextProfit,
            balance: adj.nextBalance,
            updatedAt: nowIso,
          };
        }),
        commissions:
          clawback.commIds.size > 0
            ? cached.commissions.filter((c) => !clawback.commIds.has(c.id))
            : cached.commissions,
        serverUserCounts: cached.serverUserCounts
          ? {
              ...cached.serverUserCounts,
              active: Math.max(0, cached.serverUserCounts.active - 1),
            }
          : cached.serverUserCounts,
      }));
      pushToast(
        'ok',
        clawback.commRefs.length > 0
          ? `@${member.username} amezimwa na kamisheni ${clawback.commRefs.length} (${formatTsh(clawback.totalDeletedAmount)}) zimekatwa kwa viongozi ${clawback.uplineAdjustments.length} (L1–L3).`
          : `@${member.username} amezimwa (Deactivated).`,
      );
      return true;
    } catch (error) {
      console.error('Admin deactivation error:', error);
      handleAdminWriteError(
        error,
        'Imeshindwa kuzima akaunti. Hakikisha umeunganisha Google ya mmiliki.',
      );
      return false;
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleAdminToggleVideoAccess = async (
    member: MemberProfile,
    allow: boolean,
  ): Promise<boolean> => {
    const isCustomer = member.username.trim().toLowerCase() === 'customer';
    if (allow && !isCustomer) {
      pushToast('err', 'Ruhusa maalum ya video ni kwa akaunti ya @customer pekee.');
      return false;
    }
    const busyKey = `video-access-${member.uid}`;
    setActionBusyKey(busyKey);
    try {
      await updateDoc(doc(db, 'users', member.uid), {
        videoWithdrawAllowed: allow,
        updatedAt: serverTimestamp(),
      });
      const nowIso = new Date().toISOString();
      setMembers((prev) =>
        prev.map((item) =>
          item.uid === member.uid
            ? { ...item, videoWithdrawAllowed: allow, updatedAt: nowIso }
            : item,
        ),
      );
      patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => ({
        members: cached.members.map((item) =>
          item.uid === member.uid
            ? { ...item, videoWithdrawAllowed: allow, updatedAt: nowIso }
            : item,
        ),
      }));
      pushToast(
        'ok',
        allow
          ? `@${member.username} ameruhusiwa kutoa pesa za video (Special Access).`
          : `Ruhusa maalum ya video ya @${member.username} imezimwa.`,
      );
      return true;
    } catch (error) {
      console.error('Admin toggle video access error:', error);
      handleAdminWriteError(error, 'Imeshindwa kubadili ruhusa maalum ya video.');
      return false;
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleReassignMemberSponsor = async (member: MemberProfile, targetSponsorCode: string) => {
    const cleanTarget = targetSponsorCode.trim().toLowerCase();
    const currentSponsor = (member.invitedByCode ?? '').trim().toLowerCase();
    if (cleanTarget === currentSponsor) {
      setReassignMemberUid(null);
      return;
    }
    if (cleanTarget && cleanTarget === member.username) {
      pushToast('err', 'Mwanachama hawezi kuwekwa chini yake mwenyewe.');
      return;
    }

    const busyKey = `reassign-${member.uid}`;
    setActionBusyKey(busyKey);

    try {
      let newUpline1Uid: string | undefined;
      let newUpline2Uid: string | undefined;
      let newUpline3Uid: string | undefined;

      if (cleanTarget) {
        const ref1Snap = await getDoc(doc(db, 'referrals', cleanTarget));
        if (!ref1Snap.exists()) {
          pushToast('err', `Mwanachama @${cleanTarget} hana rekodi ya mwaliko kwenye mfumo.`);
          return;
        }

        const ref1Data = ref1Snap.data();
        const uid1 = String(ref1Data.ownerUid ?? '');
        if (!uid1 || uid1 === member.uid) {
          pushToast('err', 'Mwalikaji aliyechaguliwa si sahihi kwa mwanachama huyu.');
          return;
        }
        newUpline1Uid = uid1;

        // Prevent referral cycle: walk up target sponsor's ancestors to confirm member is not above them
        const visited = new Set<string>([member.username, cleanTarget]);
        let cursor = typeof ref1Data.parentCode === 'string' ? ref1Data.parentCode : '';
        let hops = 0;
        while (cursor && hops < 50) {
          if (cursor === member.username) {
            pushToast(
              'err',
              `Huwezi kumhamishia @${member.username} chini ya @${cleanTarget} kwa sababu @${cleanTarget} yuko chini ya timu yake.`,
            );
            return;
          }
          if (visited.has(cursor)) break;
          visited.add(cursor);

          const hopSnap = await getDoc(doc(db, 'referrals', cursor));
          if (!hopSnap.exists()) break;
          const hopData = hopSnap.data();
          const hopOwnerUid = String(hopData.ownerUid ?? '');
          if (hopOwnerUid === member.uid) {
            pushToast(
              'err',
              `Huwezi kumhamishia @${member.username} chini ya @${cleanTarget} kwa sababu @${cleanTarget} yuko chini ya timu yake.`,
            );
            return;
          }
          if (hops === 0 && hopOwnerUid && hopOwnerUid !== uid1) {
            newUpline2Uid = hopOwnerUid;
          } else if (hops === 1 && hopOwnerUid && hopOwnerUid !== uid1 && hopOwnerUid !== newUpline2Uid) {
            newUpline3Uid = hopOwnerUid;
          }
          cursor = typeof hopData.parentCode === 'string' ? hopData.parentCode : '';
          hops += 1;
        }
      }

      // Queue all structural writes so large teams never exceed Firestore's 500-op batch limit
      const batchOps: Array<(b: ReturnType<typeof writeBatch>) => void> = [];

      // 1. Update primary user document
      const memberUserRef = doc(db, 'users', member.uid);
      batchOps.push((b) =>
        b.update(memberUserRef, {
          invitedByCode: cleanTarget || deleteField(),
          updatedAt: serverTimestamp(),
        }),
      );

      // 2. Fetch referral node, team node, phone lock, and L1/L2 downlines in parallel
      const memberRefDoc = doc(db, 'referrals', member.username);
      const memberTeamDoc = doc(db, 'team_members', member.uid);
      const phoneLockIdPromise = member.phone
        ? hashPhoneForRefLock(member.phone)
        : Promise.resolve(null);

      const [memberRefSnap, memberTeamSnap, phoneLockId, directSnap, grandSnap] = await Promise.all([
        getDoc(memberRefDoc),
        getDoc(memberTeamDoc),
        phoneLockIdPromise,
        getDocs(query(collection(db, 'team_members'), where('upline1Uid', '==', member.uid))),
        getDocs(query(collection(db, 'team_members'), where('upline2Uid', '==', member.uid))),
      ]);

      // 3. Update referral tree parentCode (moves the entire unlimited-depth subtree for future commissions)
      if (memberRefSnap.exists()) {
        const existingParent =
          typeof memberRefSnap.data().parentCode === 'string'
            ? memberRefSnap.data().parentCode
            : '';
        if (cleanTarget !== existingParent) {
          batchOps.push((b) =>
            b.update(memberRefDoc, {
              parentCode: cleanTarget || deleteField(),
            }),
          );
        }
      }

      // 4. Keep cross-browser phone_ref_locks aligned with Admin's mandate
      if (phoneLockId) {
        try {
          const lockDocRef = doc(db, 'phone_ref_locks', phoneLockId);
          const lockSnap = await getDoc(lockDocRef);
          if (lockSnap.exists()) {
            batchOps.push((b) =>
              b.update(lockDocRef, {
                sponsorCode: cleanTarget || NO_REF_SENTINEL,
                updatedAt: serverTimestamp(),
              }),
            );
          }
        } catch {
          // Non-blocking if phone_ref_locks doc does not exist yet
        }
      }

      // 5. Update member's own team_members doc
      if (memberTeamSnap.exists()) {
        if (cleanTarget && newUpline1Uid) {
          batchOps.push((b) =>
            b.update(memberTeamDoc, {
              invitedByCode: cleanTarget,
              upline1Uid: newUpline1Uid,
              upline2Uid: newUpline2Uid ?? deleteField(),
              upline3Uid: newUpline3Uid ?? deleteField(),
              updatedAt: serverTimestamp(),
            }),
          );
        } else {
          batchOps.push((b) =>
            b.update(memberTeamDoc, {
              invitedByCode: deleteField(),
              upline1Uid: deleteField(),
              upline2Uid: deleteField(),
              upline3Uid: deleteField(),
              updatedAt: serverTimestamp(),
            }),
          );
        }
      }

      // 6. Cascade upline shifts to existing L1 & L2 downlines of this member (L3 keeps member as upline3)
      const touchedTeamIds = new Set<string>([member.uid]);
      let movedDownlinesCount = 0;

      for (const childDoc of directSnap.docs) {
        if (touchedTeamIds.has(childDoc.id)) continue;
        touchedTeamIds.add(childDoc.id);
        movedDownlinesCount += 1;
        const childUpdate: Record<string, FieldValue | string> = {
          upline2Uid:
            newUpline1Uid && newUpline1Uid !== childDoc.id ? newUpline1Uid : deleteField(),
          upline3Uid:
            newUpline1Uid && newUpline2Uid && newUpline2Uid !== childDoc.id
              ? newUpline2Uid
              : deleteField(),
          updatedAt: serverTimestamp(),
        };
        batchOps.push((b) => b.update(childDoc.ref, childUpdate));
      }

      for (const grandDoc of grandSnap.docs) {
        if (touchedTeamIds.has(grandDoc.id)) continue;
        touchedTeamIds.add(grandDoc.id);
        movedDownlinesCount += 1;
        batchOps.push((b) =>
          b.update(grandDoc.ref, {
            upline3Uid:
              newUpline1Uid && newUpline1Uid !== grandDoc.id ? newUpline1Uid : deleteField(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      // Commit structural transfer in safe chunks of 400 operations
      for (let i = 0; i < batchOps.length; i += 400) {
        const chunkBatch = writeBatch(db);
        for (const applyOp of batchOps.slice(i, i + 400)) {
          applyOp(chunkBatch);
        }
        await chunkBatch.commit();
      }

      // 7. Issue any missing retroactive L1–L3 commissions for this member & their active moved team immediately
      const createdCommissions: CommissionRecord[] = [];
      let totalIssuedCommissionTsh = 0;
      const nowIso = new Date().toISOString();

      if (cleanTarget && newUpline1Uid) {
        const transferOrderId = `TRANSFER_${Date.now().toString(36).toUpperCase()}`;
        interface RetroBuyerPlan {
          buyerUid: string;
          slots: Array<{ level: 1 | 2 | 3; recipientUid: string }>;
        }
        const plans = new Map<string, RetroBuyerPlan>();
        const pushPlan = (
          buyerUid: string,
          level: 1 | 2 | 3,
          recipientUid: string | undefined,
        ) => {
          if (!buyerUid || !recipientUid || recipientUid === buyerUid) return;
          const existing = plans.get(buyerUid) ?? { buyerUid, slots: [] };
          if (!existing.slots.some((s) => s.level === level)) {
            existing.slots.push({ level, recipientUid });
          }
          plans.set(buyerUid, existing);
        };

        // Member itself (L1, L2, L3 under new sponsor chain)
        if (member.activationStatus === 'active') {
          pushPlan(member.uid, 1, newUpline1Uid);
          pushPlan(member.uid, 2, newUpline2Uid);
          pushPlan(member.uid, 3, newUpline3Uid);
        }
        // Member's active L1 children (L2 -> newUpline1Uid, L3 -> newUpline2Uid)
        for (const childDoc of directSnap.docs) {
          const cd = childDoc.data();
          if (cd.activationStatus === 'active') {
            pushPlan(childDoc.id, 2, newUpline1Uid);
            pushPlan(childDoc.id, 3, newUpline2Uid);
          }
        }
        // Member's active L2 grandchildren (L3 -> newUpline1Uid)
        for (const grandDoc of grandSnap.docs) {
          const gd = grandDoc.data();
          if (gd.activationStatus === 'active') {
            pushPlan(grandDoc.id, 3, newUpline1Uid);
          }
        }

        const commBatchOps: Array<(b: ReturnType<typeof writeBatch>) => void> = [];
        const queuedCommIds = new Set<string>();

        for (const plan of plans.values()) {
          const liveUserSnap = await getDoc(doc(db, 'users', plan.buyerUid));
          if (!liveUserSnap.exists()) continue;
          const liveData = liveUserSnap.data();
          if (liveData.activationStatus !== 'active') continue;
          const rawPkg = String(liveData.packageId ?? '');
          if (rawPkg !== 'starter' && rawPkg !== 'pro' && rawPkg !== 'vip') continue;
          const livePkg: PackageId = rawPkg;
          const liveUsername = String(liveData.username ?? '').trim().toLowerCase();
          if (!liveUsername) continue;

          const schedule = PACKAGE_COMMISSIONS[livePkg];
          const amountByLevel: Record<1 | 2 | 3, number> = {
            1: schedule.level1,
            2: schedule.level2,
            3: schedule.level3,
          };

          for (const slot of plan.slots) {
            const commissionId = `${plan.buyerUid}_${livePkg}_L${slot.level}`;
            if (queuedCommIds.has(commissionId)) continue;
            const existingComm = await getDoc(doc(db, 'commissions', commissionId));
            if (existingComm.exists()) continue;

            const commAmount = amountByLevel[slot.level];
            if (commAmount <= 0) continue;

            queuedCommIds.add(commissionId);
            commBatchOps.push((b) =>
              b.set(doc(db, 'commissions', commissionId), {
                id: commissionId,
                recipientUid: slot.recipientUid,
                buyerUid: plan.buyerUid,
                buyerUsername: liveUsername,
                packageId: livePkg,
                level: slot.level,
                amount: commAmount,
                orderId: transferOrderId,
                status: 'earned',
                createdAt: serverTimestamp(),
              }),
            );
            createdCommissions.push({
              id: commissionId,
              recipientUid: slot.recipientUid,
              buyerUid: plan.buyerUid,
              buyerUsername: liveUsername,
              packageId: livePkg,
              level: slot.level,
              amount: commAmount,
              orderId: transferOrderId,
              status: 'earned',
              createdAt: nowIso,
            });
            totalIssuedCommissionTsh += commAmount;
          }
        }

        for (let i = 0; i < commBatchOps.length; i += 400) {
          const chunkBatch = writeBatch(db);
          for (const applyOp of commBatchOps.slice(i, i + 400)) {
            applyOp(chunkBatch);
          }
          await chunkBatch.commit();
        }
      }

      setMembers((prev) =>
        prev.map((item) =>
          item.uid === member.uid
            ? {
                ...item,
                invitedByCode: cleanTarget || undefined,
                updatedAt: nowIso,
              }
            : item,
        ),
      );
      if (createdCommissions.length > 0) {
        setCommissions((prev) => {
          const existingIds = new Set(prev.map((c) => c.id));
          const uniqueNew = createdCommissions.filter((c) => !existingIds.has(c.id));
          return uniqueNew.length > 0 ? [...uniqueNew, ...prev] : prev;
        });
      }
      patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => {
        const existingCommIds = new Set(cached.commissions.map((c) => c.id));
        const uniqueNewComms = createdCommissions.filter((c) => !existingCommIds.has(c.id));
        return {
          members: cached.members.map((item) =>
            item.uid === member.uid
              ? {
                  ...item,
                  invitedByCode: cleanTarget || undefined,
                  updatedAt: nowIso,
                }
              : item,
          ),
          commissions:
            uniqueNewComms.length > 0 ? [...uniqueNewComms, ...cached.commissions] : cached.commissions,
        };
      });
      setReassignMemberUid(null);
      setReassignTargetCode('');
      setReassignSponsorQuery('');

      if (cleanTarget) {
        const teamSuffix =
          movedDownlinesCount > 0 ? ` pamoja na timu yake (${movedDownlinesCount})` : '';
        const commSuffix =
          createdCommissions.length > 0
            ? ` Kamisheni ${createdCommissions.length} (${formatTsh(totalIssuedCommissionTsh)}) zimeingizwa mara moja.`
            : '';
        pushToast(
          'ok',
          `@${member.username} amehamishiwa rasmi chini ya @${cleanTarget}${teamSuffix}.${commSuffix}`,
        );
      } else {
        pushToast(
          'ok',
          movedDownlinesCount > 0
            ? `@${member.username} na timu yake (${movedDownlinesCount}) sasa hawana mwalikaji (mzizi).`
            : `@${member.username} sasa hana mwalikaji (amewekwa kama mzizi).`,
        );
      }
    } catch (error) {
      console.error('Admin reassign sponsor error:', error);
      handleAdminWriteError(
        error,
        'Imeshindwa kuhamisha mwanachama. Hakikisha Google ya mmiliki imethibitishwa na Firestore Rules ziko tayari.',
      );
    } finally {
      setActionBusyKey(null);
    }
  };

  const collectDownlineSubtree = (
    rootMember: MemberProfile,
    allMembers: MemberProfile[],
  ): MemberProfile[] => {
    const childrenByCode = new Map<string, MemberProfile[]>();
    for (const m of allMembers) {
      const code = (m.invitedByCode ?? '').trim().toLowerCase();
      if (!code) continue;
      const list = childrenByCode.get(code) ?? [];
      list.push(m);
      childrenByCode.set(code, list);
    }

    const result: MemberProfile[] = [];
    const visitedUids = new Set<string>([rootMember.uid]);
    const visitedCodes = new Set<string>();
    const queue: string[] = [];

    const rootCode = rootMember.username.trim().toLowerCase();
    if (rootCode) {
      visitedCodes.add(rootCode);
      queue.push(rootCode);
    }

    while (queue.length > 0) {
      const code = queue.shift()!;
      const children = childrenByCode.get(code) ?? [];
      for (const child of children) {
        if (visitedUids.has(child.uid)) continue;
        visitedUids.add(child.uid);
        result.push(child);
        const childCode = child.username.trim().toLowerCase();
        if (childCode && !visitedCodes.has(childCode)) {
          visitedCodes.add(childCode);
          queue.push(childCode);
        }
      }
    }

    return result;
  };

  const handleRepairMemberBalance = async (member: MemberProfile) => {
    const safeProfit = Math.max(0, Math.round(member.profit));
    const safeBalance = Math.min(Math.max(0, Math.round(member.balance)), safeProfit);
    if (safeBalance === member.balance) return;

    const busyKey = `repair-${member.uid}`;
    setActionBusyKey(busyKey);
    try {
      await updateDoc(doc(db, 'users', member.uid), {
        balance: safeBalance,
        updatedAt: serverTimestamp(),
      });
      const nowIso = new Date().toISOString();
      setMembers((prev) =>
        prev.map((item) =>
          item.uid === member.uid ? { ...item, balance: safeBalance, updatedAt: nowIso } : item,
        ),
      );
      patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => ({
        members: cached.members.map((item) =>
          item.uid === member.uid ? { ...item, balance: safeBalance, updatedAt: nowIso } : item,
        ),
      }));
      pushToast(
        'ok',
        `Salio la @${member.username} limesawazishwa hadi ${formatTsh(safeBalance)} (kulingana na Net Profit ya ${formatTsh(safeProfit)}).`,
      );
    } catch (error) {
      console.error('Admin balance repair error:', error);
      handleAdminWriteError(
        error,
        'Imeshindwa kusawazisha salio. Hakikisha Google ya mmiliki imethibitishwa.',
      );
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleReconcileMemberCommission = async (
    member: MemberProfile,
    source: 'team' | 'ledger' = 'team',
  ) => {
    const busyKey = `reconcile-${member.uid}`;
    setActionBusyKey(busyKey);
    try {
      const mode = await fetchDbBackendMode();
      if (mode !== 'neon') {
        pushToast(
          'err',
          'Sawazisho la salama linahitaji Neon Live (ON). Washa Neon Live kwanza kwenye jopo la Neon.',
        );
        return;
      }
      if (!adminToken) {
        pushToast('err', 'Session ya Admin imeisha. Tafadhali ingia tena.');
        return;
      }
      const res = await neonAdminReconcileCommission(adminToken, member.uid, source);
      if (!res.ok || !res.member || !res.reconciliation) {
        pushToast('err', res.error || 'Imeshindwa kusawazisha kamisheni kwenye Neon.');
        return;
      }
      const updatedMember = res.member;
      const rec = res.reconciliation;
      setMembers((prev) =>
        prev.map((item) => (item.uid === updatedMember.uid ? updatedMember : item)),
      );
      patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => ({
        members: cached.members.map((item) =>
          item.uid === updatedMember.uid ? updatedMember : item,
        ),
      }));
      pushToast(
        'ok',
        `Kamisheni ya @${member.username} imesawazishwa: ${formatTsh(rec.beforeCommission)} → ${formatTsh(rec.afterCommission)} (Tofauti: ${rec.delta >= 0 ? '+' : ''}${formatTsh(rec.delta)}).`,
      );
    } catch (error) {
      console.error('Admin commission reconcile error:', error);
      pushToast('err', 'Imeshindwa kusawazisha kamisheni. Tafadhali jaribu tena.');
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleDeleteMember = async (member: MemberProfile, includeSubtree = false) => {
    const busyKey = includeSubtree ? `delete-tree-${member.uid}` : `delete-${member.uid}`;
    setActionBusyKey(busyKey);
    try {
      const descendants = includeSubtree ? collectDownlineSubtree(member, members) : [];
      const groupMembers = [member, ...descendants];
      const deletedUidSet = new Set(groupMembers.map((m) => m.uid));
      const groupPhones = new Set(
        groupMembers.map((m) => m.phone).filter((p): p is string => Boolean(p)),
      );

      const refsToDelete: DocumentReference[] = [];
      const seenPaths = new Set<string>();
      const pushUniqueRef = (ref: DocumentReference) => {
        if (!seenPaths.has(ref.path)) {
          seenPaths.add(ref.path);
          refsToDelete.push(ref);
        }
      };

      const deletedCommIds = new Set<string>();
      const claimedBySurvivingUpline = new Map<string, number>();
      let totalDeletedCommCount = 0;
      let totalDeletedCommAmount = 0;

      // Process group members in chunks of 10 to stay fast and gentle on Firestore connections
      for (let i = 0; i < groupMembers.length; i += 10) {
        const chunk = groupMembers.slice(i, i + 10);
        const chunkResults = await Promise.all(
          chunk.map(async (target) => {
            const [wdSnap, commBuyerSnap, commRecipSnap, teamSnap, refSnap] = await Promise.all([
              getDocs(collection(db, 'users', target.uid, 'withdrawals')),
              getDocs(query(collection(db, 'commissions'), where('buyerUid', '==', target.uid))),
              getDocs(
                query(collection(db, 'commissions'), where('recipientUid', '==', target.uid)),
              ),
              getDoc(doc(db, 'team_members', target.uid)),
              target.username
                ? getDoc(doc(db, 'referrals', target.username))
                : Promise.resolve(null),
            ]);
            return { target, wdSnap, commBuyerSnap, commRecipSnap, teamSnap, refSnap };
          }),
        );

        for (const { target, wdSnap, commBuyerSnap, commRecipSnap, teamSnap, refSnap } of chunkResults) {
          for (const dSnap of wdSnap.docs) pushUniqueRef(dSnap.ref);
          for (const dSnap of commBuyerSnap.docs) {
            if (!deletedCommIds.has(dSnap.id)) {
              deletedCommIds.add(dSnap.id);
              const data = dSnap.data();
              const amount = Math.max(0, Math.round(Number(data.amount ?? 0)));
              const recipientUid = typeof data.recipientUid === 'string' ? data.recipientUid : '';
              const status = typeof data.status === 'string' ? data.status : 'earned';
              totalDeletedCommCount += 1;
              totalDeletedCommAmount += amount;

              if (
                status === 'claimed' &&
                amount > 0 &&
                recipientUid &&
                !deletedUidSet.has(recipientUid)
              ) {
                claimedBySurvivingUpline.set(
                  recipientUid,
                  (claimedBySurvivingUpline.get(recipientUid) ?? 0) + amount,
                );
              }
            }
            pushUniqueRef(dSnap.ref);
          }
          for (const dSnap of commRecipSnap.docs) {
            if (!deletedCommIds.has(dSnap.id)) {
              deletedCommIds.add(dSnap.id);
            }
            pushUniqueRef(dSnap.ref);
          }
          if (teamSnap.exists()) pushUniqueRef(teamSnap.ref);
          if (refSnap && refSnap.exists() && refSnap.data()?.ownerUid === target.uid) {
            pushUniqueRef(refSnap.ref);
          }
          pushUniqueRef(doc(db, 'users', target.uid));
        }
      }

      // Remove phone_ref_locks for deleted phones that are NOT shared by any surviving member
      const survivingPhones = new Set(
        members.filter((m) => !deletedUidSet.has(m.uid) && m.phone).map((m) => m.phone),
      );
      for (const phone of groupPhones) {
        if (survivingPhones.has(phone)) continue;
        const phoneLockId = await hashPhoneForRefLock(phone);
        if (phoneLockId) {
          try {
            const lockSnap = await getDoc(doc(db, 'phone_ref_locks', phoneLockId));
            if (lockSnap.exists()) pushUniqueRef(lockSnap.ref);
          } catch {
            // Non-blocking lock cleanup
          }
        }
      }

      // Compute exact L1-L3 deductions for every surviving upline outside the deleted group
      const uplineEntries = Array.from(claimedBySurvivingUpline.entries());
      const uplineSnaps = await Promise.all(
        uplineEntries.map(([uid]) => getDoc(doc(db, 'users', uid))),
      );
      const uplineAdjustments: Array<{
        uid: string;
        nextCommissionEarned: number;
        nextProfit: number;
        nextBalance: number;
      }> = [];
      uplineEntries.forEach(([uid, claimedAmount], idx) => {
        const uSnap = uplineSnaps[idx];
        if (!uSnap.exists()) return;
        const uData = uSnap.data();
        const currComm = Math.max(0, Math.round(Number(uData.commissionEarned ?? 0)));
        const currProfit = Math.max(0, Math.round(Number(uData.profit ?? 0)));
        const currBalance = Math.max(0, Math.round(Number(uData.balance ?? 0)));
        const nextCommissionEarned = Math.max(0, currComm - claimedAmount);
        const nextProfit = Math.max(0, currProfit - claimedAmount);
        const nextBalance = Math.min(Math.max(0, currBalance - claimedAmount), nextProfit);
        if (
          nextCommissionEarned !== currComm ||
          nextProfit !== currProfit ||
          nextBalance !== currBalance
        ) {
          uplineAdjustments.push({
            uid,
            nextCommissionEarned,
            nextProfit,
            nextBalance,
          });
        }
      });

      // Apply surviving upline L1-L3 commission deductions alongside deletions under Firestore's 500-write batch limit
      const maxFirstOps = 400;
      let firstBatch = writeBatch(db);
      let opsInBatch = 0;

      for (const adj of uplineAdjustments) {
        if (opsInBatch >= maxFirstOps) {
          await firstBatch.commit();
          firstBatch = writeBatch(db);
          opsInBatch = 0;
        }
        firstBatch.update(doc(db, 'users', adj.uid), {
          commissionEarned: adj.nextCommissionEarned,
          profit: adj.nextProfit,
          balance: adj.nextBalance,
          updatedAt: serverTimestamp(),
        });
        opsInBatch += 1;
      }

      for (const ref of refsToDelete) {
        if (opsInBatch >= maxFirstOps) {
          await firstBatch.commit();
          firstBatch = writeBatch(db);
          opsInBatch = 0;
        }
        firstBatch.delete(ref);
        opsInBatch += 1;
      }

      if (opsInBatch > 0) {
        await firstBatch.commit();
      }

      if (reassignMemberUid && deletedUidSet.has(reassignMemberUid)) {
        setReassignMemberUid(null);
        setReassignSponsorQuery('');
      }
      setConfirmDeleteUid(null);

      const nowIso = new Date().toISOString();
      const adjByUid = new Map(uplineAdjustments.map((a) => [a.uid, a]));
      const removedActiveCount = groupMembers.filter((m) => m.activationStatus === 'active').length;
      const removedTotalCount = groupMembers.length;

      setMembers((prev) =>
        prev
          .filter((item) => !deletedUidSet.has(item.uid))
          .map((item) => {
            const adj = adjByUid.get(item.uid);
            if (!adj) return item;
            return {
              ...item,
              commissionEarned: adj.nextCommissionEarned,
              profit: adj.nextProfit,
              balance: adj.nextBalance,
              updatedAt: nowIso,
            };
          }),
      );
      setWithdrawals((prev) => prev.filter((w) => !deletedUidSet.has(w.userId)));
      setCommissions((prev) =>
        prev.filter(
          (c) =>
            !deletedCommIds.has(c.id) &&
            !deletedUidSet.has(c.buyerUid) &&
            !deletedUidSet.has(c.recipientUid),
        ),
      );
      setServerUserCounts((prev) =>
        prev
          ? {
              total: Math.max(0, prev.total - removedTotalCount),
              active: Math.max(0, prev.active - removedActiveCount),
            }
          : prev,
      );
      patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => ({
        members: cached.members
          .filter((item) => !deletedUidSet.has(item.uid))
          .map((item) => {
            const adj = adjByUid.get(item.uid);
            if (!adj) return item;
            return {
              ...item,
              commissionEarned: adj.nextCommissionEarned,
              profit: adj.nextProfit,
              balance: adj.nextBalance,
              updatedAt: nowIso,
            };
          }),
        serverUserCounts: cached.serverUserCounts
          ? {
              total: Math.max(0, cached.serverUserCounts.total - removedTotalCount),
              active: Math.max(0, cached.serverUserCounts.active - removedActiveCount),
            }
          : cached.serverUserCounts,
        withdrawals: cached.withdrawals.filter((w) => !deletedUidSet.has(w.userId)),
        commissions: cached.commissions.filter(
          (c) =>
            !deletedCommIds.has(c.id) &&
            !deletedUidSet.has(c.buyerUid) &&
            !deletedUidSet.has(c.recipientUid),
        ),
      }));

      if (includeSubtree && descendants.length > 0) {
        pushToast(
          'ok',
          `@${member.username} pamoja na timu yake (${descendants.length} akaunti, jumla ${removedTotalCount}) wamefutwa! Kamisheni ${totalDeletedCommCount} (${formatTsh(totalDeletedCommAmount)}) zimefutwa na kukatwa kwa viongozi ${uplineAdjustments.length} (L1–L3).`,
        );
      } else {
        pushToast(
          'ok',
          totalDeletedCommCount > 0
            ? `@${member.username} amefutwa na kamisheni ${totalDeletedCommCount} (${formatTsh(totalDeletedCommAmount)}) zimekatwa kwa viongozi ${uplineAdjustments.length} (L1–L3)!`
            : `Mtumiaji @${member.username} amefutwa! Sasa unaweza kusajili tena kwa namba hiyohiyo (tumia username mpya kama @${member.username}2).`,
        );
      }
    } catch (error) {
      console.error('Admin delete member error:', error);
      handleAdminWriteError(
        error,
        'Imeshindwa kufuta mtumiaji. Hakikisha Google ya mmiliki imethibitishwa na jaribu tena.',
      );
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleCheckMemberSelcomOrder = async (member: MemberProfile) => {
    if (!member.lastOrderId) return;
    const busyKey = `order-${member.uid}`;
    setActionBusyKey(busyKey);
    try {
      const res = await fetch(
        `/api/selcom/order-status?orderId=${encodeURIComponent(member.lastOrderId)}`,
      );
      const data = (await res.json().catch(() => ({}))) as {
        status?: string;
        amount?: number | null;
        error?: string;
      };
      if (!res.ok) {
        pushToast('err', data.error || 'Imeshindwa kukagua hali ya oda.');
        return;
      }
      if (data.status === 'COMPLETED' && member.activationStatus !== 'active') {
        const expectedPkg = getPackageById(member.packageId);
        if (typeof data.amount === 'number' && data.amount < expectedPkg.priceTsh) {
          pushToast(
            'err',
            `Oda ${member.lastOrderId} ililipwa TSh ${data.amount.toLocaleString('en-US')}/= tu, chini ya bei ya ${expectedPkg.name} (TSh ${expectedPkg.priceTsh.toLocaleString('en-US')}/=).`,
          );
          return;
        }
        await handleAdminActivateOrUpgrade(member, member.packageId);
      } else {
        pushToast('ok', `Oda ${member.lastOrderId}: ${data.status || 'PENDING'}`);
      }
    } catch {
      pushToast('err', 'Hitilafu ya mtandao wakati wa kukagua oda.');
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleApproveWithdrawal = async (row: AdminWithdrawalRow) => {
    const isSpecialVideo = row.payoutSource === 'video_special';
    const member = membersByUid.get(row.userId);
    const payableRemaining = payableCommissionByUid.get(row.userId) ?? 0;

    if (!isWithdrawalApprovable(row)) {
      const reason = withdrawalReservationState.blockedReasonByKey.get(`${row.userId}::${row.id}`);
      if (isSpecialVideo) {
        pushToast(
          'err',
          'Akaunti hii haina ruhusa maalum ya kutoa salio la video (Special Video Access).',
        );
      } else if (reason === 'exceeds_reserved') {
        pushToast(
          'err',
          `Ombi hili limezuiwa: kamisheni ya ${formatTsh(payableRemaining)} tayari imehifadhiwa na maombi ya awali (pending). Usilipe ombi hili.`,
        );
      } else {
        pushToast(
          'err',
          `Ombi hili haliwezi kulipwa: kamisheni halali inayoweza kutoka ni ${formatTsh(payableRemaining)} pekee (fedha za video hazitoki).`,
        );
      }
      return;
    }

    const busyKey = `wd-${row.id}`;
    setActionBusyKey(busyKey);
    try {
      if ((await fetchDbBackendMode()) === 'neon') {
        if (!adminToken) {
          pushToast('err', 'Session ya Admin imeisha. Tafadhali ingia tena.');
          return;
        }
        const res = await neonAdminWithdrawalDecision(adminToken, row.id, 'approved');
        if (!res.ok || !res.withdrawal) {
          pushToast(
            'err',
            res.error || 'Imeshindwa kuthibitisha ombi hili kwenye Neon.',
          );
          if (res.status === 409) {
            void loadAdminFirestoreData(true, true);
          }
          return;
        }
        setWithdrawals((prev) =>
          prev.map((item) => (item.id === row.id ? { ...item, status: 'approved' } : item)),
        );
        pushToast(
          'ok',
          `Ombi #${row.id} limethibitishwa (Approved) kwenye Neon PostgreSQL!`,
        );
        return;
      }
      // Re-verify fresh Firestore state right before approving to prevent multi-tab or stale-cache double payouts
      const [freshWdSnap, freshUserSnap, freshUserWdsSnap] = await Promise.all([
        getDoc(doc(db, 'users', row.userId, 'withdrawals', row.id)),
        getDoc(doc(db, 'users', row.userId)),
        isSpecialVideo
          ? Promise.resolve(null)
          : getDocs(
              query(
                collection(db, 'users', row.userId, 'withdrawals'),
                where('userId', '==', row.userId),
                limit(500),
              ),
            ),
      ]);

      if (!freshWdSnap.exists()) {
        pushToast('err', 'Ombi hili halipatikani tena kwenye database.');
        return;
      }
      const freshWdData = freshWdSnap.data() as Record<string, unknown>;
      if (freshWdData.status === 'approved' || freshWdData.status === 'cancelled') {
        const nextStatus: AdminWithdrawalRow['status'] =
          freshWdData.status === 'approved' ? 'approved' : 'cancelled';
        setWithdrawals((prev) =>
          prev.map((item) => (item.id === row.id ? { ...item, status: nextStatus } : item)),
        );
        patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => ({
          withdrawals: cached.withdrawals.map((item) =>
            item.id === row.id ? { ...item, status: nextStatus } : item,
          ),
        }));
        pushToast(
          'err',
          nextStatus === 'approved'
            ? `Ombi #${row.id} tayari lilishathibitishwa (Approved).`
            : `Ombi #${row.id} tayari lilishaghairiwa (Cancelled).`,
        );
        return;
      }

      if (!freshUserSnap.exists()) {
        pushToast('err', 'Akaunti ya mteja haijapatikana kwenye database.');
        return;
      }
      const freshUserData = freshUserSnap.data() as Record<string, unknown>;
      const freshCommissionEarned =
        typeof freshUserData.commissionEarned === 'number' &&
        Number.isFinite(freshUserData.commissionEarned)
          ? Math.max(0, freshUserData.commissionEarned)
          : 0;
      const freshVideoAllowed = freshUserData.videoWithdrawAllowed === true;

      if (isSpecialVideo) {
        if (!freshVideoAllowed) {
          pushToast(
            'err',
            'Akaunti hii haina ruhusa maalum ya kutoa salio la video (Special Video Access).',
          );
          return;
        }
      } else {
        const freshApprovedSum = (freshUserWdsSnap?.docs ?? []).reduce((sum, docSnap) => {
          const d = docSnap.data();
          if (d.status === 'approved' && d.payoutSource !== 'video_special') {
            return sum + (typeof d.amount === 'number' && Number.isFinite(d.amount) ? d.amount : 0);
          }
          return sum;
        }, 0);
        const freshRemaining = Math.max(0, freshCommissionEarned - freshApprovedSum);
        if (row.amount > freshRemaining) {
          pushToast(
            'err',
            `IMEZUIWA (Database): Kamisheni iliyobaki kwa @${member?.username ?? row.userId} ni ${formatTsh(freshRemaining)} pekee (tayari ilishalipwa ${formatTsh(freshApprovedSum)} kati ya ${formatTsh(freshCommissionEarned)}). Ombi hili la ${formatTsh(row.amount)} haliruhusiwi kulipwa!`,
          );
          return;
        }
      }

      const wdRef = doc(db, 'users', row.userId, 'withdrawals', row.id);
      const userRef = doc(db, 'users', row.userId);
      const pubRef = doc(db, 'public_payouts', row.id);
      const existingPub = !isSpecialVideo ? await getDoc(pubRef).catch(() => null) : null;
      const alreadyFinalStatus = await runTransaction(db, async (tx) => {
        const txWdSnap = await tx.get(wdRef);
        const txUserSnap = await tx.get(userRef);
        if (!txWdSnap.exists() || !txUserSnap.exists()) {
          throw new Error('Ombi au akaunti haipatikani tena.');
        }
        const txWdData = txWdSnap.data() as Record<string, unknown>;
        if (txWdData.status === 'approved' || txWdData.status === 'cancelled') {
          return txWdData.status === 'approved' ? 'approved' : 'cancelled';
        }
        tx.update(wdRef, { status: 'approved' });
        if (!isSpecialVideo && !existingPub?.exists()) {
          tx.set(pubRef, {
            id: row.id,
            memberName: (
              (typeof freshUserData.fullName === 'string' && freshUserData.fullName) ||
              member?.fullName ||
              'Mwanachama AdsCenter'
            )
              .trim()
              .slice(0, 80),
            maskedPhone: maskPublicPhone(row.phone),
            amount: row.netAmount,
            createdAt: serverTimestamp(),
          });
        }
        return null;
      });
      if (alreadyFinalStatus) {
        setWithdrawals((prev) =>
          prev.map((item) => (item.id === row.id ? { ...item, status: alreadyFinalStatus } : item)),
        );
        pushToast(
          'err',
          alreadyFinalStatus === 'approved'
            ? `Ombi #${row.id} tayari lilishathibitishwa (Approved).`
            : `Ombi #${row.id} tayari lilishaghairiwa (Cancelled).`,
        );
        return;
      }
      syncedPublicPayoutIdsRef.current.add(row.id);
      setWithdrawals((prev) =>
        prev.map((item) => (item.id === row.id ? { ...item, status: 'approved' } : item)),
      );
      patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => ({
        withdrawals: cached.withdrawals.map((item) =>
          item.id === row.id ? { ...item, status: 'approved' } : item,
        ),
      }));
      pushToast(
        'ok',
        isSpecialVideo
          ? `Ombi maalum la video ${row.id} (Lipa Mteja: ${formatTsh(row.netAmount)} · Fee kutoka salio: ${formatTsh(row.fee)} · Salio lililokatwa: ${formatTsh(row.amount)}) limethibitishwa (Approved). Haijachanganywa kwenye Total Paid za Referral.`
          : `Ombi ${row.id} (Lipa Mteja: ${formatTsh(row.netAmount)} · Fee kutoka salio: ${formatTsh(row.fee)} · Salio lililokatwa: ${formatTsh(row.amount)}) limethibitishwa (Approved).`,
      );
    } catch (error) {
      console.error('Admin approve withdrawal error:', error);
      handleAdminWriteError(error, 'Imeshindwa kuthibitisha ombi la kutoa pesa.');
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleCancelWithdrawal = async (row: AdminWithdrawalRow) => {
    const busyKey = `wd-cancel-${row.id}`;
    setActionBusyKey(busyKey);
    try {
      if ((await fetchDbBackendMode()) === 'neon') {
        if (!adminToken) {
          pushToast('err', 'Session ya Admin imeisha. Tafadhali ingia tena.');
          return;
        }
        const res = await neonAdminWithdrawalDecision(adminToken, row.id, 'cancelled');
        if (!res.ok || !res.withdrawal) {
          pushToast(
            'err',
            res.error || 'Imeshindwa kughairi ombi hili kwenye Neon.',
          );
          if (res.status === 409) {
            void loadAdminFirestoreData(true, true);
          }
          return;
        }
        setWithdrawals((prev) =>
          prev.map((item) => (item.id === row.id ? { ...item, status: 'cancelled' } : item)),
        );
        void loadAdminFirestoreData(true, true);
        pushToast(
          'ok',
          `Ombi #${row.id} limeghairiwa (Cancelled) na salio limerudishwa salama kwenye Neon.`,
        );
        return;
      }
      const [freshWdSnap, freshUserSnap] = await Promise.all([
        getDoc(doc(db, 'users', row.userId, 'withdrawals', row.id)),
        getDoc(doc(db, 'users', row.userId)),
      ]);
      if (!freshWdSnap.exists()) {
        pushToast('err', 'Ombi hili halipatikani tena kwenye database.');
        return;
      }
      const freshWdData = freshWdSnap.data() as Record<string, unknown>;
      if (freshWdData.status !== 'pending') {
        const nextStatus: AdminWithdrawalRow['status'] =
          freshWdData.status === 'approved' ? 'approved' : 'cancelled';
        setWithdrawals((prev) =>
          prev.map((item) => (item.id === row.id ? { ...item, status: nextStatus } : item)),
        );
        patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => ({
          withdrawals: cached.withdrawals.map((item) =>
            item.id === row.id ? { ...item, status: nextStatus } : item,
          ),
        }));
        pushToast(
          'err',
          nextStatus === 'approved'
            ? `Ombi #${row.id} tayari limeshalipwa (Approved) — haliwezi kughairiwa.`
            : `Ombi #${row.id} tayari limeshaghairiwa (Cancelled).`,
        );
        return;
      }
      if (!freshUserSnap.exists()) {
        pushToast('err', 'Akaunti ya mteja haijapatikana kwenye database.');
        return;
      }
      const freshUserData = freshUserSnap.data() as Record<string, unknown>;
      const freshBalance =
        typeof freshUserData.balance === 'number' && Number.isFinite(freshUserData.balance)
          ? Math.max(0, freshUserData.balance)
          : 0;
      const wdRef = doc(db, 'users', row.userId, 'withdrawals', row.id);
      const userRef = doc(db, 'users', row.userId);
      const nowIso = new Date().toISOString();
      const txResult = await runTransaction(db, async (tx) => {
        const [txWdSnap, txUserSnap] = await Promise.all([tx.get(wdRef), tx.get(userRef)]);
        if (!txWdSnap.exists() || !txUserSnap.exists()) {
          throw new Error('Ombi au akaunti haipatikani tena.');
        }
        const txWdData = txWdSnap.data() as Record<string, unknown>;
        if (txWdData.status !== 'pending') {
          return {
            alreadyStatus: (txWdData.status === 'approved' ? 'approved' : 'cancelled') as
              | 'approved'
              | 'cancelled',
            nextBalance: freshBalance,
            refundAmount: 0,
          };
        }
        const txUserData = txUserSnap.data() as Record<string, unknown>;
        const txProfit =
          typeof txUserData.profit === 'number' && Number.isFinite(txUserData.profit)
            ? Math.max(0, txUserData.profit)
            : 0;
        const txBalance =
          typeof txUserData.balance === 'number' && Number.isFinite(txUserData.balance)
            ? Math.max(0, txUserData.balance)
            : 0;
        const txRefund =
          typeof txWdData.amount === 'number' && Number.isFinite(txWdData.amount)
            ? Math.max(0, txWdData.amount)
            : row.amount;
        const clampedBalance = Math.min(txBalance + txRefund, txProfit);
        tx.update(wdRef, { status: 'cancelled' });
        tx.update(userRef, {
          balance: clampedBalance,
          updatedAt: serverTimestamp(),
        });
        return {
          alreadyStatus: null as 'approved' | 'cancelled' | null,
          nextBalance: clampedBalance,
          refundAmount: txRefund,
        };
      });
      if (txResult.alreadyStatus) {
        setWithdrawals((prev) =>
          prev.map((item) =>
            item.id === row.id ? { ...item, status: txResult.alreadyStatus! } : item,
          ),
        );
        pushToast(
          'err',
          txResult.alreadyStatus === 'approved'
            ? `Ombi #${row.id} tayari limeshalipwa (Approved) — haliwezi kughairiwa.`
            : `Ombi #${row.id} tayari limeshaghairiwa (Cancelled).`,
        );
        return;
      }
      const { nextBalance, refundAmount } = txResult;

      setWithdrawals((prev) =>
        prev.map((item) => (item.id === row.id ? { ...item, status: 'cancelled' } : item)),
      );
      setMembers((prev) =>
        prev.map((item) =>
          item.uid === row.userId ? { ...item, balance: nextBalance, updatedAt: nowIso } : item,
        ),
      );
      patchAdminSnapshotCache(firebaseUser?.uid ?? 'owner', (cached) => ({
        withdrawals: cached.withdrawals.map((item) =>
          item.id === row.id ? { ...item, status: 'cancelled' } : item,
        ),
        members: cached.members.map((item) =>
          item.uid === row.userId ? { ...item, balance: nextBalance, updatedAt: nowIso } : item,
        ),
      }));
      pushToast(
        'ok',
        `Ombi #${row.id} limeghairiwa. Salio la ${formatTsh(refundAmount)} limerudishwa kwenye akaunti ya mteja.`,
      );
    } catch (error) {
      console.error('Admin cancel withdrawal error:', error);
      handleAdminWriteError(error, 'Imeshindwa kughairi ombi na kurudisha salio.');
    } finally {
      setActionBusyKey(null);
    }
  };

  // --- Render Unauthenticated Admin350 Login / 1-Time Setup Gate ---
  if (!adminToken) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={OS_SPRING_PAGE}
        className="relative flex min-h-screen flex-col justify-between overflow-hidden bg-[#050E1F] px-4 py-8 text-white sm:px-6"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 75% 50% at 50% -10%, rgba(21, 94, 239, 0.35), transparent 70%), radial-gradient(circle at 85% 85%, rgba(56, 189, 248, 0.14), transparent 45%)',
          }}
        />

        <div className="relative z-10 mx-auto flex w-full max-w-[440px] items-center justify-between">
          <OneUITabButton
            pressScale={0.93}
            swellScale={1.048}
            type="button"
            onClick={onExit}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-white/[0.12]"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Rudi AdsCenter</span>
          </OneUITabButton>

          <span className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/25 bg-[#0C2147] px-3 py-1.5 text-[11px] font-bold text-sky-300">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            <span>Admin Portal</span>
          </span>
        </div>

        <div className="relative z-10 mx-auto my-auto w-full max-w-[440px] py-8">
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={OS_SPRING_SOFT}
            className="rounded-[28px] border border-white/15 bg-[#0A1931]/90 p-6 shadow-2xl shadow-blue-950/60 backdrop-blur-2xl sm:p-8"
          >
            <div className="flex items-center gap-3">
              <span className="grid size-11 place-items-center rounded-2xl bg-[#155EEF]/25 text-sky-300 ring-1 ring-sky-400/30">
                <Lock className="size-5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-xs font-bold tracking-wider text-sky-300 uppercase">
                  AdsCenter Control
                </p>
                <h1 className="font-display text-xl font-extrabold text-white">
                  {statusLoading
                    ? 'Inakagua Seva...'
                    : needsSetup
                      ? 'Sajili Neno la Siri la Admin'
                      : 'Ingia Admin Portal'}
                </h1>
              </div>
            </div>

            {statusLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-blue-200">
                <Loader2 className="size-4 animate-spin text-sky-300" aria-hidden="true" />
                <span>Inaandaa mfumo wa ulinzi...</span>
              </div>
            ) : (
              <form onSubmit={(e) => void handleAdminAuthSubmit(e)} className="mt-6 space-y-4">
                {needsSetup && (
                  <div className="space-y-2.5">
                    <div className="rounded-2xl border border-sky-400/25 bg-sky-400/10 p-3.5 text-xs leading-relaxed text-sky-100">
                      Hatua ya mara ya kwanza: weka neno la siri la akaunti yako ya{' '}
                      <strong className="font-mono text-white">Admin350</strong> ili uanze kutumia
                      dashibodi ya usimamizi.
                    </div>
                    {serverlessEphemeral && (
                      <div className="rounded-2xl border border-amber-400/35 bg-amber-500/15 p-3.5 text-xs leading-relaxed text-amber-100">
                        Kwenye Vercel, ongeza{' '}
                        <strong className="font-mono text-white">ADMIN_USERNAME</strong>,{' '}
                        <strong className="font-mono text-white">ADMIN_PASSWORD</strong>, na{' '}
                        <strong className="font-mono text-white">ADMIN_SESSION_SECRET</strong> kwenye
                        Vercel Environment Variables kisha u-Redeploy ili kuingia kudumu muda wote.
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="admin-username"
                    className="mb-1.5 block text-xs font-semibold text-blue-100/85"
                  >
                    Username ya Admin
                  </label>
                  <input
                    id="admin-username"
                    type="text"
                    autoComplete="username"
                    required
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    placeholder="Admin350"
                    className="min-h-12 w-full rounded-2xl border border-white/15 bg-[#050E1F]/80 px-4 font-mono text-sm font-semibold text-white outline-none transition focus:border-sky-400 focus:ring-4 focus:ring-sky-400/15"
                  />
                </div>

                <div>
                  <label
                    htmlFor="admin-password"
                    className="mb-1.5 block text-xs font-semibold text-blue-100/85"
                  >
                    {needsSetup ? 'Weka Neno la Siri Jipya' : 'Neno la Siri'}
                  </label>
                  <div className="relative">
                    <input
                      id="admin-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={needsSetup ? 'new-password' : 'current-password'}
                      required
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="••••••••••••"
                      className="min-h-12 w-full rounded-2xl border border-white/15 bg-[#050E1F]/80 pl-4 pr-12 text-sm text-white outline-none transition focus:border-sky-400 focus:ring-4 focus:ring-sky-400/15"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? 'Ficha neno la siri' : 'Onyesha neno la siri'}
                      className="absolute right-2 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-xl text-blue-200/75 hover:bg-white/10 hover:text-white"
                    >
                      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </div>

                {needsSetup && (
                  <div>
                    <label
                      htmlFor="admin-password-confirm"
                      className="mb-1.5 block text-xs font-semibold text-blue-100/85"
                    >
                      Thibitisha Neno la Siri
                    </label>
                    <input
                      id="admin-password-confirm"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={confirmPasswordInput}
                      onChange={(e) => setConfirmPasswordInput(e.target.value)}
                      placeholder="Andika tena neno la siri"
                      className="min-h-12 w-full rounded-2xl border border-white/15 bg-[#050E1F]/80 px-4 text-sm text-white outline-none transition focus:border-sky-400 focus:ring-4 focus:ring-sky-400/15"
                    />
                  </div>
                )}

                {authError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-2xl border border-rose-400/30 bg-rose-500/15 px-3.5 py-3 text-xs text-rose-100"
                  >
                    <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-300" aria-hidden="true" />
                    <span>{authError}</span>
                  </div>
                )}

                <OneUITabButton
                  pressScale={0.942}
                  swellScale={1.036}
                  type="submit"
                  disabled={authSubmitting}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#155EEF] px-5 py-3 font-display text-sm font-extrabold text-white shadow-lg shadow-blue-600/30 transition-colors hover:bg-[#1D6BFF] disabled:opacity-60"
                >
                  {authSubmitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      <span>Inathibitisha...</span>
                    </>
                  ) : (
                    <span>{needsSetup ? 'Hifadhi & Fungua Admin Portal' : 'Ingia Admin Portal'}</span>
                  )}
                </OneUITabButton>
              </form>
            )}
          </motion.div>
        </div>

        <footer className="relative z-10 text-center text-xs text-blue-200/50">
          AdsCenter Admin Security Gate
        </footer>
      </motion.div>
    );
  }

  // --- Render Authenticated Admin Management Console ---
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={OS_SPRING_PAGE}
      className="min-h-screen overflow-x-clip bg-[#F2F5FA] pb-16 text-[#0A192F]"
    >
      {/* Top Sticky Admin Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#050E1F]/95 text-white backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <OneUITabButton
              pressScale={0.93}
              swellScale={1.048}
              type="button"
              onClick={onExit}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-white/[0.12]"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Tovuti</span>
            </OneUITabButton>

            <div>
              <p className="font-display text-base font-extrabold tracking-tight text-white">
                AdsCenter Admin
              </p>
              <p className="font-mono text-[11px] font-semibold text-sky-300">
                @{adminUsername || 'Admin350'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isOwnerGoogleVerified && (
              <OneUITabButton
                pressScale={0.93}
                swellScale={1.048}
                type="button"
                disabled={adminDataLoading}
                onClick={() => void handleRefreshAll(true)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.1] px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-white/[0.18] disabled:opacity-60"
              >
                <RefreshCw
                  className={`size-3.5 text-sky-300 ${adminDataLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{adminDataLoading ? 'Inapakia...' : 'Refresh'}</span>
              </OneUITabButton>
            )}

            {!envLocked && (
              <OneUITabButton
                pressScale={0.93}
                swellScale={1.048}
                type="button"
                onClick={() => setShowPasswordChange((s) => !s)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-3 py-2 text-xs font-semibold text-blue-100 transition-colors hover:bg-white/[0.14]"
              >
                <KeyRound className="size-3.5 text-sky-300" aria-hidden="true" />
                <span className="hidden sm:inline">Badili Neno la Siri</span>
              </OneUITabButton>
            )}

            <OneUITabButton
              pressScale={0.93}
              swellScale={1.048}
              type="button"
              onClick={() => void handleLogoutAdmin()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-white/10 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-rose-500/80"
            >
              <LogOut className="size-3.5" aria-hidden="true" />
              <span>Ondoka</span>
            </OneUITabButton>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1240px] space-y-6 px-4 pt-6 sm:px-6">
        {/* Status Toast */}
        <AnimatePresence>
          {actionToast && (
            <motion.div
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={OS_SPRING_SOFT}
              role="status"
              className={`flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-xs font-semibold shadow-sm ${
                actionToast.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                  : 'border-amber-200 bg-amber-50 text-amber-950'
              }`}
            >
              {actionToast.type === 'ok' ? (
                <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
              ) : (
                <AlertCircle className="size-4 shrink-0 text-amber-600" aria-hidden="true" />
              )}
              <span>{actionToast.text}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Change Password Drawer */}
        <AnimatePresence>
          {showPasswordChange && !envLocked && (
            <motion.form
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={OS_SPRING_SOFT}
              onSubmit={(e) => void handlePasswordChangeSubmit(e)}
              className="rounded-[24px] border border-[#DCE5F4] bg-white p-5 shadow-xs"
            >
              <h2 className="font-display text-sm font-bold text-[#0A192F]">
                Badili Neno la Siri la Admin (@{adminUsername})
              </h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <input
                  type="password"
                  required
                  value={currentPasswordInput}
                  onChange={(e) => setCurrentPasswordInput(e.target.value)}
                  placeholder="Neno la siri la sasa"
                  className="min-h-11 rounded-xl border border-[#D5E0F0] bg-[#F8FAFD] px-3.5 text-xs outline-none focus:border-[#155EEF]"
                />
                <input
                  type="password"
                  required
                  value={newPasswordInput}
                  onChange={(e) => setNewPasswordInput(e.target.value)}
                  placeholder="Neno jipya (angalau herufi 8)"
                  className="min-h-11 rounded-xl border border-[#D5E0F0] bg-[#F8FAFD] px-3.5 text-xs outline-none focus:border-[#155EEF]"
                />
                <button
                  type="submit"
                  disabled={pwChangeLoading}
                  className="min-h-11 rounded-xl bg-[#0A1931] px-4 text-xs font-bold text-white transition hover:bg-[#155EEF] disabled:opacity-60"
                >
                  {pwChangeLoading ? 'Inahifadhi...' : 'Hifadhi Neno Jipya'}
                </button>
              </div>
              {pwChangeMsg && <p className="mt-2 text-xs font-semibold text-emerald-700">{pwChangeMsg}</p>}
              {pwChangeErr && <p className="mt-2 text-xs font-semibold text-rose-600">{pwChangeErr}</p>}
            </motion.form>
          )}
        </AnimatePresence>

        {/* Firestore Database Verification Gate (Owner Google Sign-In) & Live Overview */}
        {!isOwnerGoogleVerified ? (
          <section className="rounded-[26px] border border-[#DCE5F4] bg-white p-6 shadow-xs sm:p-8">
            <div className="flex flex-col items-start justify-between gap-5 md:flex-row md:items-center">
              <div className="flex items-start gap-3.5">
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#EEF3FC] text-[#155EEF]">
                  <ShieldAlert className="size-5" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-display text-lg font-extrabold text-[#0A192F]">
                    Thibitisha Akaunti ya Mmiliki Kufungua Database
                  </h2>
                  <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-600 sm:text-sm">
                    Kwa ulinzi wa taarifa za wateja, kuona wanachama wote, kuwasha akaunti kwa
                    mkono, na kuthibitisha maombi ya Toa Pesa kunahitaji uthibitisho wa Google ya
                    mmiliki (<span className="font-mono font-semibold">{OWNER_ADMIN_EMAIL}</span>).
                  </p>
                  {firebaseUser?.email && firebaseUser.email.toLowerCase() !== OWNER_ADMIN_EMAIL && (
                    <p className="mt-2 text-xs font-semibold text-amber-700">
                      Umeingia kama {firebaseUser.email}. Tafadhali chagua {OWNER_ADMIN_EMAIL}.
                    </p>
                  )}
                  {googleAuthError && (
                    <div className="mt-2 space-y-1.5">
                      <p className="text-xs font-semibold text-rose-600">{googleAuthError}</p>
                      {googleAuthError.includes('auth/unauthorized-domain') && (
                        <a
                          href="https://console.firebase.google.com/project/peta-hub-k3rp2/authentication/settings"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-bold text-[#155EEF] underline"
                        >
                          <span>Ongeza domain kwenye Firebase Authorized Domains</span>
                          <ExternalLink className="size-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <OneUITabButton
                  pressScale={0.935}
                  swellScale={1.045}
                  type="button"
                  disabled={googleAuthLoading}
                  onClick={() => void handleGoogleOwnerVerify(false)}
                  className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#155EEF] px-6 py-3 text-xs font-extrabold text-white shadow-md transition-colors hover:bg-[#1049C5] disabled:opacity-60"
                >
                  {googleAuthLoading ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <UserCheck className="size-4" aria-hidden="true" />
                  )}
                  <span>Thibitisha na Google</span>
                </OneUITabButton>

                {!isEmbeddedIframe ? (
                  <OneUITabButton
                    pressScale={0.935}
                    swellScale={1.045}
                    type="button"
                    disabled={googleAuthLoading}
                    onClick={() => void handleGoogleOwnerVerify(true)}
                    className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-2xl border border-[#D5E0F0] bg-[#F8FAFD] px-4 py-3 text-xs font-bold text-[#0A192F] transition-colors hover:bg-slate-100 disabled:opacity-60"
                  >
                    <ExternalLink className="size-3.5 text-[#155EEF]" aria-hidden="true" />
                    <span>Google Redirect (Simu)</span>
                  </OneUITabButton>
                ) : (
                  <a
                    href="/admin"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-2xl border border-[#D5E0F0] bg-[#F8FAFD] px-4 py-3 text-xs font-bold text-[#0A192F] transition hover:bg-slate-100"
                  >
                    <ExternalLink className="size-3.5 text-[#155EEF]" aria-hidden="true" />
                    <span>Tab Mpya</span>
                  </a>
                )}
              </div>
            </div>
          </section>
        ) : (
          <>
            {firestoreError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-950"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
                  <div className="space-y-1">
                    <p>{firestoreError}</p>
                    {firestoreQuotaExceeded && (
                      <a
                        href="https://console.firebase.google.com/project/peta-hub-k3rp2/firestore/databases/ai-studio-tvideotazamavide-aa2d6dcb-9271-4767-bf32-477955fb94ac/data?openUpgradeDialog=true"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-[#155EEF] underline"
                      >
                        <span>Fungua Firebase Console (Angalia Quota / Upgrade)</span>
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={adminDataLoading}
                  onClick={() => void loadAdminFirestoreData(true)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-amber-900 px-3 text-xs font-bold text-white transition hover:bg-amber-950 disabled:opacity-60"
                >
                  <RefreshCw
                    className={`size-3.5 ${adminDataLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Jaribu Tena</span>
                </button>
              </div>
            )}
            {/* Live Sync & Auto-Refresh Control Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DCE5F4] bg-white px-4 py-2.5 shadow-xs">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    autoRefreshEnabled && !firestoreQuotaExceeded
                      ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                      : 'bg-slate-100 text-slate-600 ring-1 ring-slate-200'
                  }`}
                >
                  <span
                    className={`size-2 rounded-full ${
                      autoRefreshEnabled && !firestoreQuotaExceeded
                        ? 'animate-pulse bg-emerald-500'
                        : 'bg-slate-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    {autoRefreshEnabled && (activeBackendMode === 'neon' || !firestoreQuotaExceeded)
                      ? activeBackendMode === 'neon'
                        ? 'Auto-Refresh: Live (20s)'
                        : 'Auto-Refresh: Kila 10m'
                      : 'Auto-Refresh: Imezimwa'}
                  </span>
                </span>

                <span className="font-mono text-[11px] font-medium text-slate-500">
                  {lastSyncedAt
                    ? `Ilisasishwa: ${formatDateTime(lastSyncedAt)}`
                    : adminDataLoading
                      ? 'Inasoma data...'
                      : 'Bado haijasasishwa'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <OneUITabButton
                  pressScale={0.93}
                  swellScale={1.045}
                  type="button"
                  onClick={() => setAutoRefreshEnabled((prev) => !prev)}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
                    autoRefreshEnabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Clock3 className="size-3.5" aria-hidden="true" />
                  <span>{autoRefreshEnabled ? 'Zima Auto-Refresh' : 'Washa Auto-Refresh'}</span>
                </OneUITabButton>

                <OneUITabButton
                  pressScale={0.93}
                  swellScale={1.048}
                  type="button"
                  disabled={adminDataLoading}
                  onClick={() => void handleRefreshAll(true)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0A1931] px-3.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#155EEF] disabled:opacity-60"
                >
                  <RefreshCw
                    className={`size-3.5 ${adminDataLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{adminDataLoading ? 'Inapakia...' : 'Refresh Sasa'}</span>
                </OneUITabButton>
              </div>
            </div>

            {/* Minimalist 4-Card KPI Strip */}
            <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
              <OneUITabButton
                whileHover={{ y: -2, scale: 1.012 }}
                pressScale={0.942}
                swellScale={1.038}
                hapticMs={8}
                type="button"
                onClick={() => setActiveTab('members')}
                className="rounded-[22px] border border-[#DCE5F4] bg-white p-4 text-left shadow-xs transition-colors hover:border-[#155EEF]/50"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  <span>Wanachama Wote</span>
                  <Users className="size-4 text-[#155EEF]" aria-hidden="true" />
                </div>
                <p className="mt-2 font-mono text-2xl font-extrabold text-[#0A192F] tabular-nums">
                  {stats.totalMembers}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {stats.activeCount} Active · {stats.pendingCount} Wanasubiri
                </p>
              </OneUITabButton>

              <OneUITabButton
                whileHover={{ y: -2, scale: 1.012 }}
                pressScale={0.942}
                swellScale={1.038}
                hapticMs={8}
                type="button"
                onClick={() => {
                  setTodayFilter('joined_today');
                  setActiveTab('today_active');
                }}
                className="rounded-[22px] border border-[#DCE5F4] bg-white p-4 text-left shadow-xs transition-colors hover:border-[#155EEF]/50"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  <span>Today Registered</span>
                  <Activity className="size-4 text-[#155EEF]" aria-hidden="true" />
                </div>
                <p className="mt-2 font-mono text-2xl font-extrabold text-[#0A192F] tabular-nums">
                  {todayActiveData.joinedTodayCount}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {todayActiveData.joinedTodayPaidCount} Active · {todayActiveData.joinedTodayInactiveCount} Inactive
                </p>
              </OneUITabButton>

              <OneUITabButton
                whileHover={{ y: -2, scale: 1.012 }}
                pressScale={0.942}
                swellScale={1.038}
                hapticMs={8}
                type="button"
                onClick={() => {
                  setReferralSearchQuery('');
                  setReferralModalOpen(true);
                }}
                className="rounded-[22px] border border-[#DCE5F4] bg-white p-4 text-left shadow-xs transition-colors hover:border-emerald-400"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  <span>Referral Current Balance</span>
                  <Wallet className="size-4 text-emerald-600" aria-hidden="true" />
                </div>
                <p className="mt-2 font-mono text-2xl font-extrabold text-emerald-700 tabular-nums">
                  {formatTsh(referralBalanceData.totalCurrentBalance)}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Pending: {formatTsh(referralBalanceData.totalPendingRequested)} · Paid: {formatTsh(referralBalanceData.totalPaid)}
                </p>
              </OneUITabButton>

              <OneUITabButton
                whileHover={{ y: -2, scale: 1.012 }}
                pressScale={0.942}
                swellScale={1.038}
                hapticMs={8}
                type="button"
                onClick={() => {
                  setWithdrawalFilter('pending');
                  setActiveTab('withdrawals');
                }}
                className="rounded-[22px] border border-[#DCE5F4] bg-white p-4 text-left shadow-xs transition-colors hover:border-amber-400"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  <span>Toa Pesa Pending</span>
                  <Clock3 className="size-4 text-amber-600" aria-hidden="true" />
                </div>
                <p className="mt-2 font-mono text-2xl font-extrabold text-amber-700 tabular-nums">
                  {stats.pendingWithdrawCount}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Jumla: {formatTsh(stats.pendingWithdrawSum)}
                </p>
              </OneUITabButton>
            </section>

            {/* Management Tabs & Search Bar */}
            <section className="rounded-[26px] border border-[#DCE5F4] bg-white p-4 shadow-xs sm:p-6">
              <div className="flex flex-col justify-between gap-4 border-b border-slate-100 pb-4 lg:flex-row lg:items-center">
                <div
                  role="tablist"
                  aria-label="Sehemu za usimamizi"
                  className="inline-flex flex-wrap gap-1 rounded-2xl border border-slate-200 bg-slate-50 p-1"
                >
                  {(
                    [
                      { id: 'members', label: `Wanachama (${stats.totalMembers})` },
                      {
                        id: 'referral_balances',
                        label: `User Balances (${referralBalanceData.earnersCount})`,
                      },
                      {
                        id: 'today_active',
                        label: `Today Registered (${todayActiveData.joinedTodayCount})`,
                      },
                      {
                        id: 'withdrawals',
                        label: `Toa Pesa (${stats.pendingWithdrawCount})`,
                      },
                      { id: 'commissions', label: `Kamisheni (${commissions.length})` },
                      {
                        id: 'today_paid',
                        label: `Active Leo (${todayActiveData.activatedTodayCount})`,
                      },
                      {
                        id: 'today_inactive',
                        label: `Today Inactives (${todayActiveData.joinedTodayInactiveCount})`,
                      },
                    ] as const
                  ).map((tab) => {
                    const isActive = activeTab === tab.id;
                    return (
                      <OneUITabButton
                        key={tab.id}
                        hapticMs={6}
                        pressScale={0.915}
                        swellScale={1.06}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => {
                          setActiveTab(tab.id);
                          if (tab.id === 'today_active') setTodayFilter('joined_today');
                          else if (tab.id === 'today_paid') setTodayFilter('paid_today');
                          else if (tab.id === 'today_inactive') setTodayFilter('inactive_today');
                        }}
                        className={`relative min-h-10 rounded-xl px-4 py-2 text-xs font-bold transition-colors whitespace-nowrap ${
                          isActive ? 'text-white' : 'text-slate-600 hover:text-[#0A192F]'
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="admin-main-tab"
                            transition={OS_SPRING_ELASTIC}
                            className="absolute inset-0 rounded-xl bg-[#0A1931] shadow-xs"
                          />
                        )}
                        <span className="relative z-10">{tab.label}</span>
                      </OneUITabButton>
                    );
                  })}
                </div>

                <div className="relative w-full lg:w-80">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tafuta username, simu, au Order ID..."
                    className="min-h-11 w-full rounded-2xl border border-[#D5E0F0] bg-[#F8FAFD] pl-10 pr-3.5 text-xs font-medium text-[#0A192F] outline-none transition focus:border-[#155EEF] focus:bg-white"
                  />
                </div>
              </div>

              <AnimatePresence mode="wait" initial={false}>
                {activeTab === 'members' && (
                  <motion.div
                    key="tab-members"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={OS_SPRING_SOFT}
                    className="mt-4 space-y-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {(
                        [
                          { id: 'all', label: `Wote (${stats.totalMembers})` },
                          { id: 'active', label: `Active (${stats.activeCount})` },
                          { id: 'pending', label: `Hawajalipia (${stats.pendingCount})` },
                        ] as const
                      ).map((f) => (
                        <OneUITabButton
                          key={f.id}
                          hapticMs={6}
                          pressScale={0.925}
                          swellScale={1.052}
                          type="button"
                          onClick={() => setMemberFilter(f.id)}
                          className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition-colors ${
                            memberFilter === f.id
                              ? 'bg-[#155EEF] text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {f.label}
                        </OneUITabButton>
                      ))}
                    </div>

                    {firestoreQuotaExceeded && (
                      <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
                        Kikomo cha Firestore kwa leo kimefikiwa — baadhi ya malipo/kamisheni zinaonyesha nakala ya cache. Hakikisha unatumia button ya Neon kukagua data halisi.
                      </p>
                    )}

                    {filteredMembers.length === 0 ? (() => {
                      const hiddenByFilter =
                        memberFilter !== 'all' && searchQuery.trim().length > 0
                          ? members.filter((m) => matchesMemberQuery(m, searchQuery))
                          : [];
                      return (
                        <div className="space-y-2 py-8 text-center">
                          <p className="text-xs text-slate-500">
                            {hiddenByFilter.length > 0
                              ? `Hakuna kwenye "${memberFilter === 'active' ? 'Active' : 'Hawajalipia'}", lakini wamepatikana ${hiddenByFilter.length} (${hiddenByFilter.slice(0, 3).map((m) => `@${m.username}`).join(', ')}) kwenye kichujio kingine.`
                              : 'Hakuna mwanachama aliyepatikana.'}
                          </p>
                          {hiddenByFilter.length > 0 && (
                            <OneUITabButton
                              pressScale={0.935}
                              swellScale={1.045}
                              type="button"
                              onClick={() => setMemberFilter('all')}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#155EEF] px-3 py-1.5 text-[11px] font-bold text-white"
                            >
                              Onyesha Wote ({members.length})
                            </OneUITabButton>
                          )}
                        </div>
                      );
                    })() : (() => {
                      const visibleMembers = filteredMembers.slice(0, memberVisibleCount);
                      const remainingMembersCount = Math.max(
                        0,
                        filteredMembers.length - visibleMembers.length,
                      );
                      return (
                        <div className="space-y-3">
                          <div className="max-h-[430px] space-y-3 overflow-y-auto pr-1">
                            {visibleMembers.map((m) => {
                              const pkg = getPackageById(m.packageId);
                              const isActive = m.activationStatus === 'active';
                              const otherPackageOptions = PAYMENT_PACKAGES.filter(
                                (p) => p.id !== m.packageId,
                              );
                              const isReassignOpen = reassignMemberUid === m.uid;
                              const sponsorCandidates = members
                                .filter((candidate) => candidate.uid !== m.uid && candidate.username)
                                .sort((a, b) => a.username.localeCompare(b.username));

                              return (
                                <LiveSpringCard
                                  key={m.uid}
                                  jiggleIntensity="soft"
                                  className="rounded-2xl border border-[#E4EAF3] bg-[#F8FAFD] p-4"
                                >
                                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                                    <div className="min-w-0 space-y-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="inline-flex items-center gap-1.5">
                                          <span className="select-text font-mono text-sm font-extrabold text-[#0A192F]">
                                            @{m.username}
                                          </span>
                                          <button
                                            type="button"
                                            title="Nakili Username"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              void handleCopyField(`mem-user-${m.uid}`, m.username, 'Username');
                                            }}
                                            className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-[10px] font-bold transition ${
                                              copiedKey === `mem-user-${m.uid}`
                                                ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                                : 'border-[#D5E0F0] bg-white text-slate-600 hover:border-[#155EEF]/40 hover:bg-[#EEF3FC] hover:text-[#155EEF]'
                                            }`}
                                          >
                                            {copiedKey === `mem-user-${m.uid}` ? (
                                              <Check className="size-3" aria-hidden="true" />
                                            ) : (
                                              <Copy className="size-3" aria-hidden="true" />
                                            )}
                                            <span>{copiedKey === `mem-user-${m.uid}` ? 'Copied' : 'Copy'}</span>
                                          </button>
                                        </span>
                                        <span className="select-text text-xs font-semibold text-slate-600">
                                          ({m.fullName})
                                        </span>
                                        <span
                                          className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                                            isActive
                                              ? 'bg-emerald-100 text-emerald-800'
                                              : 'bg-amber-100 text-amber-900'
                                          }`}
                                        >
                                          {isActive ? `Active · ${pkg.name}` : `Inasubiri · ${pkg.name}`}
                                        </span>
                                        {m.videoWithdrawAllowed && (
                                          <span className="rounded-lg bg-sky-100 px-2 py-0.5 text-[11px] font-bold text-sky-900">
                                            Special Video Access
                                          </span>
                                        )}
                                      </div>

                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                                    <span className="inline-flex items-center gap-1.5 font-mono">
                                      <Phone className="size-3.5 text-slate-400" aria-hidden="true" />
                                      <span className="select-text font-semibold text-[#0A192F]">
                                        {formatPhone(m.phone)}
                                      </span>
                                      <button
                                        type="button"
                                        title="Nakili Namba ya Simu"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleCopyField(
                                            `mem-phone-${m.uid}`,
                                            toLocalCopyPhone(m.phone),
                                            'Namba',
                                          );
                                        }}
                                        className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 font-sans text-[10px] font-bold transition ${
                                          copiedKey === `mem-phone-${m.uid}`
                                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                            : 'border-[#D5E0F0] bg-white text-slate-600 hover:border-[#155EEF]/40 hover:bg-[#EEF3FC] hover:text-[#155EEF]'
                                        }`}
                                      >
                                        {copiedKey === `mem-phone-${m.uid}` ? (
                                          <Check className="size-3" aria-hidden="true" />
                                        ) : (
                                          <Copy className="size-3" aria-hidden="true" />
                                        )}
                                        <span>{copiedKey === `mem-phone-${m.uid}` ? 'Copied' : 'Copy'}</span>
                                      </button>
                                    </span>
                                    <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-slate-700">
                                      <Clock3 className="size-3.5 text-slate-400" aria-hidden="true" />
                                      Amejoin: {formatDateTime(m.createdAt)}
                                    </span>
                                    {(() => {
                                      const refInfo = referralBalanceData.byUid.get(m.uid);
                                      const totalRef = refInfo?.totalReferralEarned ?? Math.max(0, m.commissionEarned);
                                      const paidRef = refInfo?.totalPaid ?? 0;
                                      const pendingRef = refInfo?.pendingReserved ?? 0;
                                      const currentRef = refInfo?.currentBalance ?? Math.max(0, totalRef - paidRef - pendingRef);
                                      const ledgerSum = refInfo?.ledgerSum ?? 0;
                                      const hasLedgerDiff =
                                        commissions.length > 0 &&
                                        ledgerSum > 0 &&
                                        ledgerSum !== totalRef;

                                      return (
                                        <div className="mt-1.5 flex w-full flex-wrap items-center gap-2 rounded-xl border border-[#DCE5F4] bg-white px-2.5 py-1.5">
                                          <span className="text-[11px] font-semibold text-slate-600">
                                            Total Ref:{' '}
                                            <span className="font-mono font-bold text-[#0A192F] tabular-nums">
                                              {formatTsh(totalRef)}
                                            </span>
                                          </span>
                                          <span className="text-[11px] font-semibold text-emerald-700">
                                            Paid:{' '}
                                            <span className="font-mono font-bold tabular-nums">
                                              {formatTsh(paidRef)}
                                            </span>
                                          </span>
                                          {pendingRef > 0 && (
                                            <span className="text-[11px] font-semibold text-amber-800">
                                              Pending:{' '}
                                              <span className="font-mono font-bold tabular-nums">
                                                {formatTsh(pendingRef)}
                                              </span>
                                            </span>
                                          )}
                                          <span className="rounded-lg bg-emerald-50 px-2 py-0.5 text-[11px] font-extrabold text-emerald-900">
                                            Referral Current Balance:{' '}
                                            <span className="font-mono tabular-nums">
                                              {formatTsh(currentRef)}
                                            </span>
                                          </span>
                                          {hasLedgerDiff && (
                                            <span
                                              title="Jumla ya rekodi kwenye meza ya kamisheni ni tofauti na commissionEarned ya akaunti."
                                              className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600"
                                            >
                                              Ledger: {formatTsh(ledgerSum)}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })()}
                                    {m.balance > m.profit && (
                                      <button
                                        type="button"
                                        disabled={actionBusyKey === `repair-${m.uid}`}
                                        onClick={() => void handleRepairMemberBalance(m)}
                                        className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-800 transition hover:bg-rose-600 hover:text-white disabled:opacity-60"
                                      >
                                        <span>
                                          Balance ({formatTsh(m.balance)}) &gt; Profit ({formatTsh(m.profit)}) · Sawazisha
                                        </span>
                                      </button>
                                    )}
                                    <span className="inline-flex items-center gap-1 font-semibold text-[#155EEF]">
                                      <GitBranch className="size-3.5" aria-hidden="true" />
                                      {m.invitedByCode
                                        ? `Chini ya: @${m.invitedByCode}`
                                        : 'Mzizi (Hana Mwalikaji)'}
                                    </span>
                                    {m.lastOrderId && (() => {
                                      const isTill = m.lastOrderId.startsWith('TILL_');
                                      const tillDisplay = m.lastOrderId.replace(/^TILL_/, '');
                                      const tillSuffix = m.lastOrderId
                                        .replace(/^TILL_[A-Z]+_/, '')
                                        .replace(/\D/g, '');
                                      const memberDigits = (m.phone || '').replace(/\D/g, '');
                                      const isPhoneOnlyRef =
                                        isTill &&
                                        tillSuffix.length >= 9 &&
                                        memberDigits.length >= 9 &&
                                        tillSuffix.slice(-9) === memberDigits.slice(-9);
                                      const isUnpaidTill =
                                        isTill && m.activationStatus !== 'active';

                                      return (
                                        <span className="inline-flex flex-wrap items-center gap-1.5">
                                          <span
                                            className={`font-mono text-[11px] ${
                                              isTill
                                                ? isUnpaidTill
                                                  ? 'rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-bold text-amber-900'
                                                  : 'rounded-md bg-[#EEF3FC] px-1.5 py-0.5 font-bold text-[#155EEF]'
                                                : 'text-slate-500'
                                            }`}
                                          >
                                            {isTill
                                              ? isUnpaidTill
                                                ? `Alichoandika: ${tillDisplay}`
                                                : `Lipa Namba: ${tillDisplay}`
                                              : `Order: ${m.lastOrderId}`}
                                          </span>
                                          {isUnpaidTill && (
                                            <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                              {isPhoneOnlyRef
                                                ? 'Namba ya simu tu (sio risiti) · Kagua SMS'
                                                : 'Haijathibitishwa · Kagua SMS'}
                                            </span>
                                          )}
                                        </span>
                                      );
                                    })()}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  <OneUITabButton
                                    pressScale={0.93}
                                    swellScale={1.045}
                                    type="button"
                                    onClick={() => {
                                      if (isReassignOpen) {
                                        setReassignMemberUid(null);
                                        setReassignSponsorQuery('');
                                      } else {
                                        setReassignMemberUid(m.uid);
                                        setReassignTargetCode(m.invitedByCode ?? '');
                                        setReassignSponsorQuery('');
                                      }
                                    }}
                                    className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
                                      isReassignOpen
                                        ? 'border-[#0A1931] bg-[#0A1931] text-white'
                                        : 'border-[#D5E0F0] bg-white text-[#0A192F] hover:bg-slate-100'
                                    }`}
                                  >
                                    <ArrowRightLeft className="size-3.5" aria-hidden="true" />
                                    <span>Hamisha Timu</span>
                                  </OneUITabButton>

                                  {m.lastOrderId && !m.lastOrderId.startsWith('TILL_') && (
                                    <OneUITabButton
                                      pressScale={0.93}
                                      swellScale={1.045}
                                      type="button"
                                      disabled={actionBusyKey === `order-${m.uid}`}
                                      onClick={() => void handleCheckMemberSelcomOrder(m)}
                                      className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#D5E0F0] bg-white px-3 text-xs font-bold text-[#0A192F] transition-colors hover:bg-slate-100"
                                    >
                                      <RefreshCw className="size-3.5 text-[#155EEF]" />
                                      <span>Kagua Oda</span>
                                    </OneUITabButton>
                                  )}

                                  {!isActive ? (
                                    <>
                                      <OneUITabButton
                                        pressScale={0.925}
                                        swellScale={1.05}
                                        type="button"
                                        disabled={actionBusyKey === `member-${m.uid}-${m.packageId}`}
                                        onClick={() =>
                                          setPendingConfirm({
                                            kind: 'package',
                                            member: m,
                                            targetPkg: m.packageId,
                                          })
                                        }
                                        className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:opacity-60"
                                      >
                                        <CheckCircle2 className="size-3.5" aria-hidden="true" />
                                        <span>Washa Akaunti ({pkg.priceTsh / 1000}k)</span>
                                      </OneUITabButton>
                                      {otherPackageOptions.map((alt) => (
                                        <OneUITabButton
                                          key={alt.id}
                                          pressScale={0.93}
                                          swellScale={1.045}
                                          type="button"
                                          disabled={actionBusyKey === `member-${m.uid}-${alt.id}`}
                                          onClick={() =>
                                            setPendingConfirm({
                                              kind: 'package',
                                              member: m,
                                              targetPkg: alt.id,
                                            })
                                          }
                                          className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-bold text-emerald-900 transition-colors hover:bg-emerald-600 hover:text-white disabled:opacity-60"
                                        >
                                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                                          <span>Washa {alt.priceTsh / 1000}k</span>
                                        </OneUITabButton>
                                      ))}
                                    </>
                                  ) : (
                                    <>
                                      {otherPackageOptions.map((target) => {
                                        const isUpgrade =
                                          PACKAGE_RANK[target.id] > PACKAGE_RANK[m.packageId];
                                        return (
                                          <OneUITabButton
                                            key={target.id}
                                            pressScale={0.93}
                                            swellScale={1.045}
                                            type="button"
                                            disabled={
                                              actionBusyKey === `member-${m.uid}-${target.id}`
                                            }
                                            onClick={() =>
                                              setPendingConfirm({
                                                kind: 'package',
                                                member: m,
                                                targetPkg: target.id,
                                              })
                                            }
                                            className={`inline-flex min-h-9 items-center gap-1 rounded-xl border px-3 text-xs font-bold transition-colors disabled:opacity-60 ${
                                              isUpgrade
                                                ? 'border-[#155EEF]/30 bg-[#EEF3FC] text-[#155EEF] hover:bg-[#155EEF] hover:text-white'
                                                : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-600 hover:text-white'
                                            }`}
                                          >
                                            {isUpgrade ? (
                                              <ArrowUpCircle
                                                className="size-3.5"
                                                aria-hidden="true"
                                              />
                                            ) : (
                                              <ArrowDownCircle
                                                className="size-3.5"
                                                aria-hidden="true"
                                              />
                                            )}
                                            <span>
                                              {isUpgrade ? 'Pandisha' : 'Shusha'}{' '}
                                              {target.priceTsh / 1000}k
                                            </span>
                                          </OneUITabButton>
                                        );
                                      })}

                                      <OneUITabButton
                                        pressScale={0.93}
                                        swellScale={1.045}
                                        type="button"
                                        disabled={actionBusyKey === `deactivate-${m.uid}`}
                                        onClick={() =>
                                          setPendingConfirm({
                                            kind: 'deactivate',
                                            member: m,
                                          })
                                        }
                                        className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-950 transition-colors hover:bg-amber-600 hover:text-white disabled:opacity-60"
                                      >
                                        <Power className="size-3.5" aria-hidden="true" />
                                        <span>Zima (Deactivate)</span>
                                      </OneUITabButton>
                                    </>
                                  )}

                                  {m.activationStatus !== 'active' &&
                                    (commissionsByBuyerUid.get(m.uid)?.count ?? 0) > 0 && (
                                      <OneUITabButton
                                        pressScale={0.93}
                                        swellScale={1.045}
                                        type="button"
                                        disabled={actionBusyKey === `clawback-${m.uid}`}
                                        onClick={() =>
                                          setPendingConfirm({
                                            kind: 'clawback_commissions',
                                            member: m,
                                          })
                                        }
                                        className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-950 transition-colors hover:bg-amber-600 hover:text-white disabled:opacity-60"
                                      >
                                        <Trash2 className="size-3.5" aria-hidden="true" />
                                        <span>
                                          Kata Kamisheni ({commissionsByBuyerUid.get(m.uid)?.count})
                                        </span>
                                      </OneUITabButton>
                                    )}



                                  {onSecureLoginMember && adminToken && (
                                    <OneUITabButton
                                      pressScale={0.93}
                                      swellScale={1.045}
                                      type="button"
                                      onClick={() => onSecureLoginMember(m, adminToken)}
                                      className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#155EEF]/30 bg-[#EEF3FC] px-3 text-xs font-bold text-[#155EEF] transition-colors hover:bg-[#155EEF] hover:text-white"
                                    >
                                      <LogIn className="size-3.5" aria-hidden="true" />
                                      <span>Securely log in</span>
                                    </OneUITabButton>
                                  )}

                                  <OneUITabButton
                                    pressScale={0.93}
                                    swellScale={1.045}
                                    type="button"
                                    disabled={actionBusyKey === `delete-${m.uid}`}
                                    onClick={() =>
                                      setConfirmDeleteUid((curr) => (curr === m.uid ? null : m.uid))
                                    }
                                    aria-label={`Futa @${m.username}`}
                                    className={`inline-flex min-h-9 items-center gap-1 rounded-xl border px-3 text-xs font-bold transition-colors disabled:opacity-60 ${
                                      confirmDeleteUid === m.uid
                                        ? 'border-rose-600 bg-rose-600 text-white'
                                        : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-600 hover:text-white'
                                    }`}
                                  >
                                    <Trash2 className="size-3.5" aria-hidden="true" />
                                    <span>Futa</span>
                                  </OneUITabButton>
                                </div>
                              </div>

                              <AnimatePresence>
                                {confirmDeleteUid === m.uid && (() => {
                                  const subtree = collectDownlineSubtree(m, members);
                                  const isSingleBusy = actionBusyKey === `delete-${m.uid}`;
                                  const isTreeBusy = actionBusyKey === `delete-tree-${m.uid}`;
                                  const isAnyDeleteBusy = isSingleBusy || isTreeBusy;
                                  return (
                                    <motion.div
                                      initial={{ opacity: 0, height: 0 }}
                                      animate={{ opacity: 1, height: 'auto' }}
                                      exit={{ opacity: 0, height: 0 }}
                                      transition={OS_SPRING_SOFT}
                                      className="overflow-hidden"
                                    >
                                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950">
                                        <p className="font-semibold">
                                          {subtree.length > 0 ? (
                                            <>
                                              <span className="font-mono font-bold">@{m.username}</span>{' '}
                                              ({formatPhone(m.phone)}) ana{' '}
                                              <span className="font-bold text-rose-700">
                                                akaunti {subtree.length} chini yake
                                              </span>
                                              . Ukibonyeza <strong>Futa + Timu Yote</strong>, yeye na
                                              akaunti zote {subtree.length} watafutwa kwa click moja
                                              NA kamisheni zote za L1–L3 zitakatwa kwa viongozi wote
                                              walio juu yake.
                                            </>
                                          ) : (
                                            <>
                                              Unataka kumfuta{' '}
                                              <span className="font-mono font-bold">@{m.username}</span>{' '}
                                              ({formatPhone(m.phone)})? Kamisheni zote za L1–L3
                                              zilizotokana naye zitakatwa moja kwa moja kwa viongozi
                                              wake wote.
                                            </>
                                          )}
                                        </p>
                                        <div className="flex flex-wrap items-center gap-2">
                                          <button
                                            type="button"
                                            disabled={isAnyDeleteBusy}
                                            onClick={() => setConfirmDeleteUid(null)}
                                            className="min-h-9 rounded-lg border border-rose-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                                          >
                                            Ghairi
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isAnyDeleteBusy}
                                            onClick={() => void handleDeleteMember(m, false)}
                                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-60"
                                          >
                                            {isSingleBusy ? (
                                              <Loader2
                                                className="size-3.5 animate-spin"
                                                aria-hidden="true"
                                              />
                                            ) : (
                                              <Trash2 className="size-3.5" aria-hidden="true" />
                                            )}
                                            <span>
                                              {subtree.length > 0 ? 'Futa Huyu Tu' : 'Ndio, Futa Mtumiaji'}
                                            </span>
                                          </button>
                                          {subtree.length > 0 && (
                                            <button
                                              type="button"
                                              disabled={isAnyDeleteBusy}
                                              onClick={() => void handleDeleteMember(m, true)}
                                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-rose-700 px-3.5 text-xs font-bold text-white transition hover:bg-rose-800 disabled:opacity-60"
                                            >
                                              {isTreeBusy ? (
                                                <Loader2
                                                  className="size-3.5 animate-spin"
                                                  aria-hidden="true"
                                                />
                                              ) : (
                                                <Trash2 className="size-3.5" aria-hidden="true" />
                                              )}
                                              <span>
                                                Futa + Timu Yote ({subtree.length + 1})
                                              </span>
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    </motion.div>
                                  );
                                })()}
                              </AnimatePresence>

                              <AnimatePresence>
                                {isReassignOpen && (
                                  <motion.div
                                    initial={{ opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: 'auto' }}
                                    exit={{ opacity: 0, height: 0 }}
                                    transition={OS_SPRING_SOFT}
                                    className="overflow-hidden"
                                  >
                                    {(() => {
                                      const filteredSponsors = sponsorCandidates.filter((cand) =>
                                        matchesMemberQuery(cand, reassignSponsorQuery),
                                      );
                                      const selectedSponsorObj = reassignTargetCode
                                        ? sponsorCandidates.find(
                                            (c) => c.username === reassignTargetCode,
                                          )
                                        : undefined;

                                      return (
                                        <div className="mt-3 space-y-3 border-t border-[#DCE5F4] pt-3">
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <label
                                              htmlFor={`reassign-search-${m.uid}`}
                                              className="text-[11px] font-bold text-slate-700"
                                            >
                                              Mhamishie @{m.username} akae chini ya nani?
                                            </label>
                                            <span className="rounded-lg bg-[#EEF3FC] px-2.5 py-1 text-[11px] font-bold text-[#155EEF]">
                                              {reassignTargetCode
                                                ? `Umechagua: @${reassignTargetCode}${selectedSponsorObj ? ` (${formatPhone(selectedSponsorObj.phone)})` : ''}`
                                                : 'Umechagua: Mzizi (Hana Mwalikaji)'}
                                            </span>
                                          </div>

                                          <div className="flex flex-col gap-2 sm:flex-row">
                                            <div className="relative flex-1">
                                              <Search
                                                className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400"
                                                aria-hidden="true"
                                              />
                                              <input
                                                id={`reassign-search-${m.uid}`}
                                                type="search"
                                                value={reassignSponsorQuery}
                                                onChange={(e) =>
                                                  setReassignSponsorQuery(e.target.value)
                                                }
                                                placeholder="Tafuta mwalikaji kwa username (mfano @juma), namba ya simu (07...), au jina..."
                                                className="min-h-10 w-full rounded-xl border border-[#D5E0F0] bg-white pl-9 pr-3 text-xs font-medium text-[#0A192F] outline-none focus:border-[#155EEF]"
                                              />
                                            </div>

                                            <button
                                              type="button"
                                              onClick={() => setReassignTargetCode('')}
                                              className={`min-h-10 shrink-0 rounded-xl border px-3 text-xs font-bold transition ${
                                                reassignTargetCode === ''
                                                  ? 'border-[#155EEF] bg-[#EEF3FC] text-[#155EEF]'
                                                  : 'border-[#D5E0F0] bg-white text-slate-700 hover:bg-slate-100'
                                              }`}
                                            >
                                              Ondoa Mwalikaji (Awe Mzizi)
                                            </button>
                                          </div>

                                          <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-[#D5E0F0] bg-white">
                                            {filteredSponsors.length === 0 ? (
                                              <p className="px-3.5 py-4 text-center text-xs text-slate-500">
                                                Hakuna mwanachama anayefanana na &ldquo;
                                                {reassignSponsorQuery}&rdquo;.
                                              </p>
                                            ) : (
                                              filteredSponsors.slice(0, 40).map((cand) => {
                                                const isChosen =
                                                  reassignTargetCode === cand.username;
                                                return (
                                                  <button
                                                    key={cand.uid}
                                                    type="button"
                                                    onClick={() =>
                                                      setReassignTargetCode(cand.username)
                                                    }
                                                    className={`flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition ${
                                                      isChosen
                                                        ? 'bg-[#EEF4FF] text-[#0A192F]'
                                                        : 'hover:bg-slate-50'
                                                    }`}
                                                  >
                                                    <div className="min-w-0">
                                                      <p className="truncate font-semibold text-[#0A192F]">
                                                        <span className="font-mono font-bold">
                                                          @{cand.username}
                                                        </span>{' '}
                                                        <span className="text-slate-600">
                                                          — {cand.fullName}
                                                        </span>
                                                      </p>
                                                      <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                                                        {formatPhone(cand.phone)} ·{' '}
                                                        {cand.activationStatus === 'active'
                                                          ? 'Active'
                                                          : 'Inasubiri'}
                                                      </p>
                                                    </div>

                                                    {isChosen && (
                                                      <CheckCircle2
                                                        className="size-4 shrink-0 text-[#155EEF]"
                                                        aria-hidden="true"
                                                      />
                                                    )}
                                                  </button>
                                                );
                                              })
                                            )}
                                          </div>

                                          <div className="flex items-center justify-end gap-2">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setReassignMemberUid(null);
                                                setReassignSponsorQuery('');
                                              }}
                                              className="inline-flex min-h-10 items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                                            >
                                              <X className="size-3.5" aria-hidden="true" />
                                              <span>Ghairi</span>
                                            </button>

                                            <button
                                              type="button"
                                              disabled={actionBusyKey === `reassign-${m.uid}`}
                                              onClick={() =>
                                                void handleReassignMemberSponsor(
                                                  m,
                                                  reassignTargetCode,
                                                )
                                              }
                                              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-[#0A1931] px-4 text-xs font-bold text-white transition hover:bg-[#155EEF] disabled:opacity-60"
                                            >
                                              {actionBusyKey === `reassign-${m.uid}` ? (
                                                <Loader2
                                                  className="size-3.5 animate-spin"
                                                  aria-hidden="true"
                                                />
                                              ) : (
                                                <CheckCircle2
                                                  className="size-3.5"
                                                  aria-hidden="true"
                                                />
                                              )}
                                              <span>Hifadhi Mabadiliko</span>
                                            </button>
                                          </div>
                                        </div>
                                      );
                                    })()}
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </LiveSpringCard>
                              );
                            })}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                            <p className="text-xs font-semibold text-slate-500">
                              Inaonyesha{' '}
                              <span className="font-mono font-bold text-[#0A192F]">
                                {visibleMembers.length}
                              </span>{' '}
                              kati ya{' '}
                              <span className="font-mono font-bold text-[#0A192F]">
                                {filteredMembers.length}
                              </span>{' '}
                              wanachama
                            </p>

                            <div className="flex flex-wrap items-center gap-2">
                              {memberVisibleCount > INITIAL_MEMBERS_VISIBLE && (
                                <OneUITabButton
                                  pressScale={0.935}
                                  swellScale={1.045}
                                  type="button"
                                  onClick={() => setMemberVisibleCount(INITIAL_MEMBERS_VISIBLE)}
                                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#D5E0F0] bg-[#F8FAFD] px-3.5 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-100"
                                >
                                  <span>Show less</span>
                                </OneUITabButton>
                              )}
                              {remainingMembersCount > 0 && (
                                <OneUITabButton
                                  pressScale={0.93}
                                  swellScale={1.048}
                                  type="button"
                                  onClick={() =>
                                    setMemberVisibleCount((curr) =>
                                      Math.min(filteredMembers.length, curr + MEMBERS_LOAD_STEP),
                                    )
                                  }
                                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0A1931] px-4 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#155EEF]"
                                >
                                  <span>
                                    View more (+{Math.min(MEMBERS_LOAD_STEP, remainingMembersCount)} · bado {remainingMembersCount})
                                  </span>
                                </OneUITabButton>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </motion.div>
                )}

                {activeTab === 'withdrawals' && (
                  <motion.div
                    key="tab-withdrawals"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={OS_SPRING_SOFT}
                    className="mt-4 space-y-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {(
                        [
                          { id: 'pending', label: `Yanayosubiri (${stats.pendingWithdrawCount})` },
                          { id: 'approved', label: 'Yaliyolipwa' },
                          { id: 'cancelled', label: 'Yaliyofutwa' },
                          { id: 'all', label: `Yote (${withdrawals.length})` },
                        ] as const
                      ).map((f) => (
                        <OneUITabButton
                          key={f.id}
                          hapticMs={6}
                          pressScale={0.925}
                          swellScale={1.052}
                          type="button"
                          onClick={() => setWithdrawalFilter(f.id)}
                          className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition-colors ${
                            withdrawalFilter === f.id
                              ? 'bg-[#155EEF] text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {f.label}
                        </OneUITabButton>
                      ))}
                    </div>

                    {filteredWithdrawals.length === 0 ? (
                      <p className="py-10 text-center text-xs text-slate-500">
                        Hakuna maombi ya kutoa pesa kwenye kundi hili.
                      </p>
                    ) : (
                      <div className="max-h-[460px] space-y-3 overflow-y-auto pr-1">
                        {filteredWithdrawals.map((w) => {
                          const owner = membersByUid.get(w.userId);
                          const isApproved = w.status === 'approved';
                          const isCancelled = w.status === 'cancelled';
                          const isPending = w.status === 'pending';
                          const isSpecialVideo = w.payoutSource === 'video_special';
                          const payableRemaining = payableCommissionByUid.get(w.userId) ?? 0;
                          const reservedPending =
                            withdrawalReservationState.reservedPendingByUid.get(w.userId) ?? 0;
                          const blockReason = withdrawalReservationState.blockedReasonByKey.get(
                            `${w.userId}::${w.id}`,
                          );
                          const isApprovable = isWithdrawalApprovable(w);
                          return (
                            <LiveSpringCard
                              key={`${w.userId}-${w.id}`}
                              jiggleIntensity="soft"
                              className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E4EAF3] bg-[#F8FAFD] p-4 sm:flex-row sm:items-center"
                            >
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-sm font-extrabold text-emerald-700">
                                    Lipa: {formatTsh(w.netAmount)}
                                  </span>
                                  <span className="rounded-md bg-amber-100 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-900">
                                    Makato (Fee): +{formatTsh(w.fee)}
                                  </span>
                                  <span className="rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-800">
                                    Salio Katwa: {formatTsh(w.amount)}
                                  </span>
                                  <span className="font-mono text-xs text-slate-500">#{w.id}</span>
                                  <span
                                    className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                                      isApproved
                                        ? isSpecialVideo
                                          ? 'bg-sky-100 text-sky-900'
                                          : 'bg-emerald-100 text-emerald-800'
                                        : isCancelled
                                          ? 'bg-slate-200 text-slate-700'
                                          : isApprovable
                                            ? 'bg-emerald-100 text-emerald-900'
                                            : 'bg-rose-100 text-rose-800'
                                    }`}
                                  >
                                    {isApproved
                                      ? isSpecialVideo
                                        ? 'Approved · Video (Zamani)'
                                        : 'Approved'
                                      : isCancelled
                                        ? 'Imeghairiwa (Salio Limerudishwa)'
                                        : isApprovable
                                          ? 'Halali · Kamisheni'
                                          : blockReason === 'exceeds_reserved'
                                            ? 'Inazidi Kamisheni · Pending Imejaa'
                                            : blockReason === 'exceeds_commission'
                                              ? 'Inazidi Kamisheni · Imezuiwa'
                                              : 'Hela za Video · Hazitoki'}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-slate-600">
                                  {owner ? (
                                    <span className="inline-flex items-center gap-1.5">
                                      <span className="select-text font-mono font-bold text-[#0A192F]">
                                        @{owner.username}
                                      </span>
                                      <span className="select-text">({owner.fullName})</span>
                                      <button
                                        type="button"
                                        title="Nakili Username"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleCopyField(`wd-user-${w.id}`, owner.username, 'Username');
                                        }}
                                        className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-[10px] font-bold transition ${
                                          copiedKey === `wd-user-${w.id}`
                                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                            : 'border-[#D5E0F0] bg-white text-slate-600 hover:border-[#155EEF]/40 hover:bg-[#EEF3FC] hover:text-[#155EEF]'
                                        }`}
                                      >
                                        {copiedKey === `wd-user-${w.id}` ? (
                                          <Check className="size-3" aria-hidden="true" />
                                        ) : (
                                          <Copy className="size-3" aria-hidden="true" />
                                        )}
                                        <span>{copiedKey === `wd-user-${w.id}` ? 'Copied' : 'Copy'}</span>
                                      </button>
                                    </span>
                                  ) : (
                                    <span className="select-text font-mono">{w.userId}</span>
                                  )}
                                  <span className="inline-flex items-center gap-1.5 font-mono">
                                    <Phone className="size-3 text-slate-400" aria-hidden="true" />
                                    <span className="select-text font-semibold text-[#0A192F]">
                                      {formatPhone(w.phone)}
                                    </span>
                                    <button
                                      type="button"
                                      title="Nakili Namba ya Kutuma Pesa"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleCopyField(
                                          `wd-phone-${w.id}`,
                                          toLocalCopyPhone(w.phone),
                                          'Namba',
                                        );
                                      }}
                                      className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 font-sans text-[10px] font-bold transition ${
                                        copiedKey === `wd-phone-${w.id}`
                                          ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                          : 'border-[#D5E0F0] bg-white text-slate-600 hover:border-[#155EEF]/40 hover:bg-[#EEF3FC] hover:text-[#155EEF]'
                                      }`}
                                    >
                                      {copiedKey === `wd-phone-${w.id}` ? (
                                        <Check className="size-3" aria-hidden="true" />
                                      ) : (
                                        <Copy className="size-3" aria-hidden="true" />
                                      )}
                                      <span>{copiedKey === `wd-phone-${w.id}` ? 'Copied' : 'Copy'}</span>
                                    </button>
                                  </span>
                                  <span>{formatDateTime(w.createdAt)}</span>
                                </div>
                                {isPending && (
                                  <p className="text-[11px] font-semibold text-slate-500">
                                    {isSpecialVideo
                                      ? 'Ombi la Video — limezuiwa (malipo ni ya kamisheni ya referral pekee)'
                                      : blockReason === 'exceeds_reserved'
                                        ? `Kamisheni iliyobaki: ${formatTsh(payableRemaining)} · Tayari imehifadhiwa na pending: ${formatTsh(reservedPending)}`
                                        : `Kamisheni inayoweza kulipwa: ${formatTsh(payableRemaining)}`}{' '}
                                    · Cha kumtumia:{' '}
                                    <span className="font-mono font-bold text-emerald-700">
                                      {formatTsh(w.netAmount)}
                                    </span>
                                  </p>
                                )}
                              </div>

                              {isPending && (
                                <div className="flex shrink-0 flex-wrap items-center gap-2">
                                  {isApprovable ? (
                                    <OneUITabButton
                                      pressScale={0.93}
                                      swellScale={1.048}
                                      type="button"
                                      disabled={
                                        actionBusyKey === `wd-${w.id}` ||
                                        actionBusyKey === `wd-cancel-${w.id}`
                                      }
                                      onClick={() => setPendingConfirm({ kind: 'withdrawal', row: w })}
                                      className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:opacity-60"
                                    >
                                      <CheckCircle2 className="size-4" aria-hidden="true" />
                                      <span>Thibitisha Malipo (Approve)</span>
                                    </OneUITabButton>
                                  ) : (
                                    <span className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-bold text-rose-700">
                                      <Lock className="size-3.5" aria-hidden="true" />
                                      <span>
                                        {blockReason === 'exceeds_reserved'
                                          ? 'Imezuiwa (Kamisheni Imejaa)'
                                          : blockReason === 'exceeds_commission'
                                            ? 'Imezuiwa (Inazidi Kamisheni)'
                                            : 'Imezuiwa (Video Pekee)'}
                                      </span>
                                    </span>
                                  )}
                                  <OneUITabButton
                                    pressScale={0.93}
                                    swellScale={1.048}
                                    type="button"
                                    disabled={
                                      actionBusyKey === `wd-${w.id}` ||
                                      actionBusyKey === `wd-cancel-${w.id}`
                                    }
                                    onClick={() =>
                                      setPendingConfirm({ kind: 'cancel_withdrawal', row: w })
                                    }
                                    className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3.5 text-xs font-bold text-rose-700 shadow-xs transition-colors hover:bg-rose-50 disabled:opacity-60"
                                  >
                                    <X className="size-3.5" aria-hidden="true" />
                                    <span>Ghairi &amp; Rudisha Salio</span>
                                  </OneUITabButton>
                                </div>
                              )}
                            </LiveSpringCard>
                          );
                        })}
                      </div>
                    )}
                  </motion.div>
                )}

                {activeTab === 'referral_balances' && (() => {
                  const rows = filterReferralRows(searchQuery);
                  return (
                    <motion.div
                      key="tab-referral-balances"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={OS_SPRING_SOFT}
                      className="mt-4 space-y-4"
                    >
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-[#DCE5F4] bg-[#F8FAFD] p-3.5">
                          <p className="text-[11px] font-semibold text-slate-500">
                            Total Referral Commissions
                          </p>
                          <p className="mt-1 font-mono text-xl font-extrabold text-[#0A192F] tabular-nums">
                            {formatTsh(referralBalanceData.totalReferralCommissions)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Kamisheni za Referral pekee (L1–L3)
                          </p>
                        </LiveSpringCard>

                        <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                          <p className="text-[11px] font-semibold text-emerald-800">
                            Total Paid (Zilizolipwa)
                          </p>
                          <p className="mt-1 font-mono text-xl font-extrabold text-emerald-700 tabular-nums">
                            {formatTsh(referralBalanceData.totalPaid)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-emerald-800/80">
                            Wanachama {referralBalanceData.paidCount} waliokwisha lipwa
                          </p>
                        </LiveSpringCard>

                        <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
                          <p className="text-[11px] font-semibold text-amber-900">
                            Referral Current Balance
                          </p>
                          <p className="mt-1 font-mono text-xl font-extrabold text-amber-800 tabular-nums">
                            {formatTsh(referralBalanceData.totalCurrentBalance)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-amber-900/80">
                            Baada ya Paid &amp; Pending · Pending:{' '}
                            {formatTsh(referralBalanceData.totalPendingRequested)}
                          </p>
                        </LiveSpringCard>

                        <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5">
                          <p className="text-[11px] font-semibold text-sky-900">
                            Waliounganisha Referral
                          </p>
                          <p className="mt-1 font-mono text-xl font-extrabold text-sky-900 tabular-nums">
                            {referralBalanceData.invitersCount} Waalikaji
                          </p>
                          <p className="mt-0.5 text-[11px] text-sky-900/80">
                            Timu: {referralBalanceData.invitedMembersTotal} ({referralBalanceData.invitedActiveCount}{' '}
                            Active · {formatTsh(referralBalanceData.invitedRevenueSum)})
                          </p>
                        </LiveSpringCard>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {(
                          [
                            {
                              id: 'earners',
                              label: `Wenye Kamisheni (${referralBalanceData.earnersCount})`,
                            },
                            {
                              id: 'owed',
                              label: `Referral Balances (${referralBalanceData.owedCount})`,
                            },
                            {
                              id: 'paid',
                              label: `Waliolipwa (${referralBalanceData.paidCount})`,
                            },
                            {
                              id: 'all',
                              label: `Waalikaji Wote (${referralBalanceData.rows.length})`,
                            },
                          ] as const
                        ).map((f) => (
                          <OneUITabButton
                            key={f.id}
                            hapticMs={6}
                            pressScale={0.925}
                            swellScale={1.052}
                            type="button"
                            onClick={() => setReferralFilter(f.id)}
                            className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition-colors ${
                              referralFilter === f.id
                                ? 'bg-[#155EEF] text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {f.label}
                          </OneUITabButton>
                        ))}
                      </div>

                      {rows.length === 0 ? (
                        <p className="py-10 text-center text-xs text-slate-500">
                          Hakuna mwanachama wa referral aliyepatikana kwenye kundi hili.
                        </p>
                      ) : (
                        <div className="max-h-[540px] space-y-2.5 overflow-y-auto pr-1">
                          {rows.map((row) => (
                            <LiveSpringCard
                              key={row.member.uid}
                              jiggleIntensity="soft"
                              className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E4EAF3] bg-[#F8FAFD] p-3.5 sm:flex-row sm:flex-wrap sm:items-center"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="select-text font-mono text-sm font-extrabold text-[#0A192F]">
                                      @{row.member.username}
                                    </span>
                                    <button
                                      type="button"
                                      title="Nakili Username"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleCopyField(
                                          `ref-user-${row.member.uid}`,
                                          row.member.username,
                                          'Username',
                                        );
                                      }}
                                      className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-[10px] font-bold transition ${
                                        copiedKey === `ref-user-${row.member.uid}`
                                          ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                          : 'border-[#D5E0F0] bg-white text-slate-600 hover:border-[#155EEF]/40 hover:bg-[#EEF3FC] hover:text-[#155EEF]'
                                      }`}
                                    >
                                      {copiedKey === `ref-user-${row.member.uid}` ? (
                                        <Check className="size-3" aria-hidden="true" />
                                      ) : (
                                        <Copy className="size-3" aria-hidden="true" />
                                      )}
                                      <span>{copiedKey === `ref-user-${row.member.uid}` ? 'Copied' : 'Copy'}</span>
                                    </button>
                                  </span>
                                  <span className="select-text text-xs font-semibold text-slate-600">
                                    ({row.member.fullName})
                                  </span>
                                  <span className="rounded-lg bg-[#EEF3FC] px-2 py-0.5 text-[11px] font-bold text-[#155EEF]">
                                    Ameunga: {row.directInviteCount} ({row.activeDirectCount} Active)
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                                  <span className="inline-flex items-center gap-1.5 font-mono">
                                    <Phone className="size-3 text-slate-400" aria-hidden="true" />
                                    <span className="select-text font-semibold text-[#0A192F]">
                                      {formatPhone(row.member.phone)}
                                    </span>
                                    <button
                                      type="button"
                                      title="Nakili Namba ya Simu"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleCopyField(
                                          `ref-phone-${row.member.uid}`,
                                          toLocalCopyPhone(row.member.phone),
                                          'Namba',
                                        );
                                      }}
                                      className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 font-sans text-[10px] font-bold transition ${
                                        copiedKey === `ref-phone-${row.member.uid}`
                                          ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                          : 'border-[#D5E0F0] bg-white text-slate-600 hover:border-[#155EEF]/40 hover:bg-[#EEF3FC] hover:text-[#155EEF]'
                                      }`}
                                    >
                                      {copiedKey === `ref-phone-${row.member.uid}` ? (
                                        <Check className="size-3" aria-hidden="true" />
                                      ) : (
                                        <Copy className="size-3" aria-hidden="true" />
                                      )}
                                      <span>{copiedKey === `ref-phone-${row.member.uid}` ? 'Copied' : 'Copy'}</span>
                                    </button>
                                  </span>
                                  <span className="font-mono text-[11px]">
                                    Amejoin: {formatDateTime(row.member.createdAt)}
                                  </span>
                                  <span>Miamala ya Kamisheni: {row.commissionTxCount}</span>
                                  {row.pendingPayableSum > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setWithdrawalFilter('pending');
                                        setActiveTab('withdrawals');
                                      }}
                                      className="font-bold text-amber-700 hover:underline"
                                    >
                                      Ana ombi Pending: {formatTsh(row.pendingPayableSum)} →
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="grid shrink-0 grid-cols-2 gap-2.5 rounded-xl border border-[#DCE5F4] bg-white px-3 py-2 text-right sm:grid-cols-4">
                                <div>
                                  <p className="text-[10px] font-semibold text-slate-500">
                                    Total Referral
                                  </p>
                                  <p className="font-mono text-xs font-bold text-[#0A192F] tabular-nums">
                                    {formatTsh(row.totalReferralEarned)}
                                  </p>
                                  {commissions.length > 0 && row.ledgerSum > 0 && row.ledgerSum !== row.totalReferralEarned && (
                                    <p className="font-mono text-[10px] text-slate-400">
                                      Ledger: {formatTsh(row.ledgerSum)}
                                    </p>
                                  )}
                                </div>
                                <div>
                                  <p className="text-[10px] font-semibold text-emerald-700">
                                    Total Paid
                                  </p>
                                  <p className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                                    {formatTsh(row.totalPaid)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] font-semibold text-sky-700">
                                    Pending
                                  </p>
                                  <p className="font-mono text-xs font-bold text-sky-700 tabular-nums">
                                    {formatTsh(row.pendingReserved)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] font-semibold text-amber-800">
                                    Referral Current Balance
                                  </p>
                                  <p className="font-mono text-xs font-extrabold text-amber-700 tabular-nums">
                                    {formatTsh(row.currentBalance)}
                                  </p>
                                </div>
                              </div>

                              {/* Level 1 / Level 2 / Level 3 Exact Earnings Breakdown */}
                              <div className="w-full basis-full rounded-xl border border-[#DCE5F4] bg-white/90 p-2.5">
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                  {(
                                    [
                                      { label: 'Level 1 (Moja kwa moja)', data: row.l1 },
                                      { label: 'Level 2 (Timu ya 2)', data: row.l2 },
                                      { label: 'Level 3 (Timu ya 3)', data: row.l3 },
                                    ] as const
                                  ).map(({ label, data }) => {
                                    const pkgParts = [
                                      data.starterActive > 0 ? `S:${data.starterActive}` : '',
                                      data.proActive > 0 ? `P:${data.proActive}` : '',
                                      data.vipActive > 0 ? `V:${data.vipActive}` : '',
                                    ].filter(Boolean);
                                    const diffLv = data.ledgerTsh - data.expectedTsh;
                                    return (
                                      <div
                                        key={label}
                                        className="rounded-lg border border-slate-200/80 bg-[#F8FAFD] px-2.5 py-2"
                                      >
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="text-[10px] font-bold text-slate-600">
                                            {label}
                                          </span>
                                          <span className="text-[10px] font-semibold text-slate-500">
                                            {data.active}/{data.total} Active
                                          </span>
                                        </div>
                                        <p className="mt-0.5 font-mono text-xs font-extrabold text-[#0A192F] tabular-nums">
                                          {formatTsh(data.expectedTsh)}
                                        </p>
                                        {pkgParts.length > 0 && (
                                          <p className="text-[10px] text-slate-500">
                                            {pkgParts.join(' · ')}
                                          </p>
                                        )}
                                        {(data.ledgerCount > 0 || (commissions.length > 0 && diffLv !== 0)) && (
                                          <p
                                            className={`mt-0.5 font-mono text-[10px] ${
                                              diffLv === 0
                                                ? 'text-emerald-700'
                                                : 'font-semibold text-amber-800'
                                            }`}
                                          >
                                            Ledger: {formatTsh(data.ledgerTsh)} ({data.ledgerCount})
                                          </p>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-1.5 text-[10px]">
                                  <span className="font-mono font-bold text-[#0A192F]">
                                    Jumla ya Timu (L1+L2+L3): {formatTsh(row.expectedTeamTotal)}
                                  </span>
                                  <div className="flex flex-wrap items-center gap-2 font-mono">
                                    {row.totalReferralEarned !== row.expectedTeamTotal && (
                                      <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">
                                        Akaunti vs Timu:{' '}
                                        {row.totalReferralEarned - row.expectedTeamTotal > 0 ? '+' : ''}
                                        {formatTsh(row.totalReferralEarned - row.expectedTeamTotal)}
                                      </span>
                                    )}
                                    {commissions.length > 0 &&
                                      row.ledgerSum !== row.expectedTeamTotal && (
                                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700">
                                          Ledger vs Timu:{' '}
                                          {row.ledgerSum - row.expectedTeamTotal > 0 ? '+' : ''}
                                          {formatTsh(row.ledgerSum - row.expectedTeamTotal)}
                                        </span>
                                      )}
                                    {row.totalReferralEarned !== row.expectedTeamTotal &&
                                      activeBackendMode === 'neon' && (
                                        <button
                                          type="button"
                                          disabled={actionBusyKey === `reconcile-${row.member.uid}`}
                                          onClick={() =>
                                            setPendingConfirm({
                                              kind: 'reconcile_commission',
                                              member: row.member,
                                              beforeAmount: row.totalReferralEarned,
                                              targetAmount: row.expectedTeamTotal,
                                              source: 'team',
                                            })
                                          }
                                          className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-sans text-[10px] font-bold text-emerald-800 transition hover:bg-emerald-600 hover:text-white disabled:opacity-60"
                                        >
                                          Sawazisha → {formatTsh(row.expectedTeamTotal)}
                                        </button>
                                      )}
                                  </div>
                                </div>
                              </div>
                            </LiveSpringCard>
                          ))}
                        </div>
                      )}
                    </motion.div>
                  );
                })()}

                {(activeTab === 'today_active' ||
                  activeTab === 'today_paid' ||
                  activeTab === 'today_inactive') && (() => {
                  const filteredTodayRows = todayActiveData.rows
                    .filter((entry) => {
                      if (todayFilter === 'joined_today' && !entry.joinedToday) return false;
                      if (todayFilter === 'paid_today' && !entry.activatedToday) {
                        return false;
                      }
                      if (
                        todayFilter === 'inactive_today' &&
                        (!entry.joinedToday || entry.member.activationStatus === 'active')
                      ) {
                        return false;
                      }
                      return matchesMemberQuery(entry.member, searchQuery);
                    })
                    .sort((a, b) => {
                      if (todayFilter === 'paid_today') {
                        return (
                          new Date(b.activatedIso || b.lastActiveIso).getTime() -
                          new Date(a.activatedIso || a.lastActiveIso).getTime()
                        );
                      }
                      return (
                        new Date(b.lastActiveIso).getTime() - new Date(a.lastActiveIso).getTime()
                      );
                    });

                  return (
                    <motion.div
                      key="tab-today-active"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={OS_SPRING_SOFT}
                      className="mt-4 space-y-4"
                    >
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5">
                          <p className="text-[11px] font-semibold text-sky-900">
                            Today Registered ({todayActiveData.todayKey})
                          </p>
                          <p className="mt-1 font-mono text-xl font-extrabold text-sky-900 tabular-nums">
                            {todayActiveData.joinedTodayCount}
                          </p>
                          <p className="mt-0.5 text-[11px] text-sky-900/80">
                            Wapya Paid: {todayActiveData.joinedTodayPaidCount} · Inactive:{' '}
                            {todayActiveData.joinedTodayInactiveCount}
                          </p>
                        </LiveSpringCard>

                        <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                          <p className="text-[11px] font-semibold text-emerald-800">
                            Active Leo (Waliolipa Leo)
                          </p>
                          <p className="mt-1 font-mono text-xl font-extrabold text-emerald-700 tabular-nums">
                            {todayActiveData.activatedTodayCount}
                          </p>
                          <p className="mt-0.5 text-[11px] text-emerald-800/80">
                            Mapato leo: {formatTsh(todayActiveData.todayPackageRevenue)} · Wapya:{' '}
                            {todayActiveData.joinedTodayPaidCount} · Wa zamani:{' '}
                            {todayActiveData.activatedTodayFromOldCount}
                          </p>
                        </LiveSpringCard>

                        <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
                          <p className="text-[11px] font-semibold text-amber-900">
                            Today Inactive (Hawajalipia)
                          </p>
                          <p className="mt-1 font-mono text-xl font-extrabold text-amber-800 tabular-nums">
                            {todayActiveData.joinedTodayInactiveCount}
                          </p>
                          <p className="mt-0.5 text-[11px] text-amber-900/80">
                            Wamejisajili leo lakini bado hawajalipia
                          </p>
                        </LiveSpringCard>

                        <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-[#DCE5F4] bg-[#F8FAFD] p-3.5">
                          <p className="text-[11px] font-semibold text-slate-500">
                            Walioonekana Leo (EAT)
                          </p>
                          <p className="mt-1 font-mono text-xl font-extrabold text-[#0A192F] tabular-nums">
                            {todayActiveData.activeTodayCount}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Waliolipa leo: {todayActiveData.activatedTodayCount} · Active wa zamani walioingia tu:{' '}
                            {todayActiveData.activeReturningNotPaidTodayCount}
                          </p>
                        </LiveSpringCard>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {(
                          [
                            {
                              id: 'joined_today',
                              label: `Today Registered (${todayActiveData.joinedTodayCount})`,
                            },
                            {
                              id: 'paid_today',
                              label: `Active Leo (${todayActiveData.activatedTodayCount})`,
                            },
                            {
                              id: 'inactive_today',
                              label: `Today Inactive (${todayActiveData.joinedTodayInactiveCount})`,
                            },
                            {
                              id: 'all_active',
                              label: `Wote Walioonekana (${todayActiveData.activeTodayCount})`,
                            },
                          ] as const
                        ).map((f) => (
                          <OneUITabButton
                            key={f.id}
                            hapticMs={6}
                            pressScale={0.925}
                            swellScale={1.052}
                            type="button"
                            onClick={() => {
                              setTodayFilter(f.id);
                              if (f.id === 'joined_today') setActiveTab('today_active');
                              else if (f.id === 'paid_today') setActiveTab('today_paid');
                              else if (f.id === 'inactive_today') setActiveTab('today_inactive');
                            }}
                            className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition-colors ${
                              todayFilter === f.id
                                ? f.id === 'inactive_today'
                                  ? 'bg-amber-600 text-white'
                                  : f.id === 'paid_today'
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-[#155EEF] text-white'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {f.label}
                          </OneUITabButton>
                        ))}
                      </div>

                      {filteredTodayRows.length === 0 ? (
                        <p className="py-10 text-center text-xs text-slate-500">
                          Hakuna mtumiaji aliyepatikana kwa kundi hili leo.
                        </p>
                      ) : (
                        <div className="max-h-[540px] space-y-2.5 overflow-y-auto pr-1">
                          {filteredTodayRows.map((entry) => {
                            const m = entry.member;
                            const pkg = getPackageById(m.packageId);
                            const isPaid = m.activationStatus === 'active';
                            return (
                              <LiveSpringCard
                                key={m.uid}
                                jiggleIntensity="soft"
                                className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E4EAF3] bg-[#F8FAFD] p-3.5 sm:flex-row sm:items-center"
                              >
                                <div className="min-w-0 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="inline-flex items-center gap-1.5">
                                      <span className="select-text font-mono text-sm font-extrabold text-[#0A192F]">
                                        @{m.username}
                                      </span>
                                      <button
                                        type="button"
                                        title="Nakili Username"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleCopyField(`today-user-${m.uid}`, m.username, 'Username');
                                        }}
                                        className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-[10px] font-bold transition ${
                                          copiedKey === `today-user-${m.uid}`
                                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                            : 'border-[#D5E0F0] bg-white text-slate-600 hover:border-[#155EEF]/40 hover:bg-[#EEF3FC] hover:text-[#155EEF]'
                                        }`}
                                      >
                                        {copiedKey === `today-user-${m.uid}` ? (
                                          <Check className="size-3" aria-hidden="true" />
                                        ) : (
                                          <Copy className="size-3" aria-hidden="true" />
                                        )}
                                        <span>{copiedKey === `today-user-${m.uid}` ? 'Copied' : 'Copy'}</span>
                                      </button>
                                    </span>
                                    <span className="select-text text-xs font-semibold text-slate-600">
                                      ({m.fullName})
                                    </span>
                                    <span
                                      className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                                        isPaid
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : 'bg-amber-100 text-amber-900'
                                      }`}
                                    >
                                      {isPaid
                                        ? `Active · ${pkg.name}`
                                        : `Inactive (Hajalipia) · ${pkg.name}`}
                                    </span>
                                    {entry.joinedToday ? (
                                      <span className="rounded-lg bg-sky-100 px-2 py-0.5 text-[11px] font-bold text-sky-900">
                                        Amejoin Leo
                                      </span>
                                    ) : entry.activatedToday ? (
                                      <span className="rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                                        Wa Zamani · Amelipa Leo
                                      </span>
                                    ) : null}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                                    <span className="inline-flex items-center gap-1.5 font-mono">
                                      <Phone className="size-3 text-slate-400" aria-hidden="true" />
                                      <span className="select-text font-semibold text-[#0A192F]">
                                        {formatPhone(m.phone)}
                                      </span>
                                      <button
                                        type="button"
                                        title="Nakili Namba ya Simu"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleCopyField(
                                            `today-phone-${m.uid}`,
                                            toLocalCopyPhone(m.phone),
                                            'Namba',
                                          );
                                        }}
                                        className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 font-sans text-[10px] font-bold transition ${
                                          copiedKey === `today-phone-${m.uid}`
                                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                            : 'border-[#D5E0F0] bg-white text-slate-600 hover:border-[#155EEF]/40 hover:bg-[#EEF3FC] hover:text-[#155EEF]'
                                        }`}
                                      >
                                        {copiedKey === `today-phone-${m.uid}` ? (
                                          <Check className="size-3" aria-hidden="true" />
                                        ) : (
                                          <Copy className="size-3" aria-hidden="true" />
                                        )}
                                        <span>{copiedKey === `today-phone-${m.uid}` ? 'Copied' : 'Copy'}</span>
                                      </button>
                                    </span>
                                    <span className="font-mono font-semibold text-slate-700">
                                      Date Joined: {formatDateTime(m.createdAt)}
                                    </span>
                                    {isPaid && entry.activatedIso ? (
                                      <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-bold text-emerald-800">
                                        Date Activated: {formatDateTime(entry.activatedIso)}
                                        {!entry.activatedExact ? ' (kadirio)' : ''}
                                      </span>
                                    ) : (
                                      <span className="font-mono text-[11px] font-semibold text-amber-800">
                                        Date Activated: Haja-activate
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                                    <span className="inline-flex items-center gap-1 font-semibold text-[#155EEF]">
                                      <GitBranch className="size-3.5" aria-hidden="true" />
                                      {m.invitedByCode
                                        ? `Chini ya: @${m.invitedByCode}`
                                        : 'Mzizi (Hana Mwalikaji)'}
                                    </span>
                                    <span>Ameunga: {entry.directInviteCount}</span>
                                  </div>
                                </div>

                                <div className="grid shrink-0 grid-cols-3 gap-2.5 rounded-xl border border-[#DCE5F4] bg-white px-3 py-2 text-right">
                                  <div>
                                    <p className="text-[10px] font-semibold text-slate-500">
                                      Total Referral
                                    </p>
                                    <p className="font-mono text-xs font-bold text-[#0A192F] tabular-nums">
                                      {formatTsh(entry.totalReferralEarned)}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-[10px] font-semibold text-emerald-700">
                                      Paid / Pending
                                    </p>
                                    <p className="font-mono text-[11px] font-bold text-emerald-700 tabular-nums">
                                      {formatTsh(entry.totalPaid)}
                                      {entry.pendingReserved > 0 ? ` / ${formatTsh(entry.pendingReserved)}` : ''}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-[10px] font-semibold text-amber-800">
                                      Referral Current Balance
                                    </p>
                                    <p className="font-mono text-xs font-extrabold text-amber-700 tabular-nums">
                                      {formatTsh(entry.currentBalance)}
                                    </p>
                                  </div>
                                </div>
                              </LiveSpringCard>
                            );
                          })}
                        </div>
                      )}
                    </motion.div>
                  );
                })()}



                {activeTab === 'commissions' && (
                  <motion.div
                    key="tab-commissions"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={OS_SPRING_SOFT}
                    className="mt-4 max-h-[460px] overflow-auto pr-1"
                  >
                    {filteredCommissions.length === 0 ? (
                      <p className="py-10 text-center text-xs text-slate-500">
                        Bado hakuna kumbukumbu za kamisheni.
                      </p>
                    ) : (
                      <>
                        {(() => {
                          const q = searchQuery.trim().toLowerCase();
                          const asRecipient = q
                            ? filteredCommissions.filter(
                                (c) =>
                                  (membersByUid.get(c.recipientUid)?.username ?? '').toLowerCase() ===
                                  q.replace(/^@/, ''),
                              )
                            : filteredCommissions;
                          const sourceList = asRecipient.length > 0 ? asRecipient : filteredCommissions;
                          let sumL1 = 0;
                          let countL1 = 0;
                          let sumL2 = 0;
                          let countL2 = 0;
                          let sumL3 = 0;
                          let countL3 = 0;
                          for (const c of sourceList) {
                            if (c.level === 1) {
                              sumL1 += c.amount;
                              countL1 += 1;
                            } else if (c.level === 2) {
                              sumL2 += c.amount;
                              countL2 += 1;
                            } else {
                              sumL3 += c.amount;
                              countL3 += 1;
                            }
                          }
                          const totalSum = sumL1 + sumL2 + sumL3;
                          const labelPrefix =
                            asRecipient.length > 0 && q
                              ? `Mpokeaji @${q.replace(/^@/, '')}`
                              : q
                                ? `Matokeo "${searchQuery.trim()}"`
                                : 'Kamisheni Zote';
                          return (
                            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#DCE5F4] bg-[#F8FAFD] px-3.5 py-2.5 text-[11px]">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-slate-700">
                                <span className="font-extrabold text-[#0A192F]">{labelPrefix}:</span>
                                <span>
                                  L1: <strong className="font-mono text-[#0A192F]">{countL1}</strong> ({formatTsh(sumL1)})
                                </span>
                                <span>
                                  L2: <strong className="font-mono text-[#0A192F]">{countL2}</strong> ({formatTsh(sumL2)})
                                </span>
                                <span>
                                  L3: <strong className="font-mono text-[#0A192F]">{countL3}</strong> ({formatTsh(sumL3)})
                                </span>
                              </div>
                              <span className="font-mono text-xs font-extrabold text-emerald-700 tabular-nums">
                                Jumla: {formatTsh(totalSum)}
                              </span>
                            </div>
                          );
                        })()}
                        <table className="w-full min-w-[720px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase">
                            <th className="py-3 pr-4">Mpokeaji</th>
                            <th className="py-3 px-4">Mnunuzi</th>
                            <th className="py-3 px-4">Ngazi & Kifurushi</th>
                            <th className="py-3 px-4">Oda</th>
                            <th className="py-3 px-4">Hali</th>
                            <th className="py-3 pl-4 text-right">Kiasi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredCommissions.map((c) => {
                            const recipient = membersByUid.get(c.recipientUid);
                            return (
                              <tr key={c.id} className="hover:bg-slate-50">
                                <td className="py-3 pr-4 font-mono font-bold text-[#0A192F]">
                                  {recipient ? `@${recipient.username}` : c.recipientUid}
                                </td>
                                <td className="py-3 px-4 font-mono text-slate-700">
                                  @{c.buyerUsername}
                                </td>
                                <td className="py-3 px-4">
                                  Level {c.level} · {getPackageById(c.packageId).name}
                                </td>
                                <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                                  {c.orderId}
                                </td>
                                <td className="py-3 px-4">
                                  <span
                                    className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                                      c.status === 'claimed'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-sky-100 text-sky-900'
                                    }`}
                                  >
                                    {c.status === 'claimed' ? 'Imeingia Wallet' : 'Inasubiri'}
                                  </span>
                                </td>
                                <td className="py-3 pl-4 text-right font-mono font-bold text-emerald-700 tabular-nums">
                                  {formatTsh(c.amount)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      </>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          </>
        )}

        {/* Phone SMS Auto-Sync Bridge (Lipa Namba 61251618) */}
        <AdminTillSmsPanel
          adminToken={adminToken}
          members={members}
          isOwnerGoogleVerified={isOwnerGoogleVerified}
          actionBusyKey={actionBusyKey}
          initialSharedSms={initialSharedSms}
          onClearSharedSms={() => setInitialSharedSms('')}
          onActivateMatchedMember={(member, targetPkg, orderId) =>
            handleAdminActivateOrUpgrade(member, targetPkg, orderId)
          }
          onNotify={pushToast}
        />

        {/* Neon PostgreSQL Auto-Setup, One-Tap Sync & JSON Backup */}
        <AdminNeonPanel
          adminToken={adminToken}
          isOwnerGoogleVerified={isOwnerGoogleVerified}
          preloadedMembers={members}
          preloadedCommissions={commissions}
          preloadedWithdrawals={withdrawals}
          onModeChanged={(nextMode) => {
            setActiveBackendMode(nextMode);
            void loadAdminFirestoreData(true, true, true);
          }}
          onNotify={pushToast}
        />

        {/* Single Clean Bottom Button: Opens Full System Earnings Modal */}
        {isOwnerGoogleVerified && (
          <div className="flex justify-center pt-1">
            <OneUITabButton
              whileHover={{ y: -2, scale: 1.018 }}
              pressScale={0.935}
              swellScale={1.048}
              type="button"
              onClick={() => {
                setSystemSearchQuery('');
                setSystemPkgFilter('all');
                setSystemEarningsModalOpen(true);
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-2xl border border-[#DCE5F4] bg-white px-5 py-2.5 text-xs font-bold text-[#0A192F] shadow-xs transition-colors hover:border-emerald-400 hover:bg-emerald-50/60"
            >
              <TrendingUp className="size-4 text-emerald-700" aria-hidden="true" />
              <span>System Earnings</span>
            </OneUITabButton>
          </div>
        )}

        {/* Selcom Payment Gateway & Live IP Diagnostics */}
        <section className="grid min-w-0 max-w-full gap-5 lg:grid-cols-12">
          <div className="min-w-0 max-w-full overflow-hidden rounded-[26px] border border-[#17356B] bg-gradient-to-br from-[#040D1E] via-[#071836] to-[#0A2250] p-4 text-white shadow-xl shadow-blue-950/25 sm:p-5 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#155EEF]/30 text-sky-300 ring-1 ring-sky-400/30">
                  <Activity className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="font-display text-base font-bold leading-snug text-white">
                    Hali ya Mfumo wa Malipo (Selcom)
                  </h2>
                  <p className="text-xs leading-snug text-sky-200/85">
                    Kagua muunganisho wa API na IP whitelist moja kwa moja
                  </p>
                </div>
              </div>

              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <a
                  href="/api/selcom/relay-download"
                  download="selcom-relay.php"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#244A8D] bg-[#0C2147] px-3.5 py-2 text-xs font-bold text-sky-100 transition hover:bg-[#133166]"
                >
                  <Download className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{relayConfigured ? 'Sasisha Relay PHP' : 'Pakua Relay PHP'}</span>
                </a>

                <OneUITabButton
                  pressScale={0.93}
                  swellScale={1.048}
                  type="button"
                  disabled={diagLoading}
                  onClick={() => void handleRunSelcomDiagnostic()}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#155EEF] px-4 py-2 text-xs font-bold text-white shadow-md shadow-blue-600/30 transition-colors hover:bg-[#1D6BFF] disabled:opacity-60"
                >
                  {diagLoading ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>Kagua Selcom & IP</span>
                </OneUITabButton>
              </div>
            </div>

            <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-3">
              <LiveSpringCard jiggleIntensity="soft" className="min-w-0 rounded-2xl border border-[#1E3F7A] bg-[#0B1E42]/95 p-3.5 shadow-inner shadow-blue-950/40">
                <p className="text-[11px] font-semibold text-sky-200/85">Selcom Keys</p>
                <p className="mt-1 font-display text-sm font-bold text-white">
                  {selcomConfigured ? 'Zimewekwa' : 'Hazijawekwa'}
                </p>
                <p className="mt-0.5 break-words font-mono text-[10px] text-sky-300/90 tabular-nums">
                  API Vendor: {selcomVendor || 'TILL61234721'} · Manual: 61251618
                </p>
              </LiveSpringCard>
              <LiveSpringCard jiggleIntensity="soft" className="min-w-0 rounded-2xl border border-[#1E3F7A] bg-[#0B1E42]/95 p-3.5 shadow-inner shadow-blue-950/40">
                <p className="text-[11px] font-semibold text-sky-200/85">Relay Gateway</p>
                <p className="mt-1 font-display text-sm font-bold text-white">
                  {relayConfigured ? 'Imeunganishwa' : 'Moja kwa moja'}
                </p>
                {diagResult?.relayPingOk !== undefined && diagResult?.relayPingOk !== null && (
                  <p className="mt-0.5 break-words font-mono text-[10px] text-sky-300/90">
                    Ping: {diagResult.relayPingOk ? 'OK' : 'Haifikiki'} · SMS Relay:{' '}
                    {diagResult.relayNuntioReady ? 'Tayari' : 'Sasisha PHP'}
                  </p>
                )}
              </LiveSpringCard>
              <LiveSpringCard jiggleIntensity="soft" className="min-w-0 rounded-2xl border border-[#1E3F7A] bg-[#0B1E42]/95 p-3.5 shadow-inner shadow-blue-950/40">
                <p className="text-[11px] font-semibold text-sky-200/85">Server Egress IP</p>
                <p className="mt-1 break-words font-mono text-sm font-bold text-sky-300 tabular-nums">
                  {diagResult?.egressIp || 'Bonyeza Kagua'}
                </p>
              </LiveSpringCard>
            </div>

            {diagResult && (
              <div
                className={`mt-4 flex items-start gap-2.5 rounded-2xl border p-3.5 text-xs ${
                  diagResult.ipWhitelisted
                    ? 'border-emerald-400/40 bg-emerald-950/60 text-emerald-100'
                    : 'border-amber-400/40 bg-amber-950/50 text-amber-100'
                }`}
              >
                <Globe className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-bold">{diagResult.message}</p>
                  {diagResult.gatewayResponse && (
                    <p className="mt-1 font-mono text-[11px] opacity-85">
                      Jibu la Selcom: {diagResult.gatewayResponse}
                    </p>
                  )}
                </div>
              </div>
            )}

            <form
              onSubmit={(e) => void handleRunSelcomTestPush(e)}
              className="mt-4 flex min-w-0 max-w-full flex-col gap-2 rounded-2xl border border-[#1E3F7A] bg-[#0B1E42]/95 p-3.5 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold leading-snug text-white">Jaribu Kutuma PIN Kwenye Simu (Live Push)</p>
                <p className="text-[11px] leading-snug text-sky-200/85">
                  Hujaribu oda halisi ya TSh 1,000/= na kuonyesha kama Selcom inarusha PIN au inarudisha kosa.
                </p>
              </div>
              <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row">
                <input
                  type="tel"
                  inputMode="tel"
                  value={selcomTestPhone}
                  onChange={(e) => setSelcomTestPhone(e.target.value)}
                  placeholder="07XXXXXXXX"
                  className="min-h-10 w-full min-w-0 rounded-xl border border-[#2A539B] bg-[#050E1F] px-3 font-mono text-xs font-bold text-white outline-none placeholder:text-sky-200/50 focus:border-[#3B82F6] focus:ring-2 focus:ring-blue-500/25 sm:w-40"
                />
                <OneUITabButton
                  pressScale={0.935}
                  swellScale={1.045}
                  type="submit"
                  disabled={selcomTestLoading}
                  className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#155EEF] px-4 text-xs font-extrabold text-white shadow-md shadow-blue-600/30 transition-colors hover:bg-[#1D6BFF] disabled:opacity-60"
                >
                  {selcomTestLoading ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Phone className="size-3.5" aria-hidden="true" />
                  )}
                  <span>Jaribu PIN Push</span>
                </OneUITabButton>
              </div>
            </form>

            {(selcomTestResult || lastSelcomStatus) && (() => {
              const shown = selcomTestResult || lastSelcomStatus;
              if (!shown) return null;
              return (
                <div
                  className={`mt-3 min-w-0 max-w-full overflow-hidden rounded-2xl border px-3.5 py-3 text-xs ${
                    shown.ok
                      ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-100'
                      : 'border-rose-400/35 bg-rose-500/15 text-rose-100'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                    <span className="min-w-0 break-words">
                      {shown.ok
                        ? `PIN Push Imekubaliwa (${shown.result || 'SUCCESS'} · Code ${shown.resultcode || '000'})`
                        : `PIN Push Imekwama (${shown.step || 'checkout'}${shown.resultcode ? ` · Code ${shown.resultcode}` : ''})`}
                    </span>
                    {shown.orderId && (
                      <span className="break-all font-mono text-[11px] opacity-85">{shown.orderId}</span>
                    )}
                  </div>
                  <p className="mt-1 break-words text-[11px] leading-relaxed opacity-90">
                    {shown.error || shown.message || shown.gatewayMessage || 'Imejaribiwa.'}
                  </p>
                  {shown.paymentGatewayUrl && /^https:\/\//i.test(shown.paymentGatewayUrl) && (
                    <a
                      href={shown.paymentGatewayUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-sky-300 hover:underline"
                    >
                      <span>Link ya Selcom Checkout imetengenezwa</span>
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              );
            })()}

            {/* Dedicated Automatic USSD Push (DREAMNET STORE 1 · Till 61234721) Transaction Checker */}
            <div className="mt-4 min-w-0 max-w-full space-y-2.5 overflow-hidden rounded-2xl border border-[#1E3F7A] bg-[#0B1E42]/95 p-3.5">
              <div className="min-w-0">
                <p className="break-words text-xs font-bold leading-snug text-white">
                  Kagua Automatic (DREAMNET STORE 1 · Till 61234721)
                </p>
                <p className="mt-0.5 break-words text-[11px] leading-snug text-sky-200/85">
                  Ingiza <span className="font-mono">@username</span>, simu, <span className="font-mono">Ref</span>, au{' '}
                  <span className="font-mono">Order AC...</span> kuona hali halisi ya malipo.
                </p>
              </div>

              <form
                onSubmit={(e) => void handleRunAutoOrderLookup(e)}
                className="flex flex-col gap-2 sm:flex-row"
              >
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-sky-300/60"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={autoLookupQuery}
                    onChange={(e) => {
                      setAutoLookupQuery(e.target.value);
                      if (!e.target.value.trim()) {
                        setAutoLookupResult(null);
                        setAutoLookupError(null);
                      }
                    }}
                    placeholder="@username, simu, Ref, au Order AC..."
                    className="min-h-10 w-full rounded-xl border border-[#2A539B] bg-[#050E1F] py-2 pr-8 pl-9 font-mono text-xs text-white outline-none placeholder:text-sky-200/45 focus:border-[#3B82F6] focus:ring-2 focus:ring-blue-500/25"
                  />
                  <AnimatePresence>
                    {autoLookupQuery && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.72 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.72 }}
                        transition={OS_SPRING_CONTROL}
                        className="absolute top-1/2 right-2 -translate-y-1/2"
                      >
                        <OneUITabButton
                          pressScale={0.86}
                          swellScale={1.08}
                          type="button"
                          onClick={() => {
                            setAutoLookupQuery('');
                            setAutoLookupResult(null);
                            setAutoLookupError(null);
                          }}
                          aria-label="Futa utafutaji wa automatic"
                          className="rounded-md p-1 text-sky-300/70 transition-colors hover:bg-white/10 hover:text-white"
                        >
                          <X className="size-3.5" aria-hidden="true" />
                        </OneUITabButton>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                <OneUITabButton
                  pressScale={0.935}
                  swellScale={1.045}
                  type="submit"
                  disabled={autoLookupLoading || autoLookupQuery.trim().length < 3}
                  className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-purple-600 px-4 text-xs font-extrabold text-white shadow-md shadow-purple-900/40 transition-colors hover:bg-purple-500 disabled:opacity-50"
                >
                  {autoLookupLoading ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="size-3.5" aria-hidden="true" />
                  )}
                  <span>Kagua</span>
                </OneUITabButton>
              </form>

              <AnimatePresence mode="wait">
                {autoLookupError && (
                  <motion.div
                    key={`auto-err-${autoLookupError}`}
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.97 }}
                    transition={OS_SPRING_SOFT}
                    className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-[11px] font-semibold text-rose-100"
                  >
                    {autoLookupError}
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence mode="wait">
                {autoLookupResult && (() => {
                const v = autoLookupResult.verdict ?? {
                  kind: 'not_found' as const,
                  orderId: null,
                  ownerUsername: null,
                  packageId: null,
                  amount: null,
                  status: null,
                };
                const details = [
                  v.orderId ? `Order: ${v.orderId}` : null,
                  v.amount ? formatTsh(v.amount) : null,
                  v.packageId ? v.packageId.toUpperCase() : null,
                  v.reference ? `Ref: ${v.reference}` : null,
                  v.transId ? `TID: ${v.transId}` : null,
                  v.channel || null,
                ].filter(Boolean);
                const sharedAccounts = v.sharedPhoneAccounts ?? [];
                const cancelledAttempts = v.cancelledAttempts ?? 0;

                return (
                  <motion.div
                    key={`verdict-${autoLookupResult.query}-${v.kind}-${v.orderId || ''}-${v.missingInNeon ? 'fs' : 'ok'}`}
                    initial={{ opacity: 0, y: 12, scale: 0.965 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -8, scale: 0.97 }}
                    transition={OS_SPRING_SOFT}
                    className={`min-w-0 max-w-full rounded-xl border p-3 text-[11px] leading-relaxed ${
                      v.kind === 'activated'
                        ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                        : v.kind === 'paid_stuck'
                          ? 'border-amber-400/45 bg-amber-500/15 text-amber-100'
                          : v.kind === 'pending'
                            ? 'border-sky-400/35 bg-sky-500/15 text-sky-100'
                            : 'border-rose-400/40 bg-rose-500/15 text-rose-100'
                    }`}
                  >
                    {v.kind === 'activated' ? (
                      <>
                        <p className="break-words text-xs font-extrabold text-emerald-200">
                          IMELIPWA &amp; IMEWASHA: @{v.ownerUsername || '-'}
                        </p>
                        {v.autoActivatedNow && (
                          <p className="mt-0.5 text-[10px] font-bold text-emerald-300">
                            Imewashwa moja kwa moja sasa hivi!
                          </p>
                        )}
                        {details.length > 0 && (
                          <p className="mt-1 break-words font-mono text-[10px] text-emerald-100/90">
                            {details.join(' · ')}
                          </p>
                        )}
                        <p className="mt-1 text-[10px] font-semibold text-emerald-200/90">
                          Tayari imetumika — usiiwashe tena!
                        </p>
                      </>
                    ) : v.kind === 'paid_stuck' ? (
                      <>
                        <p className="break-words text-xs font-extrabold text-amber-200">
                          {v.missingInNeon
                            ? 'IMELIPWA — HAYUPO KWENYE NEON (IKO FIRESTORE)'
                            : 'IMELIPWA — INASUBIRI KUFUNGUKA'}
                        </p>
                        {(v.ownerUsername || details.length > 0) && (
                          <p className="mt-1 break-words font-mono text-[10px] text-amber-100/90">
                            {[v.ownerUsername ? `@${v.ownerUsername}` : null, ...details]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        <p className="mt-1 text-[10px] text-amber-100/95">
                          {v.missingInNeon
                            ? `Malipo yamethibitishwa, lakini akaunti ya @${v.ownerUsername || 'mteja'} ilihifadhiwa Firestore badala ya Neon. Bonyeza hapa chini kuivuta kwenye Neon ili ithibitishwe na kuwashwa moja kwa moja.`
                            : 'Mfumo unathibitisha na kufungua moja kwa moja; hakikisha akaunti ya mteja inalingana na oda hii.'}
                        </p>
                        {v.missingInNeon && v.ownerUsername && (
                          <OneUITabButton
                            pressScale={0.935}
                            swellScale={1.045}
                            type="button"
                            disabled={syncingMissingUser}
                            onClick={() =>
                              void handleSyncMissingUserFromFirestore(v.ownerUsername, v.orderId)
                            }
                            className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-[11px] font-extrabold text-[#0A192F] shadow-sm transition-colors hover:bg-amber-300 disabled:opacity-60"
                          >
                            {syncingMissingUser ? (
                              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <RefreshCw className="size-3.5" aria-hidden="true" />
                            )}
                            <span>
                              {syncingMissingUser
                                ? 'Inavuta & Kuthibitisha...'
                                : 'Vuta & Sawazisha kutoka Firestore'}
                            </span>
                          </OneUITabButton>
                        )}
                      </>
                    ) : v.kind === 'pending' ? (
                      <>
                        <p className="break-words text-xs font-extrabold text-sky-200">
                          INASUBIRI PIN
                        </p>
                        {(v.ownerUsername || details.length > 0) && (
                          <p className="mt-1 break-words font-mono text-[10px] text-sky-100/85">
                            {[v.ownerUsername ? `@${v.ownerUsername}` : null, ...details]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        <p className="mt-1 text-[10px] text-sky-100/90">
                          Mteja hajakamilisha kuweka PIN kwenye simu.
                        </p>
                      </>
                    ) : v.kind === 'failed' ? (
                      <>
                        <p className="break-words text-xs font-extrabold text-rose-200">
                          HAIJALIPWA / IMEGHAIRIWA
                        </p>
                        {(v.ownerUsername || details.length > 0) && (
                          <p className="mt-1 break-words font-mono text-[10px] text-rose-100/85">
                            {[v.ownerUsername ? `@${v.ownerUsername}` : null, ...details]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        <p className="mt-1 text-[10px] text-rose-100/90">
                          Hakuna malipo yaliyokamilika kwa utafutaji huu.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="break-words text-xs font-extrabold text-rose-200">
                          HAIJAPATIKANA
                        </p>
                        <p className="mt-1 break-words text-[10px] text-rose-100/90">
                          Hakuna oda ya automatic inayolingana na &ldquo;{autoLookupResult.query}&rdquo;.
                        </p>
                      </>
                    )}

                    {cancelledAttempts > 0 && (
                      <p className="mt-1.5 border-t border-white/10 pt-1.5 text-[10px] text-white/80">
                        Majaribio {cancelledAttempts} ya awali yalighairiwa, lakini malipo haya yalikamilika.
                      </p>
                    )}

                    {sharedAccounts.length > 0 && (
                      <p className="mt-1.5 border-t border-white/10 pt-1.5 break-words text-[10px] text-white/80">
                        Kumbuka: Namba hii pia ipo kwenye akaunti ya{' '}
                        {sharedAccounts
                          .map(
                            (u) =>
                              `@${u.username} (${u.activationStatus === 'active' ? 'ACTIVE' : 'BADO'})`,
                          )
                          .join(', ')}
                        .
                      </p>
                    )}
                  </motion.div>
                );
              })()}
              </AnimatePresence>
            </div>
          </div>

          {(() => {
            const isLookupFiltered = Boolean(autoLookupResult);
            type UnifiedOrderCard = {
              orderId: string;
              username: string | null;
              fullName: string | null;
              phone: string | null;
              packageId: string | null;
              amount: number;
              status: string;
              reference: string | null;
              transId: string | null;
              channel: string | null;
              createdAt: string | null;
            };

            const lookupOrders: UnifiedOrderCard[] = isLookupFiltered
              ? (() => {
                  const mapped: UnifiedOrderCard[] = (autoLookupResult?.orders ?? []).map((o) => {
                    const liveMatch =
                      autoLookupResult?.liveSelcom?.orderId &&
                      autoLookupResult.liveSelcom.orderId.toUpperCase() === o.orderId.toUpperCase()
                        ? autoLookupResult.liveSelcom
                        : null;
                    return {
                      orderId: o.orderId,
                      username: o.activatedByUsername || o.username || null,
                      fullName: o.fullName || null,
                      phone: liveMatch?.msisdn || o.msisdn || null,
                      packageId: o.packageId || null,
                      amount: liveMatch?.amount ?? o.amount ?? 0,
                      status: String(liveMatch?.paymentStatus || o.paymentStatus || '').toUpperCase(),
                      reference: liveMatch?.reference || o.reference || null,
                      transId: liveMatch?.transId || o.transId || null,
                      channel: liveMatch?.channel || o.channel || null,
                      createdAt: o.createdAt || liveMatch?.creationDate || null,
                    };
                  });

                  const liveOnly = autoLookupResult?.liveSelcom;
                  if (
                    liveOnly?.orderId &&
                    !mapped.some((m) => m.orderId.toUpperCase() === liveOnly.orderId.toUpperCase()) &&
                    (liveOnly.ok || liveOnly.paymentStatus)
                  ) {
                    mapped.unshift({
                      orderId: liveOnly.orderId,
                      username: autoLookupResult?.verdict?.ownerUsername || null,
                      fullName: null,
                      phone: liveOnly.msisdn || null,
                      packageId: autoLookupResult?.verdict?.packageId || null,
                      amount: liveOnly.amount ?? autoLookupResult?.verdict?.amount ?? 0,
                      status: String(liveOnly.paymentStatus || '').toUpperCase(),
                      reference: liveOnly.reference || null,
                      transId: liveOnly.transId || null,
                      channel: liveOnly.channel || null,
                      createdAt: liveOnly.creationDate || null,
                    });
                  }

                  return mapped;
                })()
              : [];

            const activeOrders: UnifiedOrderCard[] = isLookupFiltered
              ? lookupOrders
              : serverOrders.map((o) => ({
                  orderId: o.orderId,
                  username: o.activatedByUsername || o.username || null,
                  fullName: null,
                  phone: o.phone || null,
                  packageId: o.packageId || null,
                  amount: o.amount,
                  status: String(o.status || '').toUpperCase(),
                  reference: o.reference || null,
                  transId: o.transId || null,
                  channel: o.channel || null,
                  createdAt: o.updatedAt || null,
                }));

            const lookupOwnerUser = isLookupFiltered
              ? (() => {
                  const users = autoLookupResult?.users ?? [];
                  const targetHandle = autoLookupResult?.verdict?.ownerUsername?.toLowerCase();
                  if (targetHandle) {
                    const exact = users.find((u) => u.username.toLowerCase() === targetHandle);
                    if (exact) return exact;
                  }
                  return users.find((u) => u.matchSource === 'order_owner') || users[0] || null;
                })()
              : null;

            const lookupHeadingLabel = autoLookupResult?.verdict?.ownerUsername
              ? `@${autoLookupResult.verdict.ownerUsername}`
              : autoLookupResult?.query || '';

            const paidCount = activeOrders.filter((o) =>
              ['COMPLETED', 'PAID', 'SUCCESS'].includes(o.status),
            ).length;
            const pendingCount = activeOrders.filter((o) => o.status === 'PENDING').length;

            const visibleOrders = activeOrders
              .filter((o) => {
                if (serverOrderFilter === 'completed') {
                  return ['COMPLETED', 'PAID', 'SUCCESS'].includes(o.status);
                }
                if (serverOrderFilter === 'pending') return o.status === 'PENDING';
                return true;
              })
              .slice(0, 25);

            return (
              <div className="min-w-0 max-w-full overflow-hidden rounded-[26px] border border-[#DCE5F4] bg-white p-4 shadow-xs sm:p-5 lg:col-span-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="min-w-0 break-words font-display text-base font-bold text-[#0A192F]">
                    {isLookupFiltered
                      ? `Oda za ${lookupHeadingLabel} (${activeOrders.length})`
                      : `Oda za Seva (${activeOrders.length})`}
                  </h2>
                  {isLookupFiltered ? (
                    <OneUITabButton
                      pressScale={0.93}
                      swellScale={1.045}
                      type="button"
                      onClick={() => {
                        setAutoLookupResult(null);
                        setAutoLookupError(null);
                        setAutoLookupQuery('');
                        setServerOrderFilter('all');
                      }}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-[#0A192F] transition-colors hover:bg-slate-200"
                    >
                      <X className="size-3 shrink-0" aria-hidden="true" />
                      <span>Onyesha zote</span>
                    </OneUITabButton>
                  ) : (
                    <OneUITabButton
                      pressScale={0.93}
                      swellScale={1.045}
                      type="button"
                      onClick={() => adminToken && void fetchOverview(adminToken)}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-bold text-[#155EEF] transition-colors hover:bg-[#EEF3FC]"
                    >
                      <RefreshCw className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>Onyesha upya</span>
                    </OneUITabButton>
                  )}
                </div>

                <AnimatePresence mode="wait">
                  {lookupOwnerUser && (
                    <motion.div
                      key={`lookup-owner-${lookupOwnerUser.username}`}
                      initial={{ opacity: 0, y: 10, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.97 }}
                      transition={OS_SPRING_SOFT}
                      className="mt-2.5 min-w-0 rounded-xl border border-[#DCE5F4] bg-[#F4F8FF] px-3 py-2 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <p className="min-w-0 break-words font-bold text-[#0A192F]">
                          @{lookupOwnerUser.username}
                          {lookupOwnerUser.fullName ? (
                            <span className="font-normal text-slate-600">
                              {' '}
                              ({lookupOwnerUser.fullName})
                            </span>
                          ) : null}
                        </p>
                        <span
                          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-extrabold ${
                            lookupOwnerUser.activationStatus === 'active'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {lookupOwnerUser.activationStatus === 'active' ? 'ACTIVE' : 'BADO'}
                        </span>
                      </div>
                      <p className="mt-0.5 break-words font-mono text-[10px] text-slate-600">
                        {lookupOwnerUser.phone ? `${formatPhone(lookupOwnerUser.phone)} · ` : ''}
                        {(lookupOwnerUser.packageId || 'starter').toUpperCase()}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>

                {activeOrders.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'all', label: `Zote (${activeOrders.length})` },
                        { id: 'completed', label: `Zimelipwa (${paidCount})` },
                        { id: 'pending', label: `Zinasubiri (${pendingCount})` },
                      ] as const
                    ).map((tab) => {
                      const isActive = serverOrderFilter === tab.id;
                      return (
                        <OneUITabButton
                          key={tab.id}
                          pressScale={0.935}
                          swellScale={1.04}
                          type="button"
                          onClick={() => setServerOrderFilter(tab.id)}
                          className={`relative rounded-lg px-2.5 py-1 text-[10px] font-bold transition-colors ${
                            isActive
                              ? 'text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {isActive && (
                            <motion.span
                              layoutId="serverOrderFilterPill"
                              transition={OS_SPRING_CONTROL}
                              className="absolute inset-0 rounded-lg bg-[#155EEF] shadow-sm shadow-blue-600/25"
                            />
                          )}
                          <span className="relative z-10">{tab.label}</span>
                        </OneUITabButton>
                      );
                    })}
                  </div>
                )}

                {activeOrders.length === 0 ? (
                  <p className="mt-3 break-words text-xs leading-relaxed text-slate-500">
                    {isLookupFiltered
                      ? `Hakuna oda ya automatic iliyopatikana kwa "${autoLookupResult?.query}".`
                      : 'Hakuna oda mpya za automatic zilizopita kwenye seva tangu iwashwe. Miamala mipya ya wateja itaonekana hapa papo hapo.'}
                  </p>
                ) : visibleOrders.length === 0 ? (
                  <p className="mt-3 text-xs leading-relaxed text-slate-500">
                    Hakuna oda katika kichujio hiki.
                  </p>
                ) : (
                  <div className="mt-3 max-h-80 min-w-0 space-y-2 overflow-y-auto pr-0.5">
                    <AnimatePresence mode="popLayout">
                      {visibleOrders.map((ord, idx) => {
                        const st = ord.status;
                        const isPaid = ['COMPLETED', 'PAID', 'SUCCESS'].includes(st);
                        const isPending = st === 'PENDING';
                        const isCancelled = ['CANCELLED', 'USERCANCELLED', 'ABORTED'].includes(st);
                        const statusLabel = isPaid
                          ? 'IMELIPWA'
                          : isPending
                            ? 'INASUBIRI'
                            : isCancelled
                              ? 'IMEGHAIRIWA'
                              : 'IMEFELI';
                        const formattedTime = (() => {
                          if (!ord.createdAt) return null;
                          const d = new Date(ord.createdAt);
                          if (Number.isNaN(d.getTime())) return null;
                          return d.toLocaleString('sw-TZ', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          });
                        })();
                        const extraDetails = [
                          ord.packageId ? ord.packageId.toUpperCase() : null,
                          ord.reference ? `Ref: ${ord.reference}` : null,
                          ord.transId ? `TID: ${ord.transId}` : null,
                          ord.channel || null,
                          formattedTime,
                        ].filter(Boolean);

                        return (
                          <motion.div
                            key={ord.orderId}
                            layout
                            initial={{ opacity: 0, y: 10, scale: 0.975 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.96 }}
                            transition={{
                              ...OS_SPRING_SOFT,
                              delay: Math.min(idx * 0.022, 0.14),
                            }}
                            whileTap={{ scale: 0.985 }}
                            className="min-w-0 space-y-1.5 rounded-xl bg-[#F8FAFD] px-3 py-2.5 text-xs ring-1 ring-slate-200/70"
                          >
                            <div className="flex min-w-0 items-center justify-between gap-2">
                              <p className="min-w-0 flex-1 truncate text-[11px] font-bold text-[#0A192F]">
                                {ord.username ? `@${ord.username}` : ord.orderId}
                                {ord.fullName ? (
                                  <span className="font-normal text-slate-500"> ({ord.fullName})</span>
                                ) : null}
                              </p>
                              <p className="shrink-0 font-mono text-[11px] font-extrabold text-[#0A192F] tabular-nums">
                                {formatTsh(ord.amount)}
                              </p>
                            </div>
                            <div className="flex min-w-0 items-center justify-between gap-2">
                              <p className="min-w-0 flex-1 truncate font-mono text-[10px] text-slate-500">
                                {ord.orderId}
                                {ord.phone ? ` · ${formatPhone(ord.phone)}` : ''}
                              </p>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[9px] font-extrabold ${
                                    isPaid
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : isPending
                                        ? 'bg-sky-100 text-[#155EEF]'
                                        : 'bg-rose-100 text-rose-700'
                                  }`}
                                >
                                  {statusLabel}
                                </span>
                                <OneUITabButton
                                  pressScale={0.91}
                                  swellScale={1.06}
                                  type="button"
                                  onClick={() => void handleRunAutoOrderLookup(undefined, ord.orderId)}
                                  className="rounded-lg bg-purple-100 px-2.5 py-1 text-[10px] font-bold text-purple-800 transition-colors hover:bg-purple-200"
                                >
                                  Kagua
                                </OneUITabButton>
                              </div>
                            </div>
                            {isLookupFiltered && extraDetails.length > 0 && (
                              <p className="break-words border-t border-slate-200/70 pt-1 font-mono text-[10px] text-slate-500">
                                {extraDetails.join(' · ')}
                              </p>
                            )}
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            );
          })()}
        </section>

        {/* Nuntio Africa Bulk SMS Diagnostics & Test Panel (Sender: NEXTWAVETZ) */}
        <section className="rounded-[26px] border border-[#DCE5F4] bg-white p-5 shadow-xs">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-extrabold text-[#0A192F]">
                  SMS za Karibu (Nuntio Africa)
                </h2>
                <span
                  className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                    nuntioConfigured
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {nuntioConfigured ? 'API Key Iko Tayari' : 'API Key Haijawekwa'}
                </span>
                <span className="rounded-lg bg-[#EEF3FC] px-2 py-0.5 font-mono text-[11px] font-bold text-[#155EEF]">
                  Sender: {nuntioSenderId}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Hutuma SMS mara moja mwanachama akimaliza kujisajili. Jaribu hapa chini kutuma kwa
                namba yako kuona kama Nuntio inaruhusu au kama salio/sender inahitaji marekebisho.
              </p>
            </div>

            <form
              onSubmit={(e) => void handleRunNuntioTest(e)}
              className="flex w-full flex-col gap-2 sm:flex-row lg:w-auto"
            >
              <input
                type="tel"
                inputMode="tel"
                value={nuntioTestPhone}
                onChange={(e) => setNuntioTestPhone(e.target.value)}
                placeholder="Weka namba (mfano 0712345678)"
                className="min-h-10 w-full rounded-xl border border-[#D5E0F0] bg-[#F8FAFD] px-3.5 font-mono text-xs font-semibold text-[#0A192F] outline-none focus:border-[#155EEF] sm:w-60"
              />
              <OneUITabButton
                pressScale={0.935}
                swellScale={1.045}
                type="submit"
                disabled={nuntioTestLoading}
                className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#0A1931] px-4 text-xs font-bold text-white transition-colors hover:bg-[#155EEF] disabled:opacity-60"
              >
                {nuntioTestLoading ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="size-3.5" aria-hidden="true" />
                )}
                <span>Tuma SMS ya Jaribio</span>
              </OneUITabButton>
            </form>
          </div>

          {(nuntioTestResult || lastNuntioStatus) && (() => {
            const shown = nuntioTestResult || lastNuntioStatus;
            if (!shown) return null;
            return (
              <div
                className={`mt-3 rounded-2xl border px-4 py-3 text-xs ${
                  shown.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    : 'border-rose-200 bg-rose-50 text-rose-950'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                  <span>
                    {shown.ok
                      ? `Imefanikiwa (${shown.status || 'sent'}) · Sender: ${shown.senderId || nuntioSenderId}${shown.messageId ? ` · ID #${shown.messageId}` : ''}`
                      : `Imeshindwa kutuma (${shown.error || 'Hitilafu'})`}
                  </span>
                  {shown.phoneMasked && (
                    <span className="font-mono text-[11px] opacity-80">{shown.phoneMasked}</span>
                  )}
                </div>
                {shown.senderWarning && (
                  <p className="mt-1 text-[11px] font-semibold text-amber-800">
                    {shown.senderWarning}
                  </p>
                )}
                {shown.approvedSenders && shown.approvedSenders.length > 0 && (
                  <p className="mt-1 font-mono text-[11px] opacity-80">
                    Senders zilizokubaliwa: {shown.approvedSenders.join(', ')}
                  </p>
                )}
                {!shown.ok && (shown.needsRelayUpdate || shown.isWafBlock || shown.httpStatus === 403) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <a
                      href="/api/selcom/relay-download"
                      download="selcom-relay.php"
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1 text-[11px] font-bold text-rose-900 transition hover:bg-rose-100"
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      <span>Pakua selcom-relay.php Mpya</span>
                    </a>
                  </div>
                )}
              </div>
            );
          })()}
        </section>
      </main>

      {/* Compact Quick-Open Modal for Referral Users Balances */}
      <AnimatePresence>
        {referralModalOpen && (
          <motion.div
            key="referral-balances-modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setReferralModalOpen(false)}
            className="fixed inset-0 z-50 flex items-end justify-center bg-[#040B1A]/75 p-2 sm:items-center sm:p-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="referral-balances-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.97 }}
              transition={OS_SPRING_SOFT}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-[28px] border border-[#DCE5F4] bg-white text-[#0A192F] shadow-2xl"
            >
              <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <div>
                  <p className="text-[11px] font-bold text-[#155EEF] uppercase">
                    Brief ya Mapato ya Referral (Bila Video)
                  </p>
                  <h2
                    id="referral-balances-modal-title"
                    className="font-display text-lg font-extrabold text-[#0A192F]"
                  >
                    User Balances (Referral)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setReferralModalOpen(false)}
                  aria-label="Funga"
                  className="grid size-10 place-items-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-slate-200 hover:text-[#0A192F]"
                >
                  <X className="size-4" />
                </button>
              </header>

              <div className="flex-1 space-y-4 overflow-y-auto p-5">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-[#DCE5F4] bg-[#F8FAFD] p-3.5">
                    <p className="text-[11px] font-semibold text-slate-500">
                      Total Referral Commissions
                    </p>
                    <p className="mt-1 font-mono text-xl font-extrabold text-[#0A192F] tabular-nums">
                      {formatTsh(referralBalanceData.totalReferralCommissions)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Jumla ya kamisheni zote
                    </p>
                  </LiveSpringCard>

                  <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                    <p className="text-[11px] font-semibold text-emerald-800">
                      Total Paid (Zilizolipwa)
                    </p>
                    <p className="mt-1 font-mono text-xl font-extrabold text-emerald-700 tabular-nums">
                      {formatTsh(referralBalanceData.totalPaid)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-emerald-800/80">
                      Waliolipwa: {referralBalanceData.paidCount}
                    </p>
                  </LiveSpringCard>

                  <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
                    <p className="text-[11px] font-semibold text-amber-900">
                      Referral Current Balance
                    </p>
                    <p className="mt-1 font-mono text-xl font-extrabold text-amber-800 tabular-nums">
                      {formatTsh(referralBalanceData.totalCurrentBalance)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-amber-900/80">
                      Baada ya Paid &amp; Pending · Pending: {formatTsh(referralBalanceData.totalPendingRequested)}
                    </p>
                  </LiveSpringCard>

                  <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5">
                    <p className="text-[11px] font-semibold text-sky-900">
                      Waliounganisha Referral
                    </p>
                    <p className="mt-1 font-mono text-xl font-extrabold text-sky-900 tabular-nums">
                      {referralBalanceData.invitersCount} Waalikaji
                    </p>
                    <p className="mt-0.5 text-[11px] text-sky-900/80">
                      Timu: {referralBalanceData.invitedMembersTotal} ({referralBalanceData.invitedActiveCount}{' '}
                      Active)
                    </p>
                  </LiveSpringCard>
                </div>

                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        {
                          id: 'earners',
                          label: `Wenye Kamisheni (${referralBalanceData.earnersCount})`,
                        },
                        {
                          id: 'owed',
                          label: `Referral Balances (${referralBalanceData.owedCount})`,
                        },
                        {
                          id: 'paid',
                          label: `Waliolipwa (${referralBalanceData.paidCount})`,
                        },
                        {
                          id: 'all',
                          label: `Wote (${referralBalanceData.rows.length})`,
                        },
                      ] as const
                    ).map((f) => (
                      <OneUITabButton
                        key={f.id}
                        hapticMs={6}
                        pressScale={0.925}
                        swellScale={1.052}
                        type="button"
                        onClick={() => setReferralFilter(f.id)}
                        className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                          referralFilter === f.id
                            ? 'bg-[#0A1931] text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {f.label}
                      </OneUITabButton>
                    ))}
                  </div>

                  <div className="relative w-full sm:w-56">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={referralSearchQuery}
                      onChange={(e) => setReferralSearchQuery(e.target.value)}
                      placeholder="Tafuta username au simu..."
                      className="min-h-9 w-full rounded-xl border border-[#D5E0F0] bg-[#F8FAFD] pl-8 pr-3 text-xs font-medium text-[#0A192F] outline-none focus:border-[#155EEF] focus:bg-white"
                    />
                  </div>
                </div>

                {(() => {
                  const modalRows = filterReferralRows(referralSearchQuery);
                  if (modalRows.length === 0) {
                    return (
                      <p className="py-8 text-center text-xs text-slate-500">
                        Hakuna mwanachama wa referral aliyepatikana.
                      </p>
                    );
                  }
                  return (
                    <div className="space-y-2.5">
                      {modalRows.map((row) => (
                        <div
                          key={row.member.uid}
                          className="space-y-2.5 rounded-2xl border border-[#E4EAF3] bg-[#F8FAFD] p-3.5"
                        >
                          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-extrabold text-[#0A192F]">
                                @{row.member.username}
                              </span>
                              <span className="text-xs font-semibold text-slate-600">
                                ({row.member.fullName})
                              </span>
                              <span className="rounded-lg bg-[#EEF3FC] px-2 py-0.5 text-[11px] font-bold text-[#155EEF]">
                                L1: {row.directInviteCount} ({row.activeDirectCount} Active)
                              </span>
                              {row.teamInviteCount > row.directInviteCount && (
                                <span className="rounded-lg bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                                  Timu L1–L3: {row.teamInviteCount} ({row.teamActiveCount} Active)
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600">
                              <span className="font-mono">{formatPhone(row.member.phone)}</span>
                              {' · '}
                              <span className="font-mono text-[11px]">
                                Amejoin: {formatDateTime(row.member.createdAt)}
                              </span>
                              {' · '}
                              <button
                                type="button"
                                onClick={() => {
                                  setReferralModalOpen(false);
                                  setSearchQuery(row.member.username);
                                  setActiveTab('commissions');
                                }}
                                className="font-bold text-[#155EEF] hover:underline"
                              >
                                Miamala: {row.commissionTxCount} · Angalia chanzo →
                              </button>
                              {row.pendingPayableSum > 0 && (
                                <>
                                  {' · '}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReferralModalOpen(false);
                                      setWithdrawalFilter('pending');
                                      setActiveTab('withdrawals');
                                    }}
                                    className="font-bold text-amber-700 hover:underline"
                                  >
                                    Ana ombi Pending: {formatTsh(row.pendingPayableSum)} →
                                  </button>
                                </>
                              )}
                            </p>
                          </div>

                          <div className="grid shrink-0 grid-cols-2 gap-2.5 rounded-xl border border-[#DCE5F4] bg-white px-3 py-2 text-right sm:grid-cols-4">
                            <div>
                              <p className="text-[10px] font-semibold text-slate-500">
                                Total Referral
                              </p>
                              <p className="font-mono text-xs font-bold text-[#0A192F] tabular-nums">
                                {formatTsh(row.totalReferralEarned)}
                              </p>
                              {commissions.length > 0 && row.ledgerSum > 0 && row.ledgerSum !== row.totalReferralEarned && (
                                <p className="font-mono text-[10px] text-slate-400">
                                  Ledger: {formatTsh(row.ledgerSum)}
                                </p>
                              )}
                            </div>
                            <div>
                              <p className="text-[10px] font-semibold text-emerald-700">
                                Total Paid
                              </p>
                              <p className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                                {formatTsh(row.totalPaid)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] font-semibold text-sky-700">
                                Pending
                              </p>
                              <p className="font-mono text-xs font-bold text-sky-700 tabular-nums">
                                {formatTsh(row.pendingReserved)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] font-semibold text-amber-800">
                                Referral Current Balance
                              </p>
                              <p className="font-mono text-xs font-extrabold text-amber-700 tabular-nums">
                                {formatTsh(row.currentBalance)}
                              </p>
                            </div>
                          </div>
                          </div>

                          {/* Level 1 / Level 2 / Level 3 Exact Earnings Breakdown */}
                          <div className="rounded-xl border border-[#DCE5F4] bg-white p-2.5">
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              {(
                                [
                                  { label: 'Level 1 (Moja kwa moja)', data: row.l1 },
                                  { label: 'Level 2 (Timu ya 2)', data: row.l2 },
                                  { label: 'Level 3 (Timu ya 3)', data: row.l3 },
                                ] as const
                              ).map(({ label, data }) => {
                                const pkgParts = [
                                  data.starterActive > 0 ? `S:${data.starterActive}` : '',
                                  data.proActive > 0 ? `P:${data.proActive}` : '',
                                  data.vipActive > 0 ? `V:${data.vipActive}` : '',
                                ].filter(Boolean);
                                const diffLv = data.ledgerTsh - data.expectedTsh;
                                return (
                                  <div
                                    key={label}
                                    className="rounded-lg border border-slate-200/80 bg-[#F8FAFD] px-2.5 py-2"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[10px] font-bold text-slate-600">
                                        {label}
                                      </span>
                                      <span className="text-[10px] font-semibold text-slate-500">
                                        {data.active}/{data.total} Active
                                      </span>
                                    </div>
                                    <p className="mt-0.5 font-mono text-xs font-extrabold text-[#0A192F] tabular-nums">
                                      {formatTsh(data.expectedTsh)}
                                    </p>
                                    {pkgParts.length > 0 && (
                                      <p className="text-[10px] text-slate-500">
                                        {pkgParts.join(' · ')}
                                      </p>
                                    )}
                                    {(data.ledgerCount > 0 || (commissions.length > 0 && diffLv !== 0)) && (
                                      <p
                                        className={`mt-0.5 font-mono text-[10px] ${
                                          diffLv === 0
                                            ? 'text-emerald-700'
                                            : 'font-semibold text-amber-800'
                                        }`}
                                      >
                                        Ledger: {formatTsh(data.ledgerTsh)} ({data.ledgerCount})
                                      </p>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-1.5 text-[10px]">
                              <span className="font-mono font-bold text-[#0A192F]">
                                Jumla ya Timu (L1+L2+L3): {formatTsh(row.expectedTeamTotal)}
                              </span>
                              <div className="flex flex-wrap items-center gap-2 font-mono">
                                {row.totalReferralEarned !== row.expectedTeamTotal && (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">
                                    Akaunti vs Timu:{' '}
                                    {row.totalReferralEarned - row.expectedTeamTotal > 0 ? '+' : ''}
                                    {formatTsh(row.totalReferralEarned - row.expectedTeamTotal)}
                                  </span>
                                )}
                                {commissions.length > 0 &&
                                  row.ledgerSum !== row.expectedTeamTotal && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700">
                                      Ledger vs Timu:{' '}
                                      {row.ledgerSum - row.expectedTeamTotal > 0 ? '+' : ''}
                                      {formatTsh(row.ledgerSum - row.expectedTeamTotal)}
                                    </span>
                                  )}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Dedicated Modal for All System Earnings Details */}
      <AnimatePresence>
        {systemEarningsModalOpen && (() => {
          const filteredActiveMembers = systemEarningsData.activeMemberRows.filter((item) => {
            if (systemPkgFilter !== 'all' && item.member.packageId !== systemPkgFilter) {
              return false;
            }
            return matchesMemberQuery(item.member, systemSearchQuery);
          });

          return (
            <motion.div
              key="system-earnings-modal-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSystemEarningsModalOpen(false)}
              className="fixed inset-0 z-50 flex items-end justify-center bg-[#040B1A]/75 p-2 sm:items-center sm:p-5"
              role="dialog"
              aria-modal="true"
              aria-labelledby="system-earnings-modal-title"
            >
              <motion.div
                initial={{ opacity: 0, y: 18, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 14, scale: 0.97 }}
                transition={OS_SPRING_SOFT}
                onClick={(e) => e.stopPropagation()}
                className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-[28px] border border-[#DCE5F4] bg-white text-[#0A192F] shadow-2xl"
              >
                <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                  <div>
                    <p className="text-[11px] font-bold text-emerald-700 uppercase">
                      Mapato ya Mfumo (Baada ya Malipo ya L1–L3)
                    </p>
                    <h2
                      id="system-earnings-modal-title"
                      className="font-display text-lg font-extrabold text-[#0A192F]"
                    >
                      System Earnings
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSystemEarningsModalOpen(false)}
                    aria-label="Funga"
                    className="grid size-10 place-items-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-slate-200 hover:text-[#0A192F]"
                  >
                    <X className="size-4" />
                  </button>
                </header>

                <div className="flex-1 space-y-4 overflow-y-auto p-5">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                      <p className="text-[11px] font-semibold text-emerald-800">
                        Total System Earnings
                      </p>
                      <p className="mt-1 font-mono text-xl font-extrabold text-emerald-700 tabular-nums">
                        {formatTsh(systemEarningsData.totalSystemEarnings)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-emerald-800/80">
                        Kutoka {systemEarningsData.activeCount} Active
                      </p>
                    </LiveSpringCard>

                    <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-[#DCE5F4] bg-[#F8FAFD] p-3.5">
                      <p className="text-[11px] font-semibold text-slate-500">
                        Jumla ya Mauzo (Packages)
                      </p>
                      <p className="mt-1 font-mono text-xl font-extrabold text-[#0A192F] tabular-nums">
                        {formatTsh(stats.totalPackageRevenue)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        L1–L3 Pool: {formatTsh(systemEarningsData.totalCommissionPool)}
                      </p>
                    </LiveSpringCard>

                    <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-emerald-200 bg-white p-3.5">
                      <p className="text-[11px] font-semibold text-slate-500">
                        System Earnings Leo
                      </p>
                      <p className="mt-1 font-mono text-xl font-extrabold text-emerald-700 tabular-nums">
                        {formatTsh(systemEarningsData.todaySystemEarnings)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Waliolipa leo: {todayActiveData.activatedTodayCount} (Wapya:{' '}
                        {todayActiveData.joinedTodayPaidCount} · Wa zamani:{' '}
                        {todayActiveData.activatedTodayFromOldCount})
                      </p>
                    </LiveSpringCard>

                    <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5">
                      <p className="text-[11px] font-semibold text-sky-900">
                        Salio Halisi Kwenye Mfumo
                      </p>
                      <p className="mt-1 font-mono text-xl font-extrabold text-sky-900 tabular-nums">
                        {formatTsh(systemEarningsData.actualNetAfterCommissions)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-sky-900/80">
                        Mauzo minus kamisheni ({formatTsh(referralBalanceData.totalReferralCommissions)})
                      </p>
                    </LiveSpringCard>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
                      <p className="text-[11px] font-semibold text-amber-900">
                        Transaction Fees (Approved)
                      </p>
                      <p className="mt-1 font-mono text-lg font-extrabold text-amber-900 tabular-nums">
                        {formatTsh(stats.totalApprovedFees)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-amber-900/80">
                        Makato ya Toa Pesa zilizoidhinishwa
                      </p>
                    </LiveSpringCard>

                    <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-[#DCE5F4] bg-[#F8FAFD] p-3.5">
                      <p className="text-[11px] font-semibold text-slate-500">
                        Transaction Fees (Pending)
                      </p>
                      <p className="mt-1 font-mono text-lg font-extrabold text-[#0A192F] tabular-nums">
                        {formatTsh(stats.pendingPayableFees)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Kutoka maombi {stats.pendingWithdrawCount} halali yanayosubiri
                      </p>
                    </LiveSpringCard>

                    <LiveSpringCard jiggleIntensity="soft" className="rounded-2xl border border-emerald-300 bg-emerald-50 p-3.5">
                      <p className="text-[11px] font-semibold text-emerald-900">
                        Mapato Yote (Packages + Fees)
                      </p>
                      <p className="mt-1 font-mono text-lg font-extrabold text-emerald-700 tabular-nums">
                        {formatTsh(systemEarningsData.totalSystemEarnings + stats.totalApprovedFees)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-emerald-900/80">
                        Packages + Transaction Fees zilizothibitishwa
                      </p>
                    </LiveSpringCard>
                  </div>

                  <div className="grid gap-3 md:grid-cols-3">
                    {systemEarningsData.tiers.map((tier) => (
                      <LiveSpringCard
                        key={tier.pkgId}
                        jiggleIntensity="soft"
                        className="rounded-2xl border border-[#DCE5F4] bg-[#F8FAFD] p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-xs font-extrabold text-[#0A192F]">
                            {tier.name} ({formatTsh(tier.priceTsh)})
                          </span>
                          <span className="rounded-lg bg-[#EEF3FC] px-2 py-0.5 font-mono text-[11px] font-bold text-[#155EEF]">
                            {tier.activeCount} Active
                          </span>
                        </div>
                        <div className="mt-2.5 space-y-1 text-xs text-slate-600">
                          <div className="flex items-center justify-between">
                            <span>L1 + L2 + L3:</span>
                            <span className="font-mono font-semibold text-slate-800">
                              {formatTsh(tier.commissionPoolPerMember)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span>System / Mtu:</span>
                            <span className="font-mono font-bold text-emerald-700">
                              {formatTsh(tier.systemEarningPerMember)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between border-t border-slate-200 pt-1">
                            <span className="font-bold text-[#0A192F]">Jumla:</span>
                            <span className="font-mono font-extrabold text-emerald-700 tabular-nums">
                              {formatTsh(tier.totalSystemEarning)}
                            </span>
                          </div>
                        </div>
                      </LiveSpringCard>
                    ))}
                  </div>

                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'all', label: `Active Wote (${systemEarningsData.activeCount})` },
                          ...systemEarningsData.tiers.map((t) => ({
                            id: t.pkgId,
                            label: `${t.priceTsh / 1000}k (${t.activeCount})`,
                          })),
                        ] as const
                      ).map((f) => (
                        <OneUITabButton
                          key={f.id}
                          hapticMs={6}
                          pressScale={0.925}
                          swellScale={1.052}
                          type="button"
                          onClick={() => setSystemPkgFilter(f.id)}
                          className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                            systemPkgFilter === f.id
                              ? 'bg-[#0A1931] text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {f.label}
                        </OneUITabButton>
                      ))}
                    </div>

                    <div className="relative w-full sm:w-56">
                      <Search
                        className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={systemSearchQuery}
                        onChange={(e) => setSystemSearchQuery(e.target.value)}
                        placeholder="Tafuta username au simu..."
                        className="min-h-9 w-full rounded-xl border border-[#D5E0F0] bg-[#F8FAFD] pl-8 pr-3 text-xs font-medium text-[#0A192F] outline-none focus:border-[#155EEF] focus:bg-white"
                      />
                    </div>
                  </div>

                  {filteredActiveMembers.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-500">
                      Hakuna akaunti iliyothibitishwa (Active) kwenye kundi hili.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {filteredActiveMembers.map((item) => (
                        <div
                          key={item.member.uid}
                          className="flex flex-col justify-between gap-2 rounded-2xl border border-[#E4EAF3] bg-[#F8FAFD] px-3.5 py-2.5 sm:flex-row sm:items-center"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-extrabold text-[#0A192F]">
                                @{item.member.username}
                              </span>
                              <span className="text-xs text-slate-600">
                                ({item.member.fullName})
                              </span>
                              <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                {getPackageById(item.member.packageId).name} ({formatTsh(item.priceTsh)})
                              </span>
                            </div>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                              {formatPhone(item.member.phone)} · Amejoin: {formatDateTime(item.member.createdAt)} · L1–L3: {formatTsh(item.commissionPool)}
                            </p>
                          </div>

                          <span className="shrink-0 font-mono text-xs font-extrabold text-emerald-700 tabular-nums">
                            +{formatTsh(item.systemEarning)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Safety Confirmation Popup Before Activating, Deactivating, Upgrading, Downgrading, or Approving Payout */}
      <AnimatePresence>
        {pendingConfirm && (() => {
          const isBusy =
            pendingConfirm.kind === 'package'
              ? actionBusyKey === `member-${pendingConfirm.member.uid}-${pendingConfirm.targetPkg}`
              : pendingConfirm.kind === 'deactivate'
                ? actionBusyKey === `deactivate-${pendingConfirm.member.uid}`
                : pendingConfirm.kind === 'video_access'
                  ? actionBusyKey === `video-access-${pendingConfirm.member.uid}`
                  : pendingConfirm.kind === 'clawback_commissions'
                    ? actionBusyKey === `clawback-${pendingConfirm.member.uid}`
                    : pendingConfirm.kind === 'reconcile_commission'
                      ? actionBusyKey === `reconcile-${pendingConfirm.member.uid}`
                      : pendingConfirm.kind === 'cancel_withdrawal'
                        ? actionBusyKey === `wd-cancel-${pendingConfirm.row.id}`
                        : actionBusyKey === `wd-${pendingConfirm.row.id}`;

          let title = '';
          let subtitle = '';
          let confirmLabel = '';
          let isWarningTone = false;

          if (pendingConfirm.kind === 'package') {
            const { member, targetPkg } = pendingConfirm;
            const pkgInfo = getPackageById(targetPkg);
            const kLabel = `${pkgInfo.priceTsh / 1000}k`;
            const isAlreadyActive = member.activationStatus === 'active';
            const isDowngrade =
              isAlreadyActive && PACKAGE_RANK[targetPkg] < PACKAGE_RANK[member.packageId];
            isWarningTone = isDowngrade;

            title = !isAlreadyActive
              ? `Unawasha Akaunti (${kLabel})?`
              : isDowngrade
                ? `Unashusha Daraja (${kLabel})?`
                : `Unapandisha Daraja (${kLabel})?`;
            subtitle = !isAlreadyActive
              ? `Thibitisha kuwa unawasha akaunti ya @${member.username} (${member.fullName}, ${formatPhone(member.phone)}) kwenye ${pkgInfo.name} (${formatTsh(pkgInfo.priceTsh)}).`
              : isDowngrade
                ? `Thibitisha kushusha daraja la @${member.username} (${member.fullName}) kwenda ${pkgInfo.name} (${formatTsh(pkgInfo.priceTsh)}).`
                : `Thibitisha kupandisha daraja la @${member.username} (${member.fullName}) kwenda ${pkgInfo.name} (${formatTsh(pkgInfo.priceTsh)}).`;
            confirmLabel = !isAlreadyActive
              ? `Ndiyo, Washa (${kLabel})`
              : isDowngrade
                ? `Ndiyo, Shusha (${kLabel})`
                : `Ndiyo, Pandisha (${kLabel})`;
          } else if (pendingConfirm.kind === 'deactivate') {
            const { member } = pendingConfirm;
            const buyerComm = commissionsByBuyerUid.get(member.uid);
            isWarningTone = true;
            title = `Unazima Akaunti (@${member.username})?`;
            subtitle =
              buyerComm && buyerComm.count > 0
                ? `Akaunti ya @${member.username} (${member.fullName}) itazimwa NA kamisheni zote ${buyerComm.count} (${formatTsh(buyerComm.total)}) zilizotokana naye zitafutwa na kukatwa moja kwa moja kwenye salio la viongozi wake wote (Level 1, 2 na 3).`
                : `Thibitisha kuwa unazima (deactivate) akaunti ya @${member.username} (${member.fullName}, ${formatPhone(member.phone)}). Kamisheni zote za L1–L3 zilizotokana naye (kama zipo) zitakatwa moja kwa moja kwa viongozi wake.`;
            confirmLabel = 'Ndiyo, Zima & Kata Kamisheni';
          } else if (pendingConfirm.kind === 'clawback_commissions') {
            const { member } = pendingConfirm;
            const buyerComm = commissionsByBuyerUid.get(member.uid);
            isWarningTone = true;
            title = `Kata Kamisheni Zote za @${member.username}?`;
            subtitle = `Kamisheni ${buyerComm?.count ?? 0} (${formatTsh(buyerComm?.total ?? 0)}) zilizolipwa kwa viongozi wa Level 1, 2 na 3 kutokana na akaunti ya @${member.username} zitafutwa na kukatwa moja kwa moja kwenye balance, profit na commissionEarned zao.`;
            confirmLabel = 'Ndiyo, Kata Kamisheni Zote';
          } else if (pendingConfirm.kind === 'reconcile_commission') {
            const { member, beforeAmount, targetAmount, source } = pendingConfirm;
            const delta = targetAmount - beforeAmount;
            isWarningTone = delta < 0;
            title = `Sawazisha Kamisheni ya @${member.username}?`;
            subtitle = `Kamisheni ya akaunti itabadilishwa kutoka ${formatTsh(beforeAmount)} kwenda ${formatTsh(targetAmount)} (${delta >= 0 ? '+' : ''}${formatTsh(delta)}) kulingana na ${
              source === 'ledger' ? 'jumla ya miamala halisi ya ledger' : 'jumla ya timu iliyo active (L1–L3)'
            }. Historia ya withdrawals na mapato ya video haitaguswa.`;
            confirmLabel = `Ndiyo, Sawazisha → ${formatTsh(targetAmount)}`;
          } else if (pendingConfirm.kind === 'video_access') {
            const { member, allow } = pendingConfirm;
            isWarningTone = !allow;
            title = allow
              ? `Unampa @${member.username} Special Video Access?`
              : `Unazima Special Video Access (@${member.username})?`;
            subtitle = allow
              ? `Akaunti hii pekee (@${member.username}, ${formatPhone(member.phone)}) itaruhusiwa kutoa salio la video ili uone makato ya Transaction Fees na risiti yake, bila kuchanganya hesabu kwenye Total Paid za Referral.`
              : `Thibitisha kuzima ruhusa maalum ya kutoa salio la video kwa @${member.username}.`;
            confirmLabel = allow ? 'Ndiyo, Ruhusu Video' : 'Ndiyo, Zima Ruhusa';
          } else if (pendingConfirm.kind === 'cancel_withdrawal') {
            const { row } = pendingConfirm;
            const owner = membersByUid.get(row.userId);
            isWarningTone = true;
            title = `Ghairi Ombi #${row.id} na Urudishe ${formatTsh(row.amount)}?`;
            subtitle = `Ombi hili la ${
              owner ? `@${owner.username} (${owner.fullName})` : row.userId
            } litabadilishwa kuwa Imeghairiwa (Cancelled), na salio lote la ${formatTsh(row.amount)} (pamoja na makato ya ${formatTsh(row.fee)}) litarudishwa mara moja kwenye balance yake ili aweze kuanzisha upya ombi halali.`;
            confirmLabel = `Ndiyo, Ghairi & Rudisha ${formatTsh(row.amount)}`;
          } else {
            const { row } = pendingConfirm;
            const owner = membersByUid.get(row.userId);
            title = `Thibitisha Malipo (Lipa ${formatTsh(row.netAmount)})?`;
            subtitle = `Unakubali ombi #${row.id} kwa ${
              owner ? `@${owner.username} (${owner.fullName})` : row.userId
            } (${formatPhone(row.phone)})? Kiasi cha kumtumia mteja (Net): ${formatTsh(row.netAmount)} · Transaction Fee (kutoka salio lake): +${formatTsh(row.fee)} · Jumla iliyokatwa kwenye salio (itabaki imepungua): ${formatTsh(row.amount)}.`;
            confirmLabel = `Ndiyo, Lipa ${formatTsh(row.netAmount)}`;
          }

          const handleConfirmYes = async () => {
            if (isBusy) return;
            if (pendingConfirm.kind === 'package') {
              await handleAdminActivateOrUpgrade(pendingConfirm.member, pendingConfirm.targetPkg);
            } else if (pendingConfirm.kind === 'deactivate') {
              await handleAdminDeactivate(pendingConfirm.member);
            } else if (pendingConfirm.kind === 'clawback_commissions') {
              await handleClawbackMemberCommissions(pendingConfirm.member);
            } else if (pendingConfirm.kind === 'reconcile_commission') {
              await handleReconcileMemberCommission(pendingConfirm.member, pendingConfirm.source);
            } else if (pendingConfirm.kind === 'video_access') {
              await handleAdminToggleVideoAccess(pendingConfirm.member, pendingConfirm.allow);
            } else if (pendingConfirm.kind === 'cancel_withdrawal') {
              await handleCancelWithdrawal(pendingConfirm.row);
            } else {
              await handleApproveWithdrawal(pendingConfirm.row);
            }
            setPendingConfirm(null);
          };

          return (
            <motion.div
              key="admin-action-confirm-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                if (!isBusy) setPendingConfirm(null);
              }}
              className="fixed inset-0 z-[60] flex items-center justify-center bg-[#040B1A]/75 p-4"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="admin-confirm-title"
            >
              <motion.div
                initial={{ opacity: 0, y: 14, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.96 }}
                transition={OS_SPRING_SOFT}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md overflow-hidden rounded-[26px] border border-[#DCE5F4] bg-white p-5 text-[#0A192F] shadow-2xl"
              >
                <div className="flex items-start gap-3">
                  <span
                    className={`grid size-10 shrink-0 place-items-center rounded-2xl ${
                      isWarningTone
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    <ShieldCheck className="size-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3
                      id="admin-confirm-title"
                      className="font-display text-base font-extrabold text-[#0A192F]"
                    >
                      {title}
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{subtitle}</p>
                    {pendingConfirm.kind === 'withdrawal' && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-[#DCE5F4] bg-[#F8FAFD] px-3 py-2 text-xs">
                        <span className="select-text font-mono font-bold text-[#0A192F]">
                          {toLocalCopyPhone(pendingConfirm.row.phone)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyField(
                              `modal-wd-phone-${pendingConfirm.row.id}`,
                              toLocalCopyPhone(pendingConfirm.row.phone),
                              'Namba',
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold transition ${
                            copiedKey === `modal-wd-phone-${pendingConfirm.row.id}`
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                              : 'border-[#D5E0F0] bg-white text-slate-700 hover:bg-[#EEF3FC] hover:text-[#155EEF]'
                          }`}
                        >
                          {copiedKey === `modal-wd-phone-${pendingConfirm.row.id}` ? (
                            <Check className="size-3" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3" aria-hidden="true" />
                          )}
                          <span>
                            {copiedKey === `modal-wd-phone-${pendingConfirm.row.id}`
                              ? 'Imenakiliwa'
                              : 'Nakili Namba'}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-end gap-2.5">
                  <OneUITabButton
                    pressScale={0.935}
                    swellScale={1.045}
                    type="button"
                    disabled={isBusy}
                    onClick={() => setPendingConfirm(null)}
                    className="min-h-10 rounded-xl border border-[#D5E0F0] bg-[#F8FAFD] px-4 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60"
                  >
                    Hapana
                  </OneUITabButton>
                  <OneUITabButton
                    pressScale={0.93}
                    swellScale={1.048}
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleConfirmYes()}
                    className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-bold text-white shadow-xs transition-colors disabled:opacity-60 ${
                      isWarningTone
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  >
                    {isBusy ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    )}
                    <span>{confirmLabel}</span>
                  </OneUITabButton>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>
    </motion.div>
  );
}
