import crypto from 'crypto';
import path from 'path';
import {
  getWritableDataDir,
  isSharedKvConfigured,
  kvGetJson,
  kvSetJson,
  safeReadJsonFile,
  safeWriteJsonFile,
} from './_kv';
import type { VercelRequest } from './_selcom';

const ADMIN_AUTH_FILE = path.join(getWritableDataDir(), 'admin-auth.json');
const ADMIN_AUTH_KV_KEY = 'adscenter:admin_auth_v1';
const ADMIN_REVOKED_KV_KEY = 'adscenter:admin_revoked_jtis_v1';
const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

const revokedAdminTokens = new Set<string>();
const adminLoginAttempts = new Map<string, { count: number; resetAt: number }>();

export interface StoredAdminAuth {
  username: string;
  salt: string;
  hash: string;
  createdAt: string;
  updatedAt: string;
}

export function hashSha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function safeEqualText(a: string, b: string): boolean {
  return crypto.timingSafeEqual(hashSha256(a), hashSha256(b));
}

function getAdminSessionSecret(): string {
  const explicit = process.env.ADMIN_SESSION_SECRET?.trim();
  if (explicit && explicit.length >= 16) return explicit;
  // Deterministic fallback across serverless instances derived from server secrets
  const seed = [
    process.env.ADMIN_PASSWORD?.trim() || '',
    process.env.SELCOM_API_SECRET?.trim() || '',
    process.env.GEMINI_API_KEY?.trim() || '',
    process.env.SMS_WEBHOOK_SECRET?.trim() || '',
    'adscenter-vercel-admin-session-v1',
  ].join('|');
  return crypto.createHash('sha256').update(seed, 'utf8').digest('hex');
}

export function getEnvAdminConfig(): { username: string; password: string } | null {
  const username = process.env.ADMIN_USERNAME?.trim() || '';
  const password = process.env.ADMIN_PASSWORD?.trim() || '';
  if (username.length >= 3 && password.length >= 6) {
    return { username, password };
  }
  return null;
}

export async function readStoredAdminAuthAsync(): Promise<StoredAdminAuth | null> {
  if (isSharedKvConfigured()) {
    const kv = await kvGetJson<StoredAdminAuth>(ADMIN_AUTH_KV_KEY);
    if (kv && typeof kv.username === 'string' && typeof kv.salt === 'string' && typeof kv.hash === 'string') {
      return kv;
    }
  }
  const local = safeReadJsonFile<Partial<StoredAdminAuth>>(ADMIN_AUTH_FILE);
  if (
    local &&
    typeof local.username === 'string' &&
    typeof local.salt === 'string' &&
    typeof local.hash === 'string'
  ) {
    return local as StoredAdminAuth;
  }
  return null;
}

export async function writeStoredAdminAuthAsync(
  username: string,
  password: string,
): Promise<StoredAdminAuth> {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  const now = new Date().toISOString();
  const existing = await readStoredAdminAuthAsync();
  const record: StoredAdminAuth = {
    username,
    salt,
    hash,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  safeWriteJsonFile(ADMIN_AUTH_FILE, record);
  if (isSharedKvConfigured()) {
    await kvSetJson(ADMIN_AUTH_KV_KEY, record);
  }
  return record;
}

export async function isAdminConfiguredAsync(): Promise<boolean> {
  if (getEnvAdminConfig()) return true;
  const stored = await readStoredAdminAuthAsync();
  return Boolean(stored);
}

export async function verifyAdminPasswordAsync(
  username: string,
  password: string,
): Promise<{ ok: boolean; canonicalUsername?: string }> {
  const envCfg = getEnvAdminConfig();
  if (envCfg) {
    const userMatch = safeEqualText(username, envCfg.username);
    const passMatch = safeEqualText(password, envCfg.password);
    return userMatch && passMatch ? { ok: true, canonicalUsername: envCfg.username } : { ok: false };
  }

  const stored = await readStoredAdminAuthAsync();
  if (!stored) return { ok: false };

  const userMatch = safeEqualText(username, stored.username);
  const derived = crypto.scryptSync(password, stored.salt, 64);
  const storedBuf = Buffer.from(stored.hash, 'hex');
  const passMatch = derived.length === storedBuf.length && crypto.timingSafeEqual(derived, storedBuf);

  return userMatch && passMatch ? { ok: true, canonicalUsername: stored.username } : { ok: false };
}

export function signAdminToken(username: string): { token: string; expiresAt: number; jti: string } {
  const expiresAt = Date.now() + ADMIN_TOKEN_TTL_MS;
  const jti = crypto.randomBytes(12).toString('hex');
  const payload = Buffer.from(JSON.stringify({ sub: username, jti, exp: expiresAt })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAdminSessionSecret())
    .update(payload)
    .digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt, jti };
}

export async function verifyAdminTokenAsync(
  token: string,
): Promise<{ sub: string; jti: string; exp: number } | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getAdminSessionSecret())
    .update(payload)
    .digest('base64url');
  if (!safeEqualText(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: unknown;
      jti?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.sub !== 'string' ||
      typeof parsed.jti !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (parsed.exp <= Date.now() || revokedAdminTokens.has(parsed.jti)) {
      return null;
    }
    if (isSharedKvConfigured()) {
      const revoked = await kvGetJson<string[]>(ADMIN_REVOKED_KV_KEY);
      if (Array.isArray(revoked) && revoked.includes(parsed.jti)) {
        return null;
      }
    }
    return { sub: parsed.sub, jti: parsed.jti, exp: parsed.exp };
  } catch {
    return null;
  }
}

export async function revokeAdminTokenAsync(jti: string): Promise<void> {
  revokedAdminTokens.add(jti);
  if (isSharedKvConfigured()) {
    const current = (await kvGetJson<string[]>(ADMIN_REVOKED_KV_KEY)) ?? [];
    const next = [...new Set([jti, ...current])].slice(0, 100);
    await kvSetJson(ADMIN_REVOKED_KV_KEY, next);
  }
}

export function getRequestIp(req: VercelRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function checkAdminRateLimit(req: VercelRequest): boolean {
  const ip = getRequestIp(req);
  const now = Date.now();
  const entry = adminLoginAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    adminLoginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 8) {
    return false;
  }
  entry.count += 1;
  return true;
}

export function clearAdminRateLimit(req: VercelRequest): void {
  adminLoginAttempts.delete(getRequestIp(req));
}

export async function requireAdminAuthAsync(
  req: VercelRequest,
): Promise<{ username: string; jti: string; exp: number } | null> {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  const verified = await verifyAdminTokenAsync(token);
  if (!verified) return null;
  return { username: verified.sub, jti: verified.jti, exp: verified.exp };
}
