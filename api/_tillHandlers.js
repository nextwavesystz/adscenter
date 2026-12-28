import { getRequestIp, safeEqualText } from './_adminAuth.js';
import { checkWelcomeSmsRateLimit, dispatchWelcomeSignupSms } from './_nuntioSms.js';
import { normalizeTzMsisdn, readJsonBody } from './_selcom.js';
import {
  getTillWebhookSecretAsync,
  ingestTillSmsAsync,
  matchAndClaimTillPaymentAsync,
} from './_tillSms.js';

function parseQuery(req) {
  const result = {};
  if (req.query) {
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === 'string') result[k] = v;
      else if (Array.isArray(v) && typeof v[0] === 'string') result[k] = v[0];
    }
  }
  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    parsed.searchParams.forEach((v, k) => {
      if (!(k in result)) result[k] = v;
    });
  } catch {
    // Ignore URL parse edge case
  }
  return result;
}

async function readFlexiblePayload(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? parsed : { message: req.body };
    } catch {
      return { message: req.body };
    }
  }

  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(raw);
    const out = {};
    params.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }

  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { message: raw };
  } catch {
    return { message: raw };
  }
}

export async function handleTillSmsWebhook(req, res) {
  try {
    const rawBodyObj = await readFlexiblePayload(req);
    const q = parseQuery(req);

    const hSms = req.headers['x-sms-secret'];
    const hWebhook = req.headers['x-webhook-secret'];
    const hAuth = req.headers.authorization;
    const headerSecret =
      (typeof hSms === 'string' && hSms.trim()) ||
      (typeof hWebhook === 'string' && hWebhook.trim()) ||
      (typeof hAuth === 'string' && hAuth.startsWith('Bearer ') ? hAuth.slice(7).trim() : '');
    const querySecret = (q.secret || '').trim();
    const bodySecret = typeof rawBodyObj.secret === 'string' ? rawBodyObj.secret.trim() : '';
    const providedSecret = headerSecret || querySecret || bodySecret;

    const { secret } = await getTillWebhookSecretAsync();
    if (!providedSecret || !safeEqualText(providedSecret, secret)) {
      res.status(401).json({ ok: false, error: 'Ufunguo wa webhook (secret) si sahihi.' });
      return;
    }

    const knownMsgCandidate =
      rawBodyObj.message ??
      rawBodyObj.text ??
      rawBodyObj.body ??
      rawBodyObj.sms ??
      rawBodyObj.content ??
      rawBodyObj.msg ??
      rawBodyObj.payload ??
      rawBodyObj.data ??
      rawBodyObj.fullMessage ??
      q.message ??
      q.text ??
      q.body ??
      q.sms ??
      q.content ??
      q.msg;

    let rawMessage = typeof knownMsgCandidate === 'string' ? knownMsgCandidate.trim() : '';
    if (!rawMessage) {
      for (const [k, v] of Object.entries(rawBodyObj)) {
        if (/secret|token|password/i.test(k)) continue;
        if (typeof v === 'string' && v.trim().length > rawMessage.length) {
          rawMessage = v.trim();
        }
      }
    }

    const senderCandidate =
      rawBodyObj.sender ?? rawBodyObj.from ?? rawBodyObj.address ?? q.sender ?? q.from ?? 'Simu';
    let sender = typeof senderCandidate === 'string' ? senderCandidate.trim() : 'Simu';
    const fromPrefixMatch = rawMessage.match(/^From\s*:\s*([^\r\n]+)\r?\n([\s\S]+)$/i);
    if (fromPrefixMatch?.[1] && fromPrefixMatch?.[2]) {
      if (sender === 'Simu') sender = fromPrefixMatch[1].trim().slice(0, 64);
      rawMessage = fromPrefixMatch[2].trim();
    }

    if (rawMessage.length < 5 || rawMessage.length > 1200) {
      res.status(400).json({ ok: false, error: 'Ujumbe wa SMS haupo au ni mfupi mno.' });
      return;
    }

    const { record, duplicate } = await ingestTillSmsAsync({ rawMessage, sender });
    res.status(200).json({
      ok: true,
      id: record.id,
      duplicate,
      status: record.status,
      parsed: record.parsed,
    });
  } catch {
    res.status(500).json({ ok: false, error: 'Hitilafu ya seva wakati wa kupokea SMS.' });
  }
}

const tillVerifyIpAttempts = new Map();
const tillVerifyUserAttempts = new Map();

function bumpRateBucket(map, key, maxCount, windowMs) {
  const now = Date.now();
  const entry = map.get(key);
  if (!entry || entry.resetAt <= now) {
    map.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxCount) {
    return false;
  }
  entry.count += 1;
  return true;
}

function checkTillVerifyRateLimit(req, username = '') {
  const ip = getRequestIp(req);
  const windowMs = 15 * 60 * 1000;
  // High per-IP ceiling so mobile carriers (Vodacom/Airtel/Yas CGNAT) don't block unrelated members
  if (!bumpRateBucket(tillVerifyIpAttempts, ip, 250, windowMs)) {
    return false;
  }
  const cleanUser = String(username || '').trim().toLowerCase();
  if (cleanUser) {
    return bumpRateBucket(tillVerifyUserAttempts, `${ip}:${cleanUser}`, 30, windowMs);
  }
  return true;
}

export async function handleTillVerifyClaim(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req);

    const reference =
      typeof body?.reference === 'string' ? body.reference.trim().slice(0, 300) : '';
    const payerPhone =
      typeof body?.payerPhone === 'string' ? body.payerPhone.trim().slice(0, 24) : '';
    const fullName =
      typeof body?.fullName === 'string' ? body.fullName.trim().slice(0, 80) : '';
    const packageId = typeof body?.packageId === 'string' ? body.packageId.trim() : '';
    const username =
      typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';

    if (!checkTillVerifyRateLimit(req, username)) {
      res.status(429).json({
        verified: false,
        error: 'Umejaribu kukagua mara nyingi sana. Subiri kidogo kisha jaribu tena.',
      });
      return;
    }

    if (packageId !== 'starter' && packageId !== 'pro' && packageId !== 'vip') {
      res.status(400).json({ verified: false, error: 'Package iliyochaguliwa si sahihi.' });
      return;
    }
    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      res.status(400).json({ verified: false, error: 'Username ya akaunti si sahihi.' });
      return;
    }
    if (reference.length < 3 && !normalizeTzMsisdn(payerPhone)) {
      res.status(400).json({
        verified: false,
        error: 'Weka Jina la aliyelipa, namba ya simu iliyolipia, au Ref.',
      });
      return;
    }

    const match = await matchAndClaimTillPaymentAsync({
      reference,
      payerPhone,
      fullName,
      packageId,
      username,
    });

    if (!match.verified) {
      res.status(200).json({ verified: false, reason: match.reason || 'no_match' });
      return;
    }

    res.status(200).json(match);
  } catch {
    res.status(500).json({ verified: false, error: 'Imeshindwa kuhakiki malipo ya Till.' });
  }
}

export async function handleTillWelcomeSms(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  if (!checkWelcomeSmsRateLimit(req)) {
    res.status(429).json({ ok: false, error: 'Maombi mengi sana. Subiri kidogo.' });
    return;
  }

  try {
    const authHeader = req.headers.authorization;
    const idToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
    const body = await readJsonBody(req);
    const phone = typeof body?.phone === 'string' ? body.phone.trim().slice(0, 24) : '';

    const result = await dispatchWelcomeSignupSms({ idToken, phone });
    res.status(result.statusCode).json(result.body);
  } catch {
    res.status(200).json({ ok: false, error: 'Imeshindwa kutuma SMS ya karibu.' });
  }
}

