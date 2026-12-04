import fs from 'fs';
import path from 'path';
import { getRequestIp } from './_adminAuth.js';
import { isSharedKvConfigured, kvGetJson, kvSetJson } from './_kv.js';
import { normalizeTzMsisdn } from './_selcom.js';

const NUNTIO_SEND_URL = 'https://nuntio.africa/api/v1/sms/send';

export const WELCOME_SIGNUP_SMS_TEXT =
  'Hongera!! USAJILI WAKO UMEKAMILIKA! \n' +
  'Hatua ya mwisho ni \n' +
  'KUKAMILISHA MALIPO ili kumaliza kufungua account na kuanza kunufaika na mfumo wetu. \n' +
  '@AdsCenter2026';

const sentWelcomeUids = new Set();
const welcomeSmsIpAttempts = new Map();

function getNuntioCredentials() {
  const apiKey = process.env.NUNTIO_API_KEY?.trim() || '';
  const apiSecret = process.env.NUNTIO_API_SECRET?.trim() || '';
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret };
}

function getFirebaseWebApiKey() {
  const envKey = process.env.FIREBASE_WEB_API_KEY?.trim();
  if (envKey) return envKey;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed && typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
        return parsed.apiKey.trim();
      }
    }
  } catch {
    // Ignore file read issues
  }
  return '';
}

export function checkWelcomeSmsRateLimit(req) {
  const ip = getRequestIp(req);
  const now = Date.now();
  const entry = welcomeSmsIpAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    welcomeSmsIpAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 8) {
    return false;
  }
  entry.count += 1;
  return true;
}

async function verifyFirebaseIdToken(idToken) {
  const apiKey = getFirebaseWebApiKey();
  if (!apiKey || !idToken || idToken.length > 4096) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(3500),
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
    const res = await fetch(NUNTIO_SEND_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': creds.apiKey,
        'X-API-Secret': creds.apiSecret,
      },
      body: JSON.stringify({
        to: msisdn,
        message: WELCOME_SIGNUP_SMS_TEXT,
      }),
      signal: AbortSignal.timeout(4500),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.success === false) {
      const errMsg =
        (typeof data?.error === 'string' && data.error) ||
        (typeof data?.message === 'string' && data.message) ||
        `HTTP ${res.status}`;
      return {
        statusCode: 200,
        body: { ok: false, configured: true, error: errMsg },
      };
    }

    await markSentWelcomeForUid(uid);
    return {
      statusCode: 200,
      body: {
        ok: true,
        configured: true,
        messageId: data?.message_id ?? null,
        status: data?.status ?? 'sent',
      },
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Hitilafu ya mtandao';
    return {
      statusCode: 200,
      body: { ok: false, configured: true, error: errMsg },
    };
  }
}
