import crypto from 'crypto';

const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID?.trim() || 'peta-hub-k3rp2';
const FIREBASE_ISSUER = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const MEMBER_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

let cachedCerts = null;
let cachedCertsExpiresAt = 0;

const authRateBuckets = new Map();

function getMemberSessionSecret() {
  const explicit = process.env.MEMBER_SESSION_SECRET?.trim();
  if (explicit && explicit.length >= 16) return explicit;
  const adminSecret = process.env.ADMIN_SESSION_SECRET?.trim();
  if (adminSecret && adminSecret.length >= 16) {
    return crypto.createHash('sha256').update(`member:${adminSecret}`, 'utf8').digest('hex');
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

export function hashMemberPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyMemberPassword(password, salt, storedHashHex) {
  if (!password || !salt || !storedHashHex) return false;
  try {
    const derived = crypto.scryptSync(String(password), String(salt), 64);
    const stored = Buffer.from(String(storedHashHex), 'hex');
    return derived.length === stored.length && crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export function signMemberToken(uid, username) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: uid,
      usr: username,
      typ: 'member',
      exp: Date.now() + MEMBER_TOKEN_TTL_MS,
    }),
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getMemberSessionSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyMemberToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getMemberSessionSecret())
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (
      !decoded ||
      decoded.typ !== 'member' ||
      typeof decoded.sub !== 'string' ||
      !decoded.sub ||
      typeof decoded.exp !== 'number' ||
      decoded.exp <= Date.now()
    ) {
      return null;
    }
    return { uid: decoded.sub, username: typeof decoded.usr === 'string' ? decoded.usr : '' };
  } catch {
    return null;
  }
}

export function extractBearerToken(req) {
  const header = req.headers?.authorization || req.headers?.Authorization || '';
  if (typeof header !== 'string') return '';
  if (!header.toLowerCase().startsWith('bearer ')) return '';
  return header.slice(7).trim();
}

export function requireMemberAuth(req) {
  const token = extractBearerToken(req);
  if (!token) return null;
  return verifyMemberToken(token);
}

export async function requireMemberAuthAsync(req) {
  const token = extractBearerToken(req);
  if (!token) return null;
  const hmacSession = verifyMemberToken(token);
  if (hmacSession) return hmacSession;
  try {
    const fb = await verifyFirebaseIdToken(token);
    if (!fb?.uid) return null;
    return { uid: fb.uid, username: '', viaFirebase: true };
  } catch {
    return null;
  }
}

async function getFirebasePublicCerts() {
  if (cachedCerts && Date.now() < cachedCertsExpiresAt) {
    return cachedCerts;
  }
  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Imeshindwa kupata vyeti vya uthibitisho wa Firebase.');
  }
  const certs = await res.json();
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(21600, Math.max(300, Number(maxAgeMatch[1]))) : 3600;
  cachedCerts = certs;
  cachedCertsExpiresAt = Date.now() + ttlSec * 1000;
  return certs;
}

export async function verifyFirebaseIdToken(idToken) {
  if (typeof idToken !== 'string') return null;
  const parts = idToken.trim().split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
  if (!payload || typeof payload.sub !== 'string' || !payload.sub) return null;
  if (payload.aud !== FIREBASE_PROJECT_ID || payload.iss !== FIREBASE_ISSUER) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

  const certs = await getFirebasePublicCerts();
  const pem = certs?.[header.kid];
  if (!pem || typeof pem !== 'string') return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const valid = verifier.verify(pem, Buffer.from(sigB64, 'base64url'));
  if (!valid) return null;

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email.toLowerCase() : null,
    emailVerified: payload.email_verified === true,
  };
}

export function checkAuthRateLimit(req, scope = 'auth', maxAttempts = 20, windowMs = 60_000) {
  const fwd = req.headers?.['x-forwarded-for'] || '';
  const ip =
    (typeof fwd === 'string' ? fwd.split(',')[0].trim() : '') ||
    req.socket?.remoteAddress ||
    'unknown';
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const entry = authRateBuckets.get(key);
  if (authRateBuckets.size > 2000) {
    for (const [k, v] of authRateBuckets) {
      if (now > v.resetAt) authRateBuckets.delete(k);
    }
  }
  if (!entry || now > entry.resetAt) {
    authRateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) return false;
  entry.count += 1;
  return true;
}

export function hashPhoneRefLock(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  const normalized = /^255[67]\d{8}$/.test(digits)
    ? digits
    : /^0[67]\d{8}$/.test(digits)
      ? `255${digits.slice(1)}`
      : digits;
  const pepper = process.env.PHONE_LOCK_PEPPER?.trim() || 'adscenter_reflock_v1:';
  return crypto.createHash('sha256').update(`${pepper}${normalized}`, 'utf8').digest('hex');
}
