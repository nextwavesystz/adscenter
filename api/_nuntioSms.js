import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getRequestIp } from './_adminAuth.js';
import { isSharedKvConfigured, kvGetJson, kvSetJson } from './_kv.js';
import { normalizeTzMsisdn } from './_selcom.js';

const NUNTIO_SEND_URL = 'https://nuntio.africa/api/v1/sms/send';
const DEFAULT_NUNTIO_SENDER_ID = 'NEXTWAVETZ';
const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const NUNTIO_LAST_STATUS_KV_KEY = 'adscenter:nuntio_last_status';

export const WELCOME_SIGNUP_SMS_TEXT =
  'Hongera!! USAJILI WAKO UMEKAMILIKA! \n' +
  'Hatua ya mwisho ni \n' +
  'KUKAMILISHA MALIPO ili kumaliza kufungua account na kuanza kunufaika na mfumo wetu. \n' +
  '@AdsCenter2026';

const sentWelcomeUids = new Set();
const welcomeSmsIpAttempts = new Map();
let cachedCerts = null;
let cachedCertsExpiresAt = 0;
let lastNuntioStatusMem = null;

export function getNuntioSenderId() {
  const envSender = process.env.NUNTIO_SENDER_ID?.trim();
  const raw = envSender || DEFAULT_NUNTIO_SENDER_ID;
  return raw.replace(/[^A-Za-z0-9]/g, '').slice(0, 11) || DEFAULT_NUNTIO_SENDER_ID;
}

export function isNuntioConfigured() {
  return Boolean(getNuntioCredentials());
}

function getNuntioCredentials() {
  const apiKey = process.env.NUNTIO_API_KEY?.trim() || '';
  const apiSecret = process.env.NUNTIO_API_SECRET?.trim() || '';
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret };
}

function readFirebaseConfig() {
  const candidates = [
    new URL('../firebase-applet-config.json', import.meta.url),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];
  for (const candidate of candidates) {
    try {
      const raw = fs.readFileSync(candidate, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // Try next path candidate
    }
  }
  return {};
}

function getFirebaseProjectId() {
  const envProj = process.env.FIREBASE_PROJECT_ID?.trim();
  if (envProj) return envProj;
  const cfg = readFirebaseConfig();
  return typeof cfg?.projectId === 'string' ? cfg.projectId.trim() : '';
}

function getFirebaseWebApiKey() {
  const envKey = process.env.FIREBASE_WEB_API_KEY?.trim();
  if (envKey) return envKey;
  const cfg = readFirebaseConfig();
  return typeof cfg?.apiKey === 'string' ? cfg.apiKey.trim() : '';
}

function maskPhoneForStatus(msisdn) {
  if (!msisdn || msisdn.length < 9) return '---';
  return `+${msisdn.slice(0, 6)}***${msisdn.slice(-3)}`;
}

async function recordLastNuntioStatusAsync(entry) {
  lastNuntioStatusMem = entry;
  if (isSharedKvConfigured()) {
    await kvSetJson(NUNTIO_LAST_STATUS_KV_KEY, entry).catch(() => {});
  }
}

export async function getLastNuntioStatusAsync() {
  if (lastNuntioStatusMem) return lastNuntioStatusMem;
  if (isSharedKvConfigured()) {
    const stored = await kvGetJson(NUNTIO_LAST_STATUS_KV_KEY).catch(() => null);
    if (stored && typeof stored === 'object') {
      lastNuntioStatusMem = stored;
      return stored;
    }
  }
  return null;
}

export function checkWelcomeSmsRateLimit(req) {
  const ip = getRequestIp(req);
  const now = Date.now();
  const entry = welcomeSmsIpAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    welcomeSmsIpAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 12) {
    return false;
  }
  entry.count += 1;
  return true;
}

async function fetchGoogleSecureTokenCerts() {
  const now = Date.now();
  if (cachedCerts && now < cachedCertsExpiresAt) {
    return cachedCerts;
  }
  const res = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
    signal: AbortSignal.timeout(3500),
  });
  if (!res.ok) return null;
  const certs = await res.json().catch(() => null);
  if (!certs || typeof certs !== 'object') return null;

  const cacheCtrl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheCtrl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(21600, Math.max(300, Number(maxAgeMatch[1]))) : 3600;
  cachedCerts = certs;
  cachedCertsExpiresAt = now + ttlSec * 1000;
  return certs;
}

function decodeBase64UrlJson(segment) {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

async function verifyFirebaseIdTokenLocally(idToken, projectId) {
  if (!projectId) return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  if (!header || !payload || header.alg !== 'RS256' || typeof header.kid !== 'string') {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof payload.sub !== 'string' ||
    payload.sub.length < 6 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec - 30 ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300
  ) {
    return null;
  }

  const certs = await fetchGoogleSecureTokenCerts().catch(() => null);
  const pem = certs?.[header.kid];
  if (typeof pem !== 'string') return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValid = verifier.verify(pem, Buffer.from(sigB64, 'base64url'));
  return isValid ? payload.sub : null;
}

async function verifyFirebaseIdToken(idToken) {
  if (!idToken || idToken.length > 4096) return null;

  const projectId = getFirebaseProjectId();
  if (projectId) {
    try {
      const localUid = await verifyFirebaseIdTokenLocally(idToken, projectId);
      if (localUid) return localUid;
    } catch {
      // Fall through to Identity Toolkit lookup
    }
  }

  const apiKey = getFirebaseWebApiKey();
  if (!apiKey) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const uid = json?.users?.[0]?.localId;
    return typeof uid === 'string' && uid.length >= 6 ? uid : null;
  } catch {
    return null;
  }
}

async function hasSentWelcomeForUid(uid) {
  if (sentWelcomeUids.has(uid)) return true;
  if (isSharedKvConfigured()) {
    const stored = await kvGetJson(`adscenter:welcome_sms_uid:${uid}`);
    if (stored && stored.sent) {
      sentWelcomeUids.add(uid);
      return true;
    }
  }
  return false;
}

async function markSentWelcomeForUid(uid) {
  sentWelcomeUids.add(uid);
  if (sentWelcomeUids.size > 5000) {
    const first = sentWelcomeUids.values().next().value;
    if (first) sentWelcomeUids.delete(first);
  }
  if (isSharedKvConfigured()) {
    await kvSetJson(`adscenter:welcome_sms_uid:${uid}`, {
      sent: true,
      at: new Date().toISOString(),
    });
  }
}

function extractNuntioError(data, httpStatus) {
  const parts = [];
  if (typeof data?.error_code === 'string' && data.error_code.trim()) {
    parts.push(data.error_code.trim());
  } else if (typeof data?.error === 'string' && data.error.trim()) {
    parts.push(data.error.trim());
  }

  if (typeof data?.error_message === 'string' && data.error_message.trim()) {
    parts.push(data.error_message.trim());
  } else if (typeof data?.message === 'string' && data.message.trim()) {
    parts.push(data.message.trim());
  }

  if (data?.errors && typeof data.errors === 'object') {
    const fieldMsgs = Object.entries(data.errors)
      .flatMap(([k, v]) => (Array.isArray(v) ? v.map((msg) => `${k}: ${msg}`) : [`${k}: ${String(v)}`]))
      .slice(0, 3);
    if (fieldMsgs.length > 0) {
      parts.push(fieldMsgs.join(' · '));
    }
  }

  const combined = parts.filter(Boolean).join(' — ');
  return combined || `HTTP ${httpStatus}`;
}

async function sendNuntioRequest(creds, { to, message, from }) {
  const payload = { to, message };
  if (from) {
    payload.from = from;
  }

  const res = await fetch(NUNTIO_SEND_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-API-Key': creds.apiKey,
      'X-API-Secret': creds.apiSecret,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });

  const data = await res.json().catch(() => ({}));
  return { httpStatus: res.status, ok: res.ok && data?.success !== false, data };
}

async function sendViaNuntio({ msisdn, message, senderId }) {
  const creds = getNuntioCredentials();
  if (!creds) {
    return { ok: false, configured: false, error: 'NUNTIO_API_KEY na NUNTIO_API_SECRET hazijawekwa.' };
  }

  const cleanSender = (senderId || getNuntioSenderId()).trim().slice(0, 11);
  let attempt = await sendNuntioRequest(creds, {
    to: msisdn,
    message,
    from: cleanSender,
  });

  let senderFallbackUsed = false;
  let senderWarning = null;

  // If explicit sender name returns invalid_sender, retry once with account default sender so SMS still delivers
  if (
    !attempt.ok &&
    attempt.httpStatus === 422 &&
    (attempt.data?.error === 'invalid_sender' || attempt.data?.errors?.from)
  ) {
    senderWarning = `Sender ID "${cleanSender}" haijakubaliwa bado kwenye Nuntio (${extractNuntioError(attempt.data, attempt.httpStatus)}).`;
    const fallbackAttempt = await sendNuntioRequest(creds, {
      to: msisdn,
      message,
      from: '',
    });
    if (fallbackAttempt.ok) {
      attempt = fallbackAttempt;
      senderFallbackUsed = true;
    }
  }

  if (!attempt.ok) {
    const errMsg = extractNuntioError(attempt.data, attempt.httpStatus);
    await recordLastNuntioStatusAsync({
      ok: false,
      at: new Date().toISOString(),
      phoneMasked: maskPhoneForStatus(msisdn),
      senderId: cleanSender,
      httpStatus: attempt.httpStatus,
      error: errMsg,
    });
    return {
      ok: false,
      configured: true,
      httpStatus: attempt.httpStatus,
      senderId: cleanSender,
      error: errMsg,
      errorCode: attempt.data?.error_code || attempt.data?.error || null,
    };
  }

  const deliveredSender =
    typeof attempt.data?.sender_id === 'string' && attempt.data.sender_id.trim()
      ? attempt.data.sender_id.trim()
      : cleanSender;
  const approvedSenders = Array.isArray(attempt.data?.approved_senders)
    ? attempt.data.approved_senders.filter((s) => typeof s === 'string')
    : undefined;

  const statusObj = {
    ok: true,
    at: new Date().toISOString(),
    phoneMasked: maskPhoneForStatus(msisdn),
    senderId: deliveredSender,
    status: attempt.data?.status ?? 'sent',
    messageId: attempt.data?.message_id ?? null,
    httpStatus: attempt.httpStatus,
    senderFallbackUsed,
    senderWarning,
    approvedSenders,
  };
  await recordLastNuntioStatusAsync(statusObj);

  return {
    ok: true,
    configured: true,
    messageId: attempt.data?.message_id ?? null,
    status: attempt.data?.status ?? 'sent',
    senderId: deliveredSender,
    senderFallbackUsed,
    senderWarning,
    approvedSenders,
    segments: attempt.data?.segments ?? null,
    cost: attempt.data?.cost ?? null,
  };
}

export async function dispatchWelcomeSignupSms({ idToken, phone }) {
  const creds = getNuntioCredentials();
  if (!creds) {
    return { statusCode: 200, body: { ok: false, configured: false, skipped: true } };
  }

  const uid = await verifyFirebaseIdToken(idToken);
  if (!uid) {
    return { statusCode: 401, body: { ok: false, error: 'Uthibitisho wa akaunti unahitajika.' } };
  }

  const msisdn = normalizeTzMsisdn(phone);
  if (!msisdn) {
    return { statusCode: 400, body: { ok: false, error: 'Namba ya simu si sahihi.' } };
  }

  if (await hasSentWelcomeForUid(uid)) {
    return { statusCode: 200, body: { ok: true, duplicate: true, configured: true } };
  }

  try {
    const result = await sendViaNuntio({
      msisdn,
      message: WELCOME_SIGNUP_SMS_TEXT,
      senderId: getNuntioSenderId(),
    });
    if (result.ok) {
      await markSentWelcomeForUid(uid);
    }
    return { statusCode: 200, body: result };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Hitilafu ya mtandao';
    await recordLastNuntioStatusAsync({
      ok: false,
      at: new Date().toISOString(),
      phoneMasked: maskPhoneForStatus(msisdn),
      senderId: getNuntioSenderId(),
      error: errMsg,
    });
    return {
      statusCode: 200,
      body: { ok: false, configured: true, error: errMsg },
    };
  }
}

export async function dispatchAdminTestNuntioSms({ phone, message, senderId }) {
  const creds = getNuntioCredentials();
  if (!creds) {
    return {
      statusCode: 200,
      body: {
        ok: false,
        configured: false,
        senderId: getNuntioSenderId(),
        error: 'NUNTIO_API_KEY na NUNTIO_API_SECRET hazijawekwa kwenye seva.',
      },
    };
  }

  const msisdn = normalizeTzMsisdn(phone);
  if (!msisdn) {
    return {
      statusCode: 400,
      body: {
        ok: false,
        configured: true,
        error: 'Weka namba sahihi ya simu ya Tanzania (mfano 07XXXXXXXX au +2557XXXXXXXX).',
      },
    };
  }

  const cleanMessage =
    typeof message === 'string' && message.trim().length >= 5
      ? message.trim().slice(0, 600)
      : WELCOME_SIGNUP_SMS_TEXT;

  try {
    const result = await sendViaNuntio({
      msisdn,
      message: cleanMessage,
      senderId: senderId || getNuntioSenderId(),
    });
    return { statusCode: 200, body: result };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Hitilafu ya mtandao';
    return {
      statusCode: 200,
      body: { ok: false, configured: true, error: errMsg },
    };
  }
}
