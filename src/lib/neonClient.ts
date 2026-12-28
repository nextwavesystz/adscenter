import { auth } from './firebase';
import type {
  CommissionRecord,
  MemberProfile,
  TeamMemberRecord,
} from '../hooks/useMemberSession';
import type { PackageId } from '../constants/packages';

export type DbBackendMode = 'firestore' | 'neon';

export interface DbModeResponse {
  ok: boolean;
  mode: DbBackendMode;
  updatedAt?: string;
}

export interface NeonWithdrawalRow {
  id: string;
  userId: string;
  amount: number;
  fee?: number;
  netAmount?: number;
  payoutSource: 'referral' | 'video_special';
  phone: string;
  status: 'pending' | 'approved' | 'cancelled';
  createdAt: string;
}

export interface NeonMemberProfileResponse {
  ok: boolean;
  profile: MemberProfile;
  wallet: {
    videoProfit: number;
    referralEarned: number;
    approvedReferralWithdrawals: number;
    pendingReferralWithdrawals: number;
    referralBalance: number;
  };
  commissions: CommissionRecord[];
  withdrawals: NeonWithdrawalRow[];
  teamMembers: TeamMemberRecord[];
  error?: string;
}

export interface NeonAdminOverviewResponse {
  ok: boolean;
  members: MemberProfile[];
  commissions: CommissionRecord[];
  withdrawals: NeonWithdrawalRow[];
  publicPayouts: Array<{
    id: string;
    memberName: string;
    maskedPhone: string;
    amount: number;
    createdAt: string;
  }>;
  error?: string;
}

export interface DbModeState {
  ok: boolean;
  mode: DbBackendMode;
  updatedAt?: string;
  locked?: boolean;
  fromCache?: boolean;
}

const MODE_CACHE_TTL_MS = 15_000;
const MODE_STORAGE_KEY = 'adscenter_db_backend_mode_v1';
let cachedMode: { mode: DbBackendMode; updatedAt?: string; fetchedAt: number } | null = null;

function readPersistedDbMode(): { mode: DbBackendMode; updatedAt?: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MODE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { mode?: unknown; updatedAt?: unknown };
    if (parsed?.mode !== 'neon' && parsed?.mode !== 'firestore') return null;
    return {
      mode: parsed.mode,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
    };
  } catch {
    return null;
  }
}

export function getLastConfirmedDbBackendMode(): DbBackendMode | null {
  if (cachedMode) return cachedMode.mode;
  return readPersistedDbMode()?.mode ?? null;
}

export function syncDbBackendModeCache(mode: DbBackendMode, updatedAt?: string): void {
  cachedMode = { mode, updatedAt, fetchedAt: Date.now() };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        MODE_STORAGE_KEY,
        JSON.stringify({ mode, updatedAt: updatedAt || null, savedAt: Date.now() }),
      );
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function invalidateDbBackendModeCache(): void {
  cachedMode = null;
}

export async function fetchDbBackendModeState(forceRefresh = false): Promise<DbModeState> {
  if (!forceRefresh && cachedMode && Date.now() - cachedMode.fetchedAt < MODE_CACHE_TTL_MS) {
    return {
      ok: true,
      mode: cachedMode.mode,
      updatedAt: cachedMode.updatedAt,
      locked: true,
    };
  }
  const persisted = readPersistedDbMode();
  try {
    const res = await fetch(`/api/db/mode?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) {
      const fallback = cachedMode ?? persisted;
      return {
        ok: false,
        mode: fallback?.mode ?? 'firestore',
        updatedAt: fallback?.updatedAt,
        fromCache: Boolean(fallback),
      };
    }
    const data = (await res.json().catch(() => null)) as DbModeResponse | null;
    if (!data?.ok || (data.mode !== 'neon' && data.mode !== 'firestore')) {
      const fallback = cachedMode ?? persisted;
      return {
        ok: false,
        mode: fallback?.mode ?? 'firestore',
        updatedAt: fallback?.updatedAt,
        fromCache: Boolean(fallback),
      };
    }
    syncDbBackendModeCache(data.mode, data.updatedAt);
    return {
      ok: true,
      mode: data.mode,
      updatedAt: data.updatedAt,
      locked: true,
    };
  } catch {
    const fallback = cachedMode ?? persisted;
    return {
      ok: false,
      mode: fallback?.mode ?? 'firestore',
      updatedAt: fallback?.updatedAt,
      fromCache: Boolean(fallback),
    };
  }
}

export async function fetchDbBackendMode(forceRefresh = false): Promise<DbBackendMode> {
  const state = await fetchDbBackendModeState(forceRefresh);
  return state.mode;
}

export async function getMemberAuthHeader(): Promise<Record<string, string>> {
  try {
    const user = auth.currentUser;
    if (!user) return {};
    const idToken = await user.getIdToken();
    return idToken ? { Authorization: `Bearer ${idToken}` } : {};
  } catch {
    return {};
  }
}

export async function fetchNeonPublicPayouts(): Promise<
  Array<{
    id: string;
    memberName: string;
    maskedPhone: string;
    amount: number;
    createdAt: string;
  }> | null
> {
  try {
    const res = await fetch('/api/db/public/payouts');
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      payouts?: Array<{
        id: string;
        memberName: string;
        maskedPhone: string;
        amount: number;
        createdAt: string;
      }>;
    } | null;
    return data?.ok && Array.isArray(data.payouts) ? data.payouts : null;
  } catch {
    return null;
  }
}

export async function neonMemberGetProfile(): Promise<{
  status: number;
  data: NeonMemberProfileResponse | null;
}> {
  const headers = await getMemberAuthHeader();
  if (!headers.Authorization) return { status: 401, data: null };
  const res = await fetch('/api/db/member/profile', {
    headers,
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => null)) as NeonMemberProfileResponse | null;
  return { status: res.status, data };
}

export async function neonMemberPatchProfile(patch: {
  fullName?: string;
  phone?: string;
  packageId?: PackageId;
  lastOrderId?: string;
  activationStatus?: 'pending_payment';
}): Promise<{ ok: boolean; profile?: MemberProfile; error?: string }> {
  const headers = await getMemberAuthHeader();
  const res = await fetch('/api/db/member/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(patch),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    profile?: MemberProfile;
    error?: string;
  };
  return { ok: Boolean(res.ok && data.ok), profile: data.profile, error: data.error };
}

export async function neonMemberBootstrap(payload: {
  username: string;
  email?: string;
  fullName: string;
  phone: string;
  packageId: PackageId;
  invitedByCode?: string;
  watchedIds?: number[];
  profit?: number;
}): Promise<{
  ok: boolean;
  status: number;
  kind?: 'phone' | 'username';
  existingUsername?: string;
  profile?: MemberProfile;
  error?: string;
}> {
  const headers = await getMemberAuthHeader();
  const res = await fetch('/api/db/member/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    kind?: 'phone' | 'username';
    existingUsername?: string;
    profile?: MemberProfile;
    error?: string;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    status: res.status,
    kind: data.kind,
    existingUsername: data.existingUsername,
    profile: data.profile,
    error: data.error,
  };
}

export async function neonMemberActivate(
  orderId: string,
  packageId: PackageId,
): Promise<{
  ok: boolean;
  profile?: MemberProfile;
  commissionsCreated?: CommissionRecord[];
  error?: string;
}> {
  const headers = await getMemberAuthHeader();
  const res = await fetch('/api/db/member/activate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ orderId, packageId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    profile?: MemberProfile;
    commissionsCreated?: CommissionRecord[];
    error?: string;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    profile: data.profile,
    commissionsCreated: data.commissionsCreated,
    error: data.error,
  };
}

export async function neonMemberVideoReward(
  videoId: number,
  amount: number,
): Promise<{ ok: boolean; profile?: MemberProfile; error?: string }> {
  const headers = await getMemberAuthHeader();
  const res = await fetch('/api/db/member/video-reward', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ videoId, amount }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    profile?: MemberProfile;
    error?: string;
  };
  return { ok: Boolean(res.ok && data.ok), profile: data.profile, error: data.error };
}

export async function neonMemberClaimCommission(
  commissionId: string,
): Promise<{
  ok: boolean;
  commission?: CommissionRecord;
  profile?: MemberProfile;
  error?: string;
}> {
  const headers = await getMemberAuthHeader();
  const res = await fetch('/api/db/member/claim-commission', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ commissionId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    commission?: CommissionRecord;
    profile?: MemberProfile;
    error?: string;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    commission: data.commission,
    profile: data.profile,
    error: data.error,
  };
}

export async function neonMemberWithdraw(netAmount: number): Promise<{
  ok: boolean;
  withdrawal?: NeonWithdrawalRow;
  profile?: MemberProfile;
  error?: string;
}> {
  const headers = await getMemberAuthHeader();
  const res = await fetch('/api/db/member/withdraw', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ netAmount }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    withdrawal?: NeonWithdrawalRow;
    profile?: MemberProfile;
    error?: string;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    withdrawal: data.withdrawal,
    profile: data.profile,
    error: data.error,
  };
}

export async function neonAdminSetMode(
  adminToken: string,
  mode: DbBackendMode,
): Promise<{ ok: boolean; mode?: DbBackendMode; updatedAt?: string; error?: string }> {
  const res = await fetch('/api/db/admin/set-mode', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ mode }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    mode?: DbBackendMode;
    updatedAt?: string;
    error?: string;
  };
  if (res.ok && data.ok && (data.mode === 'neon' || data.mode === 'firestore')) {
    syncDbBackendModeCache(data.mode, data.updatedAt);
  }
  const fallbackErr = !res.ok
    ? `Seva imerudisha hitilafu (HTTP ${res.status}).`
    : 'Majibu ya seva hayajakamilika.';
  return {
    ok: Boolean(res.ok && data.ok),
    mode: data.mode,
    updatedAt: data.updatedAt,
    error: data.error || (res.ok && data.ok ? undefined : fallbackErr),
  };
}

export async function neonAdminGetOverview(
  adminToken: string,
): Promise<NeonAdminOverviewResponse | null> {
  const res = await fetch('/api/db/admin/overview', {
    headers: { Authorization: `Bearer ${adminToken}` },
    cache: 'no-store',
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as NeonAdminOverviewResponse | null;
  return data?.ok ? data : null;
}

export async function neonAdminWithdrawalDecision(
  adminToken: string,
  withdrawalId: string,
  decision: 'approved' | 'cancelled',
): Promise<{ ok: boolean; status?: number; withdrawal?: NeonWithdrawalRow; error?: string }> {
  const res = await fetch('/api/db/admin/withdrawal-decision', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ withdrawalId, decision }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    withdrawal?: NeonWithdrawalRow;
    error?: string;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    status: res.status,
    withdrawal: data.withdrawal,
    error: data.error,
  };
}

export async function neonAdminActivate(
  adminToken: string,
  uid: string,
  packageId: PackageId,
  orderId?: string,
): Promise<{
  ok: boolean;
  member?: MemberProfile;
  commissionsCreated?: CommissionRecord[];
  error?: string;
}> {
  const res = await fetch('/api/db/admin/activate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ uid, packageId, orderId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    member?: MemberProfile;
    commissionsCreated?: CommissionRecord[];
    error?: string;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    member: data.member,
    commissionsCreated: data.commissionsCreated,
    error: data.error,
  };
}

export async function neonAdminReconcileCommission(
  adminToken: string,
  uid: string,
  source: 'team' | 'ledger' = 'team',
): Promise<{
  ok: boolean;
  member?: MemberProfile;
  reconciliation?: {
    source: 'team' | 'ledger';
    beforeCommission: number;
    afterCommission: number;
    delta: number;
    teamExpectedTotal: number;
    ledgerClaimedTotal: number;
    reservedWithdrawals: number;
  };
  error?: string;
}> {
  const res = await fetch('/api/db/admin/reconcile-commission', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ uid, source }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    member?: MemberProfile;
    reconciliation?: {
      source: 'team' | 'ledger';
      beforeCommission: number;
      afterCommission: number;
      delta: number;
      teamExpectedTotal: number;
      ledgerClaimedTotal: number;
      reservedWithdrawals: number;
    };
    error?: string;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    member: data.member,
    reconciliation: data.reconciliation,
    error: data.error || (!res.ok ? `Hitilafu ya seva (HTTP ${res.status}).` : undefined),
  };
}

