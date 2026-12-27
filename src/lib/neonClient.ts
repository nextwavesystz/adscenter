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

const MODE_CACHE_TTL_MS = 15_000;
let cachedMode: { mode: DbBackendMode; fetchedAt: number } | null = null;

export function invalidateDbBackendModeCache(): void {
  cachedMode = null;
}

export async function fetchDbBackendMode(forceRefresh = false): Promise<DbBackendMode> {
  if (!forceRefresh && cachedMode && Date.now() - cachedMode.fetchedAt < MODE_CACHE_TTL_MS) {
    return cachedMode.mode;
  }
  try {
    const res = await fetch('/api/db/mode', { cache: 'no-store' });
    if (!res.ok) return 'firestore';
    const data = (await res.json().catch(() => null)) as DbModeResponse | null;
    const mode: DbBackendMode = data?.mode === 'neon' ? 'neon' : 'firestore';
    cachedMode = { mode, fetchedAt: Date.now() };
    return mode;
  } catch {
    return 'firestore';
  }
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
): Promise<{ ok: boolean; mode?: DbBackendMode; error?: string }> {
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
    error?: string;
  };
  if (res.ok && data.ok) {
    cachedMode = { mode: data.mode === 'neon' ? 'neon' : 'firestore', fetchedAt: Date.now() };
  }
  return { ok: Boolean(res.ok && data.ok), mode: data.mode, error: data.error };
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
