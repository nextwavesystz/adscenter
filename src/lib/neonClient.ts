import { auth } from './firebase';

export type DbBackendMode = 'firestore' | 'neon';

export interface DbModeResponse {
  ok: boolean;
  mode: DbBackendMode;
  updatedAt?: string;
}

export async function fetchDbBackendMode(): Promise<DbBackendMode> {
  try {
    const res = await fetch('/api/db/mode', { cache: 'no-store' });
    if (!res.ok) return 'firestore';
    const data = (await res.json().catch(() => null)) as DbModeResponse | null;
    return data?.mode === 'neon' ? 'neon' : 'firestore';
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
