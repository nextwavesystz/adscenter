import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Loader2,
  Lock,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Unlock,
  UploadCloud,
} from 'lucide-react';
import {
  collection,
  collectionGroup,
  getDocs,
  limit,
  query,
  startAfter,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '../lib/firebase';
import {
  fetchDbBackendModeState,
  getLastConfirmedDbBackendMode,
  neonAdminSetMode,
  syncDbBackendModeCache,
  type DbBackendMode,
} from '../lib/neonClient';
import type { CommissionRecord, MemberProfile } from '../hooks/useMemberSession';

interface PreloadedWithdrawalRow {
  id: string;
  userId: string;
  amount: number;
  fee?: number;
  netAmount?: number;
  payoutSource?: 'referral' | 'video_special';
  phone: string;
  status: 'pending' | 'approved' | 'cancelled';
  createdAt: string;
}

interface AdminNeonPanelProps {
  adminToken: string;
  isOwnerGoogleVerified: boolean;
  preloadedMembers?: MemberProfile[];
  preloadedCommissions?: CommissionRecord[];
  preloadedWithdrawals?: PreloadedWithdrawalRow[];
  onModeChanged?: (mode: DbBackendMode) => void;
  onNotify: (tone: 'ok' | 'err', message: string) => void;
}

interface NeonStatusResponse {
  configured: boolean;
  connected: boolean;
  initialized: boolean;
  tables: string[];
  counts: Record<string, number>;
  error?: string;
}

interface NeonApiHealthResponse {
  ok: boolean;
  connected?: boolean;
  initialized?: boolean;
  schemaReady?: boolean;
  modeKnown?: boolean;
  mode?: DbBackendMode;
  modeUpdatedAt?: string;
  error?: string;
}

interface AuditWithdrawalItem {
  id: string;
  amount: number;
  fee?: number;
  netAmount?: number;
  payoutSource: 'referral' | 'video_special';
  phone: string;
  status: 'pending' | 'approved' | 'cancelled';
  createdAt: string;
}

interface AuditMemberMatch {
  uid: string;
  username: string;
  fullName: string;
  phone: string;
  packageId: string;
  activationStatus: string;
  lastOrderId?: string;
  commissionEarned: number;
  approvedCount: number;
  approvedGross: number;
  approvedNet: number;
  approvedFee: number;
  pendingCount: number;
  pendingGross: number;
  referralBalance: number;
  rawReferralDelta: number;
  videoProfit: number;
  profit: number;
  balance: number;
  isOverWithdrawn: boolean;
  hasBalanceAnomaly: boolean;
  withdrawals: AuditWithdrawalItem[];
}

interface NeonAuditResponse {
  ok: boolean;
  auditedAt: string;
  summary: {
    totalUsers: number;
    activeUsers: number;
    commissionsRows: number;
    withdrawalsRows: number;
    totalCommissionEarned: number;
    totalApprovedReferral: number;
    totalPendingReferral: number;
    totalReferralRemaining: number;
    overWithdrawnCount: number;
    balanceExceedsProfitCount: number;
    duplicateOrdersCount: number;
  };
  overWithdrawn: Array<{
    uid: string;
    username: string;
    fullName: string;
    phone: string;
    commissionEarned: number;
    approvedReferral: number;
    pendingReferral: number;
    deficit: number;
  }>;
  balanceAnomalies: Array<{
    uid: string;
    username: string;
    fullName: string;
    phone: string;
    balance: number;
    profit: number;
    excess: number;
  }>;
  duplicateOrders: Array<{
    orderId: string;
    count: number;
    usernames: string[];
  }>;
  matches: AuditMemberMatch[];
  error?: string;
}

function fmtTsh(n: number): string {
  return `TSh ${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
}

const FIRESTORE_PAGE_SIZE = 400;
const FIRESTORE_MAX_PAGES = 100; // Up to 40,000 docs per collection safely
const NEON_IMPORT_CHUNK_SIZE = 50;

const COLLECTION_ORDER: Array<{
  table:
    | 'users'
    | 'referrals'
    | 'team_members'
    | 'commissions'
    | 'withdrawals'
    | 'public_payouts'
    | 'phone_ref_locks'
    | 'used_orders';
  label: string;
}> = [
  { table: 'users', label: 'Wanachama (users)' },
  { table: 'referrals', label: 'Mti wa Rufaa (referrals)' },
  { table: 'team_members', label: 'Timu L1–L3 (team_members)' },
  { table: 'commissions', label: 'Kamisheni (commissions)' },
  { table: 'withdrawals', label: 'Toa Pesa (withdrawals)' },
  { table: 'public_payouts', label: 'Malipo ya Umma (public_payouts)' },
  { table: 'phone_ref_locks', label: 'Ref Locks (phone_ref_locks)' },
  { table: 'used_orders', label: 'Oda Zilizotumika (used_orders)' },
];

function tsToIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    const fn = (value as { toDate?: () => Date }).toDate;
    if (typeof fn === 'function') {
      try {
        return fn().toISOString();
      } catch {
        return new Date().toISOString();
      }
    }
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const sec = Number((value as { seconds?: unknown }).seconds);
    if (Number.isFinite(sec)) return new Date(sec * 1000).toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  return new Date().toISOString();
}

function isQuotaError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return code === 'resource-exhausted' || /quota exceeded|free daily/i.test(msg);
}

async function fetchAllDocs(
  buildQuery: (cursor?: QueryDocumentSnapshot<DocumentData>) => Query<DocumentData>,
  onProgress?: (loadedCount: number) => void,
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const all: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | undefined;
  for (let page = 0; page < FIRESTORE_MAX_PAGES; page += 1) {
    const snap = await getDocs(buildQuery(cursor));
    all.push(...snap.docs);
    onProgress?.(all.length);
    if (snap.docs.length < FIRESTORE_PAGE_SIZE) break;
    cursor = snap.docs[snap.docs.length - 1];
  }
  return all;
}

function mapDocForNeon(
  table: (typeof COLLECTION_ORDER)[number]['table'],
  docSnap: QueryDocumentSnapshot<DocumentData>,
): Record<string, unknown> {
  const d = docSnap.data();
  if (table === 'users') {
    return {
      uid: String(d.uid ?? docSnap.id),
      username: String(d.username ?? ''),
      email: typeof d.email === 'string' ? d.email : null,
      fullName: String(d.fullName ?? ''),
      phone: String(d.phone ?? ''),
      packageId: String(d.packageId ?? 'starter'),
      activationStatus: String(d.activationStatus ?? 'unpaid'),
      lastOrderId: typeof d.lastOrderId === 'string' ? d.lastOrderId : null,
      invitedByCode: typeof d.invitedByCode === 'string' ? d.invitedByCode : null,
      commissionEarned: typeof d.commissionEarned === 'number' ? d.commissionEarned : 0,
      lastClaimedCommissionId:
        typeof d.lastClaimedCommissionId === 'string' ? d.lastClaimedCommissionId : null,
      profit: typeof d.profit === 'number' ? d.profit : 0,
      balance: typeof d.balance === 'number' ? d.balance : 0,
      watchedIds: Array.isArray(d.watchedIds) ? d.watchedIds : [],
      videoWithdrawAllowed: d.videoWithdrawAllowed === true,
      activatedAt: d.activatedAt ? tsToIso(d.activatedAt) : null,
      createdAt: tsToIso(d.createdAt),
      updatedAt: tsToIso(d.updatedAt ?? d.createdAt),
    };
  }
  if (table === 'referrals') {
    return {
      code: String(d.code ?? docSnap.id),
      ownerUid: String(d.ownerUid ?? ''),
      ownerUsername: String(d.ownerUsername ?? d.code ?? docSnap.id),
      parentCode: typeof d.parentCode === 'string' ? d.parentCode : null,
      createdAt: tsToIso(d.createdAt),
    };
  }
  if (table === 'team_members') {
    return {
      uid: String(d.uid ?? docSnap.id),
      username: String(d.username ?? ''),
      fullName: String(d.fullName ?? ''),
      phone: String(d.phone ?? ''),
      email: String(d.email ?? ''),
      packageId: String(d.packageId ?? 'starter'),
      activationStatus: String(d.activationStatus ?? 'unpaid'),
      invitedByCode: typeof d.invitedByCode === 'string' ? d.invitedByCode : null,
      upline1Uid: typeof d.upline1Uid === 'string' ? d.upline1Uid : null,
      upline2Uid: typeof d.upline2Uid === 'string' ? d.upline2Uid : null,
      upline3Uid: typeof d.upline3Uid === 'string' ? d.upline3Uid : null,
      createdAt: tsToIso(d.createdAt),
      updatedAt: tsToIso(d.updatedAt ?? d.createdAt),
    };
  }
  if (table === 'commissions') {
    return {
      id: String(d.id ?? docSnap.id),
      recipientUid: String(d.recipientUid ?? ''),
      buyerUid: String(d.buyerUid ?? ''),
      buyerUsername: String(d.buyerUsername ?? ''),
      packageId: String(d.packageId ?? 'starter'),
      level: d.level === 2 ? 2 : d.level === 3 ? 3 : 1,
      amount: typeof d.amount === 'number' ? d.amount : 0,
      orderId: String(d.orderId ?? 'LEGACY'),
      status: d.status === 'claimed' ? 'claimed' : 'earned',
      createdAt: tsToIso(d.createdAt),
      claimedAt: d.claimedAt ? tsToIso(d.claimedAt) : null,
    };
  }
  if (table === 'withdrawals') {
    const parentUid = docSnap.ref.parent?.parent?.id ?? '';
    return {
      id: String(d.id ?? docSnap.id),
      userId: String(d.userId ?? parentUid),
      amount: typeof d.amount === 'number' ? d.amount : 0,
      fee: typeof d.fee === 'number' ? d.fee : null,
      netAmount: typeof d.netAmount === 'number' ? d.netAmount : null,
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
  if (table === 'public_payouts') {
    return {
      id: String(d.id ?? docSnap.id),
      memberName: String(d.memberName ?? ''),
      maskedPhone: String(d.maskedPhone ?? ''),
      amount: typeof d.amount === 'number' ? d.amount : 0,
      createdAt: tsToIso(d.createdAt),
    };
  }
  if (table === 'used_orders') {
    return {
      id: String(d.id ?? docSnap.id),
      ownerUid: String(d.ownerUid ?? ''),
      packageId: String(d.packageId ?? 'starter'),
      usedAt: tsToIso(d.usedAt),
    };
  }
  return {
    id: String(d.id ?? docSnap.id),
    sponsorCode: String(d.sponsorCode ?? '__none__'),
    ownerUsername: typeof d.ownerUsername === 'string' ? d.ownerUsername : null,
    lockedAt: tsToIso(d.lockedAt),
    updatedAt: tsToIso(d.updatedAt ?? d.lockedAt),
  };
}

function formatMigrationError(err: unknown, stepLabel: string): string {
  if (isQuotaError(err)) {
    return `${stepLabel}: Quota ya Firestore imeisha kwa leo (itasasishwa saa 5 asubuhi EAT).`;
  }
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const msg = err instanceof Error ? err.message : String(err ?? 'Hitilafu isiyojulikana');
  if (code === 'permission-denied') {
    return `${stepLabel}: Ruhusa imekataliwa (permission-denied). Toka kisha ingia tena na Google ya Admin.`;
  }
  return `${stepLabel}: ${msg}`;
}

export function AdminNeonPanel({
  adminToken,
  isOwnerGoogleVerified,
  preloadedMembers = [],
  preloadedCommissions = [],
  preloadedWithdrawals = [],
  onModeChanged,
  onNotify,
}: AdminNeonPanelProps) {
  const [status, setStatus] = useState<NeonStatusResponse | null>(null);
  const [apiHealth, setApiHealth] = useState<NeonApiHealthResponse | null>(null);
  const [liveMode, setLiveMode] = useState<DbBackendMode>(
    () => getLastConfirmedDbBackendMode() ?? 'firestore',
  );
  const [modeLoaded, setModeLoaded] = useState<boolean>(
    () => getLastConfirmedDbBackendMode() !== null,
  );
  const [modeUpdatedAt, setModeUpdatedAt] = useState<string | undefined>(undefined);
  const [modeCheckError, setModeCheckError] = useState(false);
  const [modeSwitchError, setModeSwitchError] = useState('');
  const [switchingMode, setSwitchingMode] = useState(false);
  const [confirmEnableNeon, setConfirmEnableNeon] = useState(false);
  const [confirmDisableNeon, setConfirmDisableNeon] = useState(false);
  const modeSeqRef = useRef(0);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [lastError, setLastError] = useState('');
  const [summaryLines, setSummaryLines] = useState<string[]>([]);
  const [auditQuery, setAuditQuery] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditData, setAuditData] = useState<NeonAuditResponse | null>(null);
  const [auditError, setAuditError] = useState('');

  const fetchStatus = useCallback(async () => {
    const reqSeq = ++modeSeqRef.current;
    setLoadingStatus(true);
    try {
      const [statusRes, healthRes, modeState] = await Promise.all([
        fetch(`/api/admin/neon-status?t=${Date.now()}`, {
          headers: { Authorization: `Bearer ${adminToken}` },
          cache: 'no-store',
        }),
        fetch(`/api/db/health?t=${Date.now()}`, {
          headers: { Authorization: `Bearer ${adminToken}` },
          cache: 'no-store',
        }).catch(() => null),
        fetchDbBackendModeState(true),
      ]);
      const data = (await statusRes.json().catch(() => null)) as NeonStatusResponse | null;
      if (data) setStatus(data);
      let hData: NeonApiHealthResponse | null = null;
      if (healthRes) {
        hData = (await healthRes.json().catch(() => null)) as NeonApiHealthResponse | null;
        if (hData) setApiHealth(hData);
      } else {
        setApiHealth(null);
      }
      // Ignore stale responses if the user toggled Neon ON/OFF while this check was in flight
      if (reqSeq !== modeSeqRef.current) return;
      if (modeState.ok) {
        setLiveMode(modeState.mode);
        setModeUpdatedAt(modeState.updatedAt);
        setModeLoaded(true);
        setModeCheckError(false);
      } else if (hData?.modeKnown && (hData.mode === 'neon' || hData.mode === 'firestore')) {
        setLiveMode(hData.mode);
        setModeUpdatedAt(hData.modeUpdatedAt);
        syncDbBackendModeCache(hData.mode, hData.modeUpdatedAt);
        setModeLoaded(true);
        setModeCheckError(false);
      } else {
        // Keep last confirmed locked state instead of silently flipping to Firestore
        setModeCheckError(true);
      }
    } catch {
      if (reqSeq === modeSeqRef.current) setModeCheckError(true);
      onNotify('err', 'Imeshindwa kukagua hali ya Neon PostgreSQL.');
    } finally {
      setLoadingStatus(false);
    }
  }, [adminToken, onNotify]);

  const handleSetLiveMode = useCallback(
    async (targetMode: DbBackendMode) => {
      modeSeqRef.current += 1;
      setSwitchingMode(true);
      setModeSwitchError('');
      try {
        const res = await neonAdminSetMode(adminToken, targetMode);
        if (!res.ok) {
          const msg = res.error || 'Imeshindwa kubadili hali ya database.';
          setModeSwitchError(msg);
          onNotify('err', msg);
          return;
        }
        const confirmed = res.mode === 'neon' ? 'neon' : 'firestore';
        modeSeqRef.current += 1;
        setLiveMode(confirmed);
        setModeUpdatedAt(res.updatedAt);
        setModeLoaded(true);
        setModeCheckError(false);
        setModeSwitchError('');
        setConfirmEnableNeon(false);
        setConfirmDisableNeon(false);
        onModeChanged?.(confirmed);
        onNotify(
          'ok',
          confirmed === 'neon'
            ? 'Imefungwa: Neon PostgreSQL (LIVE). Haitajizima hata ukilog out.'
            : 'Imefungwa: Firestore (Backup Mode). Neon imezimwa hadi utakapoiwasha tena.',
        );
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? `Hitilafu ya mtandao: ${err.message}`
            : 'Hitilafu ya mtandao wakati wa kubadili hali ya database.';
        setModeSwitchError(msg);
        onNotify('err', msg);
      } finally {
        setSwitchingMode(false);
      }
    },
    [adminToken, onModeChanged, onNotify],
  );

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const handleInitSchema = useCallback(async (): Promise<boolean> => {
    setInitializing(true);
    try {
      const res = await fetch('/api/admin/neon-init', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as NeonStatusResponse & { ok?: boolean };
      if (!res.ok || !data.ok) {
        onNotify('err', data.error || 'Imeshindwa kuunda meza kwenye Neon.');
        return false;
      }
      setStatus(data);
      // Immediately refresh /api/db/health so the amber schema warning switches to green right away
      try {
        const healthRes = await fetch('/api/db/health', {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        const hData = (await healthRes.json().catch(() => null)) as NeonApiHealthResponse | null;
        if (hData) setApiHealth(hData);
      } catch {
        // Keep existing status if health re-check fails
      }
      onNotify('ok', 'Meza na safu zote za Neon PostgreSQL zimeundwa kikamilifu!');
      return true;
    } catch {
      onNotify('err', 'Hitilafu ya mtandao wakati wa kuunda meza Neon.');
      return false;
    } finally {
      setInitializing(false);
    }
  }, [adminToken, onNotify]);

  const handleRunAudit = useCallback(
    async (explicitQuery?: string) => {
      const q = (explicitQuery ?? auditQuery).trim();
      setAuditLoading(true);
      setAuditError('');
      try {
        const url = q ? `/api/db/admin/audit?q=${encodeURIComponent(q)}` : '/api/db/admin/audit';
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${adminToken}` },
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => null)) as NeonAuditResponse | null;
        if (!res.ok || !data?.ok) {
          setAuditError(data?.error || 'Imeshindwa kufanya ukaguzi wa hesabu Neon.');
          return;
        }
        setAuditData(data);
      } catch {
        setAuditError('Hitilafu ya mtandao wakati wa kukagua hesabu Neon.');
      } finally {
        setAuditLoading(false);
      }
    },
    [adminToken, auditQuery],
  );

  const fetchFirestoreCollection = useCallback(
    async (
      table: (typeof COLLECTION_ORDER)[number]['table'],
      onProgress?: (loadedCount: number) => void,
    ) => {
      const docs = await fetchAllDocs(
        (cursor) => {
          const ref =
            table === 'withdrawals' ? collectionGroup(db, 'withdrawals') : collection(db, table);
          return cursor
            ? query(ref, limit(FIRESTORE_PAGE_SIZE), startAfter(cursor))
            : query(ref, limit(FIRESTORE_PAGE_SIZE));
        },
        onProgress,
      );
      return docs.map((dSnap) => mapDocForNeon(table, dSnap));
    },
    [],
  );

  const postImportChunk = useCallback(
    async (
      table: (typeof COLLECTION_ORDER)[number]['table'],
      chunk: Record<string, unknown>[],
    ): Promise<{ inserted: number; skipped: number; sampleError?: string }> => {
      let lastChunkErr = '';
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const res = await fetch('/api/admin/neon-import', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ table, rows: chunk }),
          });
          const rawText = await res.text();
          let data: {
            ok?: boolean;
            inserted?: number;
            skipped?: number;
            error?: string;
            sampleError?: string;
          } = {};
          try {
            data = rawText ? (JSON.parse(rawText) as typeof data) : {};
          } catch {
            data = {};
          }
          if (res.ok && data.ok) {
            return {
              inserted: Number(data.inserted ?? 0),
              skipped: Number(data.skipped ?? 0),
              sampleError: data.sampleError,
            };
          }
          lastChunkErr =
            data.error ||
            `HTTP ${res.status}${res.status === 504 ? ' (Seva imechelewa kujibu)' : res.status === 401 ? ' (Session ya Admin imeisha—ingia tena)' : ''}`;
          // Do not retry auth/validation errors
          if (res.status === 400 || res.status === 401 || res.status === 403) {
            throw new Error(lastChunkErr);
          }
        } catch (err) {
          lastChunkErr = err instanceof Error ? err.message : 'Hitilafu ya mtandao.';
          if (
            lastChunkErr.includes('HTTP 400') ||
            lastChunkErr.includes('HTTP 401') ||
            lastChunkErr.includes('HTTP 403') ||
            lastChunkErr.includes('Session ya Admin')
          ) {
            throw new Error(lastChunkErr);
          }
        }
        if (attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, attempt * 900));
        }
      }
      throw new Error(lastChunkErr || `Imeshindwa kuhamisha ${table} baada ya majaribio 3.`);
    },
    [adminToken],
  );

  const getPreloadedRows = useCallback(
    (table: (typeof COLLECTION_ORDER)[number]['table']): Record<string, unknown>[] | null => {
      if (table === 'users' && preloadedMembers.length > 0) {
        return preloadedMembers.map((m) => ({
          uid: m.uid,
          username: m.username,
          email: m.email ?? null,
          fullName: m.fullName,
          phone: m.phone,
          packageId: m.packageId,
          activationStatus: m.activationStatus,
          lastOrderId: m.lastOrderId ?? null,
          invitedByCode: m.invitedByCode ?? null,
          commissionEarned: m.commissionEarned,
          lastClaimedCommissionId: m.lastClaimedCommissionId ?? null,
          profit: m.profit,
          balance: m.balance,
          watchedIds: m.watchedIds,
          videoWithdrawAllowed: m.videoWithdrawAllowed === true,
          activatedAt: m.activatedAt ?? null,
          createdAt: m.createdAt || new Date().toISOString(),
          updatedAt: m.updatedAt || m.createdAt || new Date().toISOString(),
        }));
      }
      if (table === 'referrals' && preloadedMembers.length > 0) {
        return preloadedMembers.map((m) => ({
          code: m.username,
          ownerUid: m.uid,
          ownerUsername: m.username,
          parentCode: m.invitedByCode && m.invitedByCode !== m.username ? m.invitedByCode : null,
          createdAt: m.createdAt || new Date().toISOString(),
        }));
      }
      if (table === 'team_members' && preloadedMembers.length > 0) {
        const byUsername = new Map<string, MemberProfile>();
        for (const m of preloadedMembers) {
          if (m.username) byUsername.set(m.username.toLowerCase(), m);
        }
        return preloadedMembers.map((m) => {
          const u1 = m.invitedByCode ? byUsername.get(m.invitedByCode.toLowerCase()) : undefined;
          const u2 = u1?.invitedByCode ? byUsername.get(u1.invitedByCode.toLowerCase()) : undefined;
          const u3 = u2?.invitedByCode ? byUsername.get(u2.invitedByCode.toLowerCase()) : undefined;
          return {
            uid: m.uid,
            username: m.username,
            fullName: m.fullName,
            phone: m.phone,
            email: m.email || `${m.username}@adscentertz.site`,
            packageId: m.packageId,
            activationStatus: m.activationStatus,
            invitedByCode: m.invitedByCode ?? null,
            upline1Uid: u1 && u1.uid !== m.uid ? u1.uid : null,
            upline2Uid: u2 && u2.uid !== m.uid ? u2.uid : null,
            upline3Uid: u3 && u3.uid !== m.uid ? u3.uid : null,
            createdAt: m.createdAt || new Date().toISOString(),
            updatedAt: m.updatedAt || m.createdAt || new Date().toISOString(),
          };
        });
      }
      if (table === 'used_orders' && preloadedMembers.length > 0) {
        const orderRows: Record<string, unknown>[] = [];
        for (const m of preloadedMembers) {
          if (m.activationStatus === 'active' && m.lastOrderId) {
            orderRows.push({
              id: m.lastOrderId,
              ownerUid: m.uid,
              packageId: m.packageId,
              usedAt: m.activatedAt || m.updatedAt || m.createdAt || new Date().toISOString(),
            });
          }
        }
        return orderRows.length > 0 ? orderRows : null;
      }
      if (table === 'commissions' && preloadedCommissions.length > 0) {
        return preloadedCommissions.map((c) => ({
          id: c.id,
          recipientUid: c.recipientUid,
          buyerUid: c.buyerUid,
          buyerUsername: c.buyerUsername,
          packageId: c.packageId,
          level: c.level,
          amount: c.amount,
          orderId: c.orderId,
          status: c.status,
          createdAt: c.createdAt,
          claimedAt: null,
        }));
      }
      if (table === 'withdrawals' && preloadedWithdrawals.length > 0) {
        return preloadedWithdrawals.map((w) => ({
          id: w.id,
          userId: w.userId,
          amount: w.amount,
          fee: w.fee ?? null,
          netAmount: w.netAmount ?? null,
          payoutSource: w.payoutSource ?? 'referral',
          phone: w.phone,
          status: w.status,
          createdAt: w.createdAt,
        }));
      }
      return null;
    },
    [preloadedCommissions, preloadedMembers, preloadedWithdrawals],
  );

  const handleMigrateAll = useCallback(async () => {
    if (!isOwnerGoogleVerified) {
      const msg = 'Ingia kwanza kwa akaunti ya Google ya Admin ili kusoma Firestore.';
      setLastError(msg);
      onNotify('err', msg);
      return;
    }
    if (!status?.configured) {
      const msg = 'DATABASE_URL haijawekwa kwenye Vercel/Server.';
      setLastError(msg);
      onNotify('err', msg);
      return;
    }

    setMigrating(true);
    setSummaryLines([]);
    setLastError('');
    setProgressPct(2);
    setProgressText('Inahakikisha meza zote za Neon zipo tayari...');

    const okInit = status.initialized ? true : await handleInitSchema();
    if (!okInit) {
      setMigrating(false);
      setLastError('Imeshindwa kuunda au kusasisha meza za Neon. Angalia muunganisho wa DATABASE_URL.');
      setProgressText('');
      return;
    }

    const lines: string[] = [];
    const deferredTables: string[] = [];
    let firestoreQuotaHit = false;
    let totalInserted = 0;
    let totalSkipped = 0;
    let currentStep = 'Kuanza uhamisho';

    try {
      for (let i = 0; i < COLLECTION_ORDER.length; i += 1) {
        const { table, label } = COLLECTION_ORDER[i];
        const basePct = Math.round((i / COLLECTION_ORDER.length) * 100);
        setProgressPct(Math.max(4, basePct));

        let rows: Record<string, unknown>[] = [];
        let usedCacheFallback = false;

        if (!firestoreQuotaHit) {
          currentStep = `Inasoma ${label} kutoka Firestore`;
          setProgressText(`${currentStep}...`);
          try {
            rows = await fetchFirestoreCollection(table, (loadedCount) => {
              setProgressText(`Inasoma ${label} kutoka Firestore: ${loadedCount.toLocaleString()}...`);
            });
          } catch (readErr) {
            if (isQuotaError(readErr)) {
              firestoreQuotaHit = true;
            } else {
              throw readErr;
            }
          }
        }

        if (firestoreQuotaHit || rows.length === 0) {
          const cachedRows = getPreloadedRows(table);
          if (cachedRows && cachedRows.length > 0) {
            rows = cachedRows;
            usedCacheFallback = true;
          } else if (firestoreQuotaHit) {
            deferredTables.push(label);
            lines.push(`${label}: Inasubiri quota ya Firestore (saa 5 asubuhi EAT)`);
            setSummaryLines([...lines]);
            continue;
          }
        }

        if (rows.length === 0) {
          lines.push(`${label}: 0`);
          setSummaryLines([...lines]);
          continue;
        }

        let tblInserted = 0;
        let tblSkipped = 0;
        let tblSampleError = '';
        currentStep = `Inahamisha ${label} kwenda Neon`;

        for (let offset = 0; offset < rows.length; offset += NEON_IMPORT_CHUNK_SIZE) {
          const chunk = rows.slice(offset, offset + NEON_IMPORT_CHUNK_SIZE);
          const done = Math.min(offset + chunk.length, rows.length);
          setProgressText(
            `${currentStep}: ${done.toLocaleString()} / ${rows.length.toLocaleString()}${
              usedCacheFallback ? ' (cache ya Admin)' : ''
            }`,
          );
          const result = await postImportChunk(table, chunk);
          tblInserted += result.inserted;
          tblSkipped += result.skipped;
          if (result.sampleError && !tblSampleError) {
            tblSampleError = result.sampleError;
          }
          const frac = done / rows.length;
          setProgressPct(Math.round(((i + frac) / COLLECTION_ORDER.length) * 100));
        }

        totalInserted += tblInserted;
        totalSkipped += tblSkipped;
        lines.push(
          tblSkipped > 0
            ? `${label}: ${tblInserted.toLocaleString()} zimeingia (${tblSkipped} zimerukwa${
                tblSampleError ? ` · ${tblSampleError}` : ''
              })${usedCacheFallback ? ' [cache]' : ''}`
            : `${label}: ${tblInserted.toLocaleString()} zimeingia${usedCacheFallback ? ' [cache]' : ''}`,
        );
        setSummaryLines([...lines]);
      }

      setProgressPct(100);
      await fetchStatus();
      if (deferredTables.length > 0) {
        const msg = `Sehemu kubwa imehamishwa (${totalInserted.toLocaleString()} safu)! Meza zilizobaki (${deferredTables.length}) zinasubiri quota ya Firestore irudi saa 5 asubuhi EAT—kisha bonyeza tena kumalizia.`;
        setProgressText(msg);
        onNotify('ok', msg);
      } else {
        setProgressText('Uhamisho umekamilika 100%!');
        onNotify(
          'ok',
          `Data zimehamishwa kwenda Neon! Jumla safu ${totalInserted.toLocaleString()}${
            totalSkipped > 0 ? ` (${totalSkipped} zimerukwa)` : ''
          }.`,
        );
      }
    } catch (err) {
      const detailed = formatMigrationError(err, currentStep);
      setLastError(detailed);
      onNotify('err', detailed);
      setProgressText('Uhamisho umesimama—angalia sababu hapa chini.');
      void fetchStatus();
    } finally {
      setMigrating(false);
    }
  }, [
    fetchFirestoreCollection,
    fetchStatus,
    getPreloadedRows,
    handleInitSchema,
    isOwnerGoogleVerified,
    onNotify,
    postImportChunk,
    status,
  ]);

  const handleDownloadBackup = useCallback(async () => {
    if (!isOwnerGoogleVerified) {
      onNotify('err', 'Ingia kwanza kwa akaunti ya Google ya Admin ili kupakua backup.');
      return;
    }
    setExportingBackup(true);
    try {
      const payload: Record<string, unknown> = {
        exportedAt: new Date().toISOString(),
      };
      for (const { table, label } of COLLECTION_ORDER) {
        setProgressText(`Inatayarisha backup: ${label}...`);
        payload[table] = await fetchFirestoreCollection(table);
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `adscenter-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setProgressText('');
      onNotify('ok', 'Faili la backup (JSON) limepakuliwa kwenye kifaa chako.');
    } catch (err) {
      if (isQuotaError(err)) {
        onNotify('err', 'Quota ya Firestore imeisha kwa leo. Jaribu tena saa 5 asubuhi EAT.');
      } else {
        onNotify('err', 'Imeshindwa kupakua backup ya Firestore.');
      }
      setProgressText('');
    } finally {
      setExportingBackup(false);
    }
  }, [fetchFirestoreCollection, isOwnerGoogleVerified, onNotify]);

  const busy = initializing || migrating || exportingBackup;

  return (
    <section className="rounded-[24px] border border-[#DCE5F4] bg-white p-4 shadow-xs sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#EEF3FC] text-[#155EEF]">
            <Database className="size-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-[#0A192F]">
              Neon PostgreSQL — Auto Setup & Backup
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Unda meza kiotomatiki (bila kupaste SQL), hamisha data zote kutoka Firestore, au pakua
              backup ya JSON.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void fetchStatus()}
          disabled={loadingStatus || busy}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#DCE5F4] bg-[#F8FAFD] px-3 py-1.5 text-xs font-bold text-[#0A192F] transition hover:bg-[#EEF3FC] disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          Kagua Hali
        </button>
      </div>

      {/* Live Neon Connection Status */}
      <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
        {!status ? (
          <p className="text-slate-500">Inakagua muunganisho wa Neon...</p>
        ) : !status.configured ? (
          <p className="font-medium text-amber-800">
            <code>DATABASE_URL</code> bado haijaonekana kwenye seva hii. Hakikisha umeweka kwenye
            Vercel → Environment Variables kisha ukaredeploy.
          </p>
        ) : !status.connected ? (
          <p className="font-medium text-rose-700">
            Imeshindwa kuunganisha na Neon: {status.error || 'Kagua DATABASE_URL.'}
          </p>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-emerald-700">
              <CheckCircle2 className="size-4 shrink-0" />
              <span className="font-bold">
                Imeunganishwa na Neon PostgreSQL{' '}
                {status.initialized ? '· Meza zote zipo tayari' : '· Meza bado hazijaundwa'}
              </span>
            </div>
            {status.tables.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {COLLECTION_ORDER.map(({ table }) => (
                  <span
                    key={table}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-[#0A192F]"
                  >
                    {table}: {(status.counts[table] ?? 0).toLocaleString()}
                  </span>
                ))}
              </div>
            )}
            {apiHealth && (
              <p
                className={`mt-2 rounded-xl border px-3 py-2 text-[11px] font-semibold ${
                  apiHealth.ok && apiHealth.schemaReady
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : apiHealth.ok
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                {apiHealth.ok && apiHealth.schemaReady
                  ? 'Neon API Tayari: Seva ya /api/db/* na safu za kuingia (login) zimeunganishwa kikamilifu.'
                  : apiHealth.ok
                    ? 'Neon API imeunganishwa — bonyeza "1. Unda Meza (Auto)" mara moja kuongeza safu za kuingia (password_salt/password_hash).'
                    : `Neon API bado haijawa tayari: ${apiHealth.error || 'Kagua deployment kwenye Vercel.'}`}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Live Database Mode Cutover Control */}
      <div
        className={`mt-4 rounded-2xl border p-3.5 text-xs ${
          !modeLoaded
            ? 'border-[#DCE5F4] bg-[#F8FAFD]'
            : liveMode === 'neon'
              ? 'border-emerald-300 bg-emerald-50/70'
              : 'border-[#DCE5F4] bg-[#F8FAFD]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <p className="flex flex-wrap items-center gap-1.5 font-bold text-[#0A192F]">
              <span>Hali ya Database Live:</span>
              {!modeLoaded ? (
                <span className="inline-flex items-center gap-1 rounded-lg bg-slate-200 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700">
                  <Loader2 className="size-3 animate-spin" />
                  INAKAGUA...
                </span>
              ) : liveMode === 'neon' ? (
                <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                  <Lock className="size-3" />
                  IMEFUNGWA: NEON LIVE (ON)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-lg bg-slate-700 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                  <Unlock className="size-3" />
                  IMEFUNGWA: FIRESTORE (NEON OFF)
                </span>
              )}
            </p>
            <p className="mt-1 text-[11px] text-slate-600">
              {!modeLoaded
                ? 'Inasoma kufuli ya server...'
                : liveMode === 'neon'
                  ? 'Imefungwa kwenye server. Hata ukilog out au kufunga browser, Neon inabaki ON hadi utakapobonyeza Zima.'
                  : 'Imefungwa kwenye Firestore (Neon imezimwa). Bonyeza Washa Neon Live kuifunga kwenye Neon.'}
            </p>
            {modeUpdatedAt && modeLoaded && (
              <p className="mt-0.5 text-[10px] font-medium text-slate-500">
                Imefungwa tangu: {new Date(modeUpdatedAt).toLocaleString('sw-TZ')}
              </p>
            )}
            {modeCheckError && (
              <p className="mt-1 text-[11px] font-semibold text-amber-800">
                Imeshindwa kuthibitisha upya kutoka server kwa sasa — hali ya mwisho iliyofungwa inalindwa.
              </p>
            )}
            {modeSwitchError && (
              <p
                role="alert"
                className="mt-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-800"
              >
                Imeshindwa kubadili: {modeSwitchError}
              </p>
            )}
            {liveMode !== 'neon' && modeLoaded && !confirmEnableNeon && (
              (() => {
                const blocker = !apiHealth?.ok
                  ? 'Neon API bado haijawa tayari (angalia ujumbe hapo juu).'
                  : !apiHealth.schemaReady
                    ? 'Bonyeza "1. Unda Meza (Auto)" kwanza.'
                    : (status?.counts?.users ?? 0) <= 0
                      ? 'Hakuna wanachama kwenye Neon bado — hamisha data kwanza.'
                      : '';
                return blocker ? (
                  <p className="mt-1 text-[11px] font-semibold text-amber-800">{blocker}</p>
                ) : null;
              })()
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {liveMode === 'neon' ? (
              !confirmDisableNeon ? (
                <button
                  type="button"
                  onClick={() => setConfirmDisableNeon(true)}
                  disabled={switchingMode || busy}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-[#0A192F] transition hover:bg-slate-100 disabled:opacity-50"
                >
                  <RotateCcw className="size-3.5" />
                  Zima Neon (Rudi Firestore)
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleSetLiveMode('firestore')}
                    disabled={switchingMode}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-amber-700 disabled:opacity-50"
                  >
                    {switchingMode ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Lock className="size-3.5" />
                    )}
                    Thibitisha: Zima Neon
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDisableNeon(false)}
                    disabled={switchingMode}
                    className="inline-flex min-h-9 items-center rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    Ghairi
                  </button>
                </div>
              )
            ) : !confirmEnableNeon ? (
              <button
                type="button"
                onClick={() => setConfirmEnableNeon(true)}
                disabled={
                  switchingMode ||
                  busy ||
                  !modeLoaded ||
                  !apiHealth?.ok ||
                  !apiHealth.schemaReady ||
                  (status?.counts?.users ?? 0) <= 0
                }
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Power className="size-3.5" />
                Washa Neon Live
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleSetLiveMode('neon')}
                  disabled={switchingMode}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
                >
                  {switchingMode ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="size-3.5" />
                  )}
                  Thibitisha: Washa Neon
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmEnableNeon(false)}
                  disabled={switchingMode}
                  className="inline-flex min-h-9 items-center rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  Ghairi
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={() => void handleInitSchema()}
          disabled={busy || !status?.configured}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-[#DCE5F4] bg-[#F8FAFD] px-4 py-2 text-xs font-bold text-[#0A192F] transition hover:bg-[#EEF3FC] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {initializing ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Database className="size-4 text-[#155EEF]" />
          )}
          1. Unda Meza (Auto)
        </button>

        <button
          type="button"
          onClick={() => void handleMigrateAll()}
          disabled={busy || !status?.configured || !isOwnerGoogleVerified}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#0A192F] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#14294A] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {migrating ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <UploadCloud className="size-4" />
          )}
          2. Hamisha Data Zote (Firestore → Neon)
        </button>

        <button
          type="button"
          onClick={() => void handleDownloadBackup()}
          disabled={busy || !isOwnerGoogleVerified}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {exportingBackup ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Download className="size-4" />
          )}
          Pakua Backup (JSON)
        </button>
      </div>

      {/* Progress, Error Details & Migration Log */}
      {(progressText || lastError || summaryLines.length > 0) && (
        <div
          className={`mt-4 space-y-2 rounded-2xl border p-3.5 text-xs ${
            lastError
              ? 'border-rose-200 bg-rose-50/80'
              : 'border-blue-100 bg-blue-50/60'
          }`}
        >
          {progressText && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 font-semibold text-[#0A192F]">
                <span>{progressText}</span>
                {migrating && <span className="font-mono">{progressPct}%</span>}
              </div>
              {migrating && (
                <div className="h-2 w-full overflow-hidden rounded-full bg-blue-100">
                  <div
                    className="h-full rounded-full bg-[#155EEF] transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(2, progressPct))}%` }}
                  />
                </div>
              )}
            </div>
          )}
          {lastError && (
            <p className="break-words rounded-xl border border-rose-200 bg-white px-3 py-2 font-mono text-[11px] font-semibold text-rose-800">
              Sababu: {lastError}
            </p>
          )}
          {summaryLines.length > 0 && (
            <ul className="space-y-0.5 font-mono text-[11px] text-slate-700">
              {summaryLines.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Bank-Grade Ledger Audit & Member Statement Lookup */}
      {status?.connected && status.initialized && (
        <div className="mt-5 rounded-2xl border border-[#DCE5F4] bg-[#F8FAFD] p-3.5 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-white text-[#155EEF] shadow-xs">
                <ShieldCheck className="size-4" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-xs font-bold text-[#0A192F]">
                  Ukaguzi wa Benki (Ledger Audit)
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Kagua hesabu zote kwenye Neon au tafuta mwanachama (mfano: <b>Mari Luka</b>) kuona
                  jumla ya referral, makato, pending na salio lake halisi.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleRunAudit()}
              disabled={auditLoading || busy}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#155EEF] px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#124DC7] disabled:opacity-50"
            >
              {auditLoading ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="size-3.5" />
              )}
              Kagua Hesabu Zote
            </button>
          </div>

          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void handleRunAudit(auditQuery);
            }}
          >
            <div className="relative min-w-[200px] flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                placeholder="Tafuta jina, username au namba ya simu..."
                className="min-h-9 w-full rounded-xl border border-[#DCE5F4] bg-white py-1.5 pr-3 pl-9 text-xs text-[#0A192F] outline-none focus:border-[#155EEF]"
              />
            </div>
            <button
              type="submit"
              disabled={auditLoading || busy}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#DCE5F4] bg-white px-3.5 py-1.5 text-xs font-bold text-[#0A192F] transition hover:bg-[#EEF3FC] disabled:opacity-50"
            >
              Tafuta Taarifa
            </button>
          </form>

          {auditError && (
            <p className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-800">
              {auditError}
            </p>
          )}

          {auditData && (
            <div className="mt-3 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <p className="text-[10px] font-semibold text-slate-500">Jumla ya Kamisheni</p>
                  <p className="mt-0.5 font-mono text-xs font-bold text-[#0A192F]">
                    {fmtTsh(auditData.summary.totalCommissionEarned)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <p className="text-[10px] font-semibold text-slate-500">Zilizolipwa (Approved)</p>
                  <p className="mt-0.5 font-mono text-xs font-bold text-emerald-700">
                    {fmtTsh(auditData.summary.totalApprovedReferral)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <p className="text-[10px] font-semibold text-slate-500">Zinazosubiri (Pending)</p>
                  <p className="mt-0.5 font-mono text-xs font-bold text-amber-700">
                    {fmtTsh(auditData.summary.totalPendingReferral)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <p className="text-[10px] font-semibold text-slate-500">Salio Lililobaki</p>
                  <p className="mt-0.5 font-mono text-xs font-bold text-[#155EEF]">
                    {fmtTsh(auditData.summary.totalReferralRemaining)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                <span
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 ${
                    auditData.summary.overWithdrawnCount === 0
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {auditData.summary.overWithdrawnCount === 0 ? (
                    <CheckCircle2 className="size-3.5" />
                  ) : (
                    <AlertTriangle className="size-3.5" />
                  )}
                  Waliotoa zaidi: {auditData.summary.overWithdrawnCount}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 ${
                    auditData.summary.balanceExceedsProfitCount === 0
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  Salio &gt; Mapato: {auditData.summary.balanceExceedsProfitCount}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 ${
                    auditData.summary.duplicateOrdersCount === 0
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  Oda zilizorudiwa: {auditData.summary.duplicateOrdersCount}
                </span>
              </div>

              {auditData.overWithdrawn.length > 0 && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-3">
                  <p className="text-[11px] font-bold text-rose-900">
                    Akaunti zilizoonyesha zimetoka zaidi ya kamisheni yake:
                  </p>
                  <ul className="mt-1.5 space-y-1 text-[11px] text-rose-900">
                    {auditData.overWithdrawn.slice(0, 10).map((row) => (
                      <li key={row.uid} className="font-mono">
                        • {row.fullName} (@{row.username}) — Kamisheni:{' '}
                        {fmtTsh(row.commissionEarned)} | Paid+Pending:{' '}
                        {fmtTsh(row.approvedReferral + row.pendingReferral)} | Tofauti:{' '}
                        <b>-{fmtTsh(row.deficit)}</b>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {auditData.duplicateOrders.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <p className="text-[11px] font-bold text-amber-900">
                    Oda zinazoonekana kutumika zaidi ya mara moja:
                  </p>
                  <ul className="mt-1.5 space-y-1 font-mono text-[11px] text-amber-900">
                    {auditData.duplicateOrders.slice(0, 10).map((row) => (
                      <li key={row.orderId}>
                        • {row.orderId} ({row.count}x): {row.usernames.join(', ')}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {auditQuery.trim().length >= 2 && (
                <div className="space-y-2.5">
                  {auditData.matches.length === 0 ? (
                    <p className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
                      Hakuna mwanachama aliyepatikana kwa "{auditQuery.trim()}".
                    </p>
                  ) : (
                    auditData.matches.map((m) => (
                      <div
                        key={m.uid}
                        className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                          <div>
                            <p className="text-xs font-bold text-[#0A192F]">
                              {m.fullName}{' '}
                              <span className="font-mono font-normal text-slate-500">
                                @{m.username}
                              </span>
                            </p>
                            <p className="font-mono text-[10px] text-slate-500">
                              +{m.phone} · {m.packageId.toUpperCase()} · {m.activationStatus}
                            </p>
                          </div>
                          <span
                            className={`rounded-lg px-2 py-0.5 text-[10px] font-bold ${
                              m.isOverWithdrawn
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {m.isOverWithdrawn ? 'Kuna Tofauti' : 'Hesabu Iko Sawa'}
                          </span>
                        </div>

                        <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
                          <div>
                            <p className="text-[10px] text-slate-500">Jumla ya Referral</p>
                            <p className="font-mono font-bold text-[#0A192F]">
                              {fmtTsh(m.commissionEarned)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-500">
                              Approved ({m.approvedCount}x) — Jumla
                            </p>
                            <p className="font-mono font-bold text-emerald-700">
                              {fmtTsh(m.approvedGross)}
                            </p>
                            <p className="font-mono text-[10px] text-slate-500">
                              Net {fmtTsh(m.approvedNet)} + Makato {fmtTsh(m.approvedFee)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-500">
                              Pending ({m.pendingCount}x)
                            </p>
                            <p className="font-mono font-bold text-amber-700">
                              {fmtTsh(m.pendingGross)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-500">Salio Linalotoka Halisi</p>
                            <p className="font-mono font-bold text-[#155EEF]">
                              {fmtTsh(m.referralBalance)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-500">
                              Mapato ya Video (hayatoki)
                            </p>
                            <p className="font-mono font-bold text-slate-700">
                              {fmtTsh(m.videoProfit)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-500">Profit / Balance (DB)</p>
                            <p className="font-mono text-slate-700">
                              {fmtTsh(m.profit)} / {fmtTsh(m.balance)}
                            </p>
                          </div>
                        </div>

                        {m.withdrawals.length > 0 && (
                          <div className="mt-2.5 border-t border-slate-100 pt-2">
                            <p className="text-[10px] font-bold text-slate-600">
                              Historia ya Toa Pesa ({m.withdrawals.length}):
                            </p>
                            <ul className="mt-1 space-y-0.5 font-mono text-[10px] text-slate-700">
                              {m.withdrawals.map((w) => (
                                <li key={w.id}>
                                  • {new Date(w.createdAt).toLocaleDateString('sw-TZ')} ·{' '}
                                  <b>{w.status.toUpperCase()}</b> · Jumla {fmtTsh(w.amount)} (Net{' '}
                                  {fmtTsh(w.netAmount ?? w.amount)} + Makato{' '}
                                  {fmtTsh(w.fee ?? Math.max(0, w.amount - (w.netAmount ?? w.amount)))}
                                  ) · {w.payoutSource}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
