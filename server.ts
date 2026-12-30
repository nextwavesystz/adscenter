import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import type { Request, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  executeSelcomCheckoutPush,
  fetchSelcomOrderStatus,
  getLastSelcomCheckoutAsync,
  getSelcomBaseUrl,
  getSelcomCredentials,
  getSelcomUrlIssue,
  isSelcomRelayEnabled,
  normalizeTzMsisdn,
  PACKAGE_PRICES,
  resolvePublicHttpsOrigin,
} from './api/_selcom.js';
import {
  getTillWebhookSecret,
  ingestMultipleTillSms,
  ingestTillSms,
  listTillSmsRecords,
  markTillSmsRecordClaimed,
  matchAndClaimTillPayment,
  rotateTillWebhookSecret,
  setTillSmsRecordStatus,
} from './api/_tillSms.js';
import {
  checkWelcomeSmsRateLimit,
  dispatchAdminTestNuntioSms,
  dispatchWelcomeSignupSms,
  getLastNuntioStatusAsync,
  getNuntioSenderId,
  isNuntioConfigured,
} from './api/_nuntioSms.js';
import {
  getNeonStatusAsync,
  importNeonBatchAsync,
  initNeonSchemaAsync,
} from './api/_neonDb.js';
import { handleAdminSelcomLookup } from './api/_adminHandlers.js';
import {
  handleDbAdminActivate,
  handleDbAdminAudit,
  handleDbAdminClawback,
  handleDbAdminDeactivate,
  handleDbAdminDeleteMember,
  handleDbAdminOverview,
  handleDbAdminReassignSponsor,
  handleDbAdminReconcileCommission,
  handleDbAdminRepairBalance,
  handleDbAdminSetMode,
  handleDbAdminWithdrawalDecision,
  handleDbCheckReferral,
  handleDbClaimCommission,
  handleDbFirebaseExchange,
  handleDbHealth,
  handleDbLogin,
  handleDbMemberActivate,
  handleDbMemberBootstrap,
  handleDbMemberProfile,
  handleDbMemberWithdraw,
  handleDbModeGet,
  handleDbPublicPayouts,
  handleDbRegister,
  handleDbVideoReward,
} from './api/_neonApi.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const TTS_MODEL = 'gemini-3.8-flash-tts';
const VOICE_NAME = 'Kore';
const VOICE_STYLE =
  'Soft, calm, warm, silky young Tanzanian female voice speaking fluent Swahili at a relaxed, unhurried, smooth pace. Gentle, poised, and trustworthy tone with natural comma pauses — never over-excited, rushed, or loud; effortlessly engaging so the listener feels relaxed and hooked.';

// Cache generated WAV audio per text+voice in memory so repeat plays are instant
const audioCache = new Map<string, Buffer>();
// Track Selcom order status updates received via webhook or polling
const selcomOrders = new Map<string, { status: string; amount: number; phone: string; packageId: string; updatedAt: string }>();

// Admin security state (HMAC session secret + scrypt credentials store + rate limiting)
const ADMIN_AUTH_DIR = path.resolve(__dirname, '.data');
const ADMIN_AUTH_FILE = path.join(ADMIN_AUTH_DIR, 'admin-auth.json');
const ADMIN_SESSION_SECRET = (() => {
  const explicit = process.env.ADMIN_SESSION_SECRET?.trim();
  if (explicit && explicit.length >= 16) return explicit;
  const seed = [
    process.env.ADMIN_PASSWORD?.trim() || '',
    process.env.SELCOM_API_SECRET?.trim() || '',
    process.env.GEMINI_API_KEY?.trim() || '',
    process.env.SMS_WEBHOOK_SECRET?.trim() || '',
    'adscenter-vercel-admin-session-v1',
  ].join('|');
  return crypto.createHash('sha256').update(seed, 'utf8').digest('hex');
})();
const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const revokedAdminTokens = new Set<string>();
const adminLoginAttempts = new Map<string, { count: number; resetAt: number }>();
const tillVerifyAttempts = new Map<string, { count: number; resetAt: number }>();

interface StoredAdminAuth {
  username: string;
  salt: string;
  hash: string;
  createdAt: string;
  updatedAt: string;
}

function hashSha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function safeEqualText(a: string, b: string): boolean {
  return crypto.timingSafeEqual(hashSha256(a), hashSha256(b));
}

function readStoredAdminAuth(): StoredAdminAuth | null {
  try {
    if (!fs.existsSync(ADMIN_AUTH_FILE)) return null;
    const raw = fs.readFileSync(ADMIN_AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredAdminAuth>;
    if (
      typeof parsed.username === 'string' &&
      typeof parsed.salt === 'string' &&
      typeof parsed.hash === 'string'
    ) {
      return parsed as StoredAdminAuth;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredAdminAuth(username: string, password: string): StoredAdminAuth {
  if (!fs.existsSync(ADMIN_AUTH_DIR)) {
    fs.mkdirSync(ADMIN_AUTH_DIR, { recursive: true });
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  const now = new Date().toISOString();
  const existing = readStoredAdminAuth();
  const record: StoredAdminAuth = {
    username,
    salt,
    hash,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(record, null, 2), { mode: 0o600 });
  return record;
}

function getEnvAdminConfig(): { username: string; password: string } | null {
  const username = process.env.ADMIN_USERNAME?.trim() || '';
  const password = process.env.ADMIN_PASSWORD?.trim() || '';
  if (username.length >= 3 && password.length >= 6) {
    return { username, password };
  }
  return null;
}

function isAdminConfigured(): boolean {
  return Boolean(getEnvAdminConfig() || readStoredAdminAuth());
}

function verifyAdminPassword(username: string, password: string): { ok: boolean; canonicalUsername?: string } {
  const normalizedInput = username.trim().toLowerCase();
  const envCfg = getEnvAdminConfig();
  if (envCfg) {
    const userMatch = safeEqualText(normalizedInput, envCfg.username.trim().toLowerCase());
    const passMatch = safeEqualText(password, envCfg.password);
    return userMatch && passMatch ? { ok: true, canonicalUsername: envCfg.username } : { ok: false };
  }

  const stored = readStoredAdminAuth();
  if (!stored) return { ok: false };

  const userMatch = safeEqualText(normalizedInput, stored.username.trim().toLowerCase());
  const derived = crypto.scryptSync(password, stored.salt, 64);
  const storedBuf = Buffer.from(stored.hash, 'hex');
  const passMatch = derived.length === storedBuf.length && crypto.timingSafeEqual(derived, storedBuf);

  return userMatch && passMatch ? { ok: true, canonicalUsername: stored.username } : { ok: false };
}

function signAdminToken(username: string): { token: string; expiresAt: number; jti: string } {
  const expiresAt = Date.now() + ADMIN_TOKEN_TTL_MS;
  const jti = crypto.randomBytes(12).toString('hex');
  const payload = Buffer.from(JSON.stringify({ sub: username, jti, exp: expiresAt })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt, jti };
}

function verifyAdminToken(token: string): { sub: string; jti: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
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
    return { sub: parsed.sub, jti: parsed.jti, exp: parsed.exp };
  } catch {
    return null;
  }
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function checkAdminRateLimit(req: Request): boolean {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = adminLoginAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    adminLoginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 10) {
    return false;
  }
  entry.count += 1;
  return true;
}

function checkTillVerifyRateLimit(req: Request): boolean {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = tillVerifyAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    tillVerifyAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 25) {
    return false;
  }
  entry.count += 1;
  return true;
}

function requireAdminAuth(
  req: Request,
): { username: string; jti: string; exp: number } | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  const verified = verifyAdminToken(token);
  if (!verified) return null;
  return { username: verified.sub, jti: verified.jti, exp: verified.exp };
}

let geminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiClient;
}

async function synthesizeSwahiliFemaleVoice(text: string): Promise<Buffer> {
  const cleanText = text.replace(/<breath>/gi, ',').replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim();
  const cacheKey = `${TTS_MODEL}:${VOICE_NAME}:${cleanText}`;
  const cached = audioCache.get(cacheKey);
  if (cached) return cached;

  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY haipo kwenye seva. Tafadhali iweke kwenye Settings > Secrets.');
  }

  const response = await ai.models.generateContent({
    model: TTS_MODEL,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: {
              style: VOICE_STYLE,
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: VOICE_NAME,
          },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('Haikuweza kutengeneza sauti kutoka Gemini TTS.');
  }

  const wavBuffer = Buffer.from(base64Audio, 'base64');
  audioCache.set(cacheKey, wavBuffer);
  return wavBuffer;
}

async function startServer() {
  const app = express();
  app.use('/api/admin/neon-import', express.json({ limit: '4mb' }));
  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use('/api/till/sms-webhook', express.text({ type: 'text/*', limit: '64kb' }));

  app.post('/api/tts', async (req: Request, res: Response) => {
    try {
      const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!rawText || rawText.length > 1500) {
        res.status(400).json({ error: 'Maandishi ya sauti si sahihi.' });
        return;
      }

      const wavBuffer = await synthesizeSwahiliFemaleVoice(rawText);
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(wavBuffer);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Hitilafu ya kutengeneza sauti ya mwongozo.';
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      console.error('[TTS Error]:', message);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/selcom/status', (_req: Request, res: Response) => {
    const creds = getSelcomCredentials();
    res.json({
      configured: Boolean(creds),
      relayConfigured: isSelcomRelayEnabled(),
    });
  });

  app.get('/api/selcom/relay-download', (_req: Request, res: Response) => {
    const relayPath = path.resolve(__dirname, 'relay', 'selcom-relay.php');
    if (!fs.existsSync(relayPath)) {
      res.status(404).send('Relay file not found.');
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="selcom-relay.php"');
    res.sendFile(relayPath);
  });

  app.post('/api/selcom/checkout', async (req: Request, res: Response) => {
    try {
      const creds = getSelcomCredentials();
      if (!creds) {
        res.status(503).json({
          configured: false,
          error:
            'Mfumo wa malipo bado haujawashwa. Weka SELCOM_VENDOR, SELCOM_API_KEY, na SELCOM_API_SECRET kwenye Settings > Secrets.',
        });
        return;
      }

      const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
      const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
      const packageId = typeof req.body?.packageId === 'string' ? req.body.packageId.trim() : '';

      const msisdn = normalizeTzMsisdn(rawPhone);
      const amount = (PACKAGE_PRICES as Record<string, number>)[packageId];

      if (fullName.length < 2 || fullName.length > 80) {
        res.status(400).json({ error: 'Tafadhali jaza jina lako kamili.' });
        return;
      }
      if (!msisdn) {
        res.status(400).json({
          error: 'Namba ya simu si sahihi. Tumia mfumo wa Tanzania (mfano 07XXXXXXXX au 2557XXXXXXXX).',
        });
        return;
      }
      if (!amount) {
        res.status(400).json({ error: 'Package iliyochaguliwa si sahihi.' });
        return;
      }

      const urlIssue = getSelcomUrlIssue();
      if (urlIssue) {
        res.status(502).json({ configured: true, error: urlIssue });
        return;
      }

      const checkoutResult = await executeSelcomCheckoutPush({
        creds,
        fullName,
        msisdn,
        amount,
        publicOrigin: resolvePublicHttpsOrigin(req),
        orderPrefix: 'AC',
      });

      selcomOrders.set(checkoutResult.orderId, {
        status: 'PENDING',
        amount,
        phone: msisdn,
        packageId,
        updatedAt: new Date().toISOString(),
      });

      if (!checkoutResult.ok) {
        res.status(checkoutResult.httpStatus || 502).json({
          configured: true,
          orderId: checkoutResult.orderId,
          status: checkoutResult.status,
          step: checkoutResult.step,
          code: checkoutResult.code,
          resultcode: checkoutResult.resultcode,
          paymentGatewayUrl: checkoutResult.paymentGatewayUrl,
          error: checkoutResult.error,
        });
        return;
      }

      res.json({
        configured: true,
        orderId: checkoutResult.orderId,
        status: checkoutResult.status,
        paymentGatewayUrl: checkoutResult.paymentGatewayUrl,
        message: checkoutResult.message,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Hitilafu ya kuwasiliana na seva ya malipo.';
      console.error('[Checkout Error]:', msg);
      res.status(500).json({
        error: msg
          ? `Hitilafu ya seva wakati wa kuanzisha malipo (${msg}). Tumia Lipa Namba 61251618.`
          : 'Hitilafu ya seva wakati wa kuanzisha malipo. Tumia Lipa Namba 61251618.',
      });
    }
  });

  app.get('/api/selcom/order-status', async (req: Request, res: Response) => {
    try {
      const orderId = typeof req.query.orderId === 'string' ? req.query.orderId.trim() : '';
      if (!orderId || !/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) {
        res.status(400).json({ error: 'Order ID si sahihi.' });
        return;
      }

      const cached = selcomOrders.get(orderId);
      if (cached?.status === 'COMPLETED') {
        res.json({ orderId, status: 'COMPLETED', amount: cached.amount ?? null });
        return;
      }

      const creds = getSelcomCredentials();
      if (!creds) {
        res.status(503).json({ configured: false, error: 'Mfumo wa malipo haujawashwa bado.' });
        return;
      }

      const statusCheck = await fetchSelcomOrderStatus(creds, orderId);
      if (!statusCheck.ok) {
        res.status(502).json({
          orderId,
          status: cached?.status || 'PENDING',
          error: statusCheck.message || 'Imeshindwa kukagua hali ya malipo.',
        });
        return;
      }

      const paymentStatus = statusCheck.paymentStatus || cached?.status || 'PENDING';
      const paidAmount = statusCheck.amount ?? cached?.amount ?? null;
      if (paymentStatus === 'COMPLETED' && cached) {
        selcomOrders.set(orderId, {
          ...cached,
          status: 'COMPLETED',
          amount: paidAmount ?? cached.amount,
          updatedAt: new Date().toISOString(),
        });
      }

      res.json({ orderId, status: paymentStatus, amount: paidAmount });
    } catch {
      res.status(500).json({ error: 'Imeshindwa kukagua hali ya malipo.' });
    }
  });

  app.post('/api/selcom/webhook', async (req: Request, res: Response) => {
    try {
      const orderId = typeof req.body?.order_id === 'string' ? req.body.order_id.trim() : '';
      const creds = getSelcomCredentials();
      if (orderId && /^[A-Za-z0-9_-]{6,64}$/.test(orderId) && creds) {
        const existing = selcomOrders.get(orderId);
        if (existing) {
          const verified = await fetchSelcomOrderStatus(creds, orderId);
          if (verified.ok && verified.paymentStatus) {
            selcomOrders.set(orderId, {
              ...existing,
              status: verified.paymentStatus,
              updatedAt: new Date().toISOString(),
            });
          }
        }
      }
    } catch {
      // Acknowledge receipt safely without leaking internal state
    }
    res.json({ received: true });
  });

  // --- Lipa Namba 61251618 Phone SMS Bridge Routes ---
  app.all('/api/till/sms-webhook', (req: Request, res: Response) => {
    const rawBodyObj: Record<string, unknown> =
      typeof req.body === 'string'
        ? (() => {
            try {
              const parsed = JSON.parse(req.body) as unknown;
              return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
            } catch {
              return { message: req.body };
            }
          })()
        : req.body && typeof req.body === 'object'
          ? (req.body as Record<string, unknown>)
          : {};

    const headerSecret =
      (typeof req.headers['x-sms-secret'] === 'string' && req.headers['x-sms-secret'].trim()) ||
      (typeof req.headers['x-webhook-secret'] === 'string' && req.headers['x-webhook-secret'].trim()) ||
      (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : '');
    const querySecret = typeof req.query.secret === 'string' ? req.query.secret.trim() : '';
    const bodySecret = typeof rawBodyObj.secret === 'string' ? rawBodyObj.secret.trim() : '';
    const providedSecret = headerSecret || querySecret || bodySecret;

    const { secret } = getTillWebhookSecret();
    if (!providedSecret || !safeEqualText(providedSecret, secret)) {
      res.status(401).json({ ok: false, error: 'Ufunguo wa webhook (secret) si sahihi.' });
      return;
    }

    const q = req.query as Record<string, unknown>;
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
      // Fallback: pick longest string field in payload (handles custom keys from any SMS Forwarder app)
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

    const { record, duplicate } = ingestTillSms({ rawMessage, sender });
    res.json({
      ok: true,
      id: record.id,
      duplicate,
      status: record.status,
      parsed: record.parsed,
    });
  });

  app.post('/api/till/verify-claim', (req: Request, res: Response) => {
    if (!checkTillVerifyRateLimit(req)) {
      res.status(429).json({
        verified: false,
        error: 'Umejaribu kukagua mara nyingi sana. Subiri kidogo kisha jaribu tena.',
      });
      return;
    }

    const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim().slice(0, 300) : '';
    const payerPhone = typeof req.body?.payerPhone === 'string' ? req.body.payerPhone.trim().slice(0, 24) : '';
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim().slice(0, 80) : '';
    const packageId = typeof req.body?.packageId === 'string' ? req.body.packageId.trim() : '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';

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

    const match = matchAndClaimTillPayment({
      reference,
      payerPhone,
      fullName,
      packageId,
      username,
    });

    if (!match.verified) {
      res.json({ verified: false, reason: match.reason || 'no_match' });
      return;
    }

    res.json(match);
  });

  app.post('/api/till/welcome-sms', async (req: Request, res: Response) => {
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
      const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 24) : '';
      const result = await dispatchWelcomeSignupSms({ idToken, phone });
      res.status(result.statusCode).json(result.body);
    } catch {
      res.status(200).json({ ok: false, error: 'Imeshindwa kutuma SMS ya karibu.' });
    }
  });

  // --- Admin Control Center API Routes ---
  app.get('/api/admin/status', (_req: Request, res: Response) => {
    const envCfg = getEnvAdminConfig();
    res.json({
      configured: isAdminConfigured(),
      envLocked: Boolean(envCfg),
    });
  });

  app.post('/api/admin/setup', (req: Request, res: Response) => {
    if (!checkAdminRateLimit(req)) {
      res.status(429).json({ error: 'Majaribio mengi sana. Subiri dakika 15 kisha jaribu tena.' });
      return;
    }
    if (isAdminConfigured()) {
      res.status(409).json({ error: 'Akaunti ya Admin tayari imeshasajiliwa. Tumia fomu ya kuingia.' });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Username ya Admin iwe na herufi au namba 3 hadi 32 bila nafasi.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Neno la siri linapaswa kuwa na angalau herufi 8.' });
      return;
    }

    const stored = writeStoredAdminAuth(username, password);
    const issued = signAdminToken(stored.username);
    adminLoginAttempts.delete(getClientIp(req));
    res.status(201).json({
      token: issued.token,
      username: stored.username,
      expiresAt: issued.expiresAt,
      envLocked: false,
    });
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    if (!checkAdminRateLimit(req)) {
      res.status(429).json({ error: 'Majaribio mengi sana yameshindwa. Subiri dakika 15 kisha jaribu tena.' });
      return;
    }
    if (!isAdminConfigured()) {
      res.status(409).json({
        needsSetup: true,
        error: 'Akaunti ya Admin haijawekwa neno la siri bado. Weka neno la siri mara ya kwanza.',
      });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!username || !password) {
      res.status(400).json({ error: 'Weka username na neno la siri.' });
      return;
    }

    const verified = verifyAdminPassword(username, password);
    if (!verified.ok || !verified.canonicalUsername) {
      res.status(401).json({ error: 'Username au neno la siri si sahihi.' });
      return;
    }

    adminLoginAttempts.delete(getClientIp(req));
    const issued = signAdminToken(verified.canonicalUsername);
    res.json({
      token: issued.token,
      username: verified.canonicalUsername,
      expiresAt: issued.expiresAt,
      envLocked: Boolean(getEnvAdminConfig()),
    });
  });

  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (adminSession) {
      revokedAdminTokens.add(adminSession.jti);
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/change-password', (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    if (getEnvAdminConfig()) {
      res.status(400).json({
        error: 'Neno la siri linasimamiwa na Settings > Secrets. Badili ADMIN_PASSWORD huko.',
      });
      return;
    }

    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'Neno jipya la siri linapaswa kuwa na angalau herufi 8.' });
      return;
    }

    const verified = verifyAdminPassword(adminSession.username, currentPassword);
    if (!verified.ok) {
      res.status(401).json({ error: 'Neno la siri la sasa si sahihi.' });
      return;
    }

    writeStoredAdminAuth(adminSession.username, newPassword);
    res.json({ ok: true });
  });

  app.get('/api/admin/overview', async (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }

    const creds = getSelcomCredentials();
    const orders = Array.from(selcomOrders.entries())
      .map(([orderId, data]) => ({ orderId, ...data }))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    const [lastNuntioStatus, lastSelcomStatus] = await Promise.all([
      getLastNuntioStatusAsync(),
      getLastSelcomCheckoutAsync(),
    ]);

    res.json({
      username: adminSession.username,
      selcomConfigured: Boolean(creds),
      selcomVendor: creds?.vendor || null,
      relayConfigured: isSelcomRelayEnabled(),
      lastSelcomStatus,
      nuntioConfigured: isNuntioConfigured(),
      nuntioSenderId: getNuntioSenderId(),
      lastNuntioStatus,
      envLocked: Boolean(getEnvAdminConfig()),
      orders,
      serverTime: new Date().toISOString(),
    });
  });

  app.post('/api/admin/nuntio-test', async (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const message = typeof req.body?.message === 'string' ? req.body.message : '';
    const senderId = typeof req.body?.senderId === 'string' ? req.body.senderId.trim() : '';
    const result = await dispatchAdminTestNuntioSms({ phone, message, senderId });
    res.status(result.statusCode).json(result.body);
  });

  app.post('/api/admin/selcom-check', async (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }

    let egressIp = 'Haijulikani';
    try {
      const ipRes = await fetch('https://api.ipify.org?format=json');
      const ipJson = (await ipRes.json().catch(() => ({}))) as { ip?: string };
      if (ipJson.ip) egressIp = ipJson.ip;
    } catch {
      // Ignore IP lookup failure
    }

    const creds = getSelcomCredentials();
    if (!creds) {
      res.json({
        configured: false,
        egressIp,
        ipWhitelisted: false,
        message: 'Vitambulisho vya Selcom bado havijawekwa kwenye Settings > Secrets.',
      });
      return;
    }

    const urlIssue = getSelcomUrlIssue();
    if (urlIssue) {
      res.json({
        configured: true,
        egressIp,
        ipWhitelisted: false,
        gatewayResponse: urlIssue,
        message: urlIssue,
      });
      return;
    }

    const lastSelcomStatus = await getLastSelcomCheckoutAsync();
    let relayPingOk: boolean | null = null;
    let relayNuntioReady: boolean | null = null;
    let relayOutboundIp: string | null = null;
    if (isSelcomRelayEnabled() && !getSelcomUrlIssue()) {
      try {
        const pingRes = await fetch(`${getSelcomBaseUrl()}?ping=1&check_ip=1`, {
          method: 'GET',
          signal: AbortSignal.timeout(5500),
        });
        const pingJson = (await pingRes.json().catch(() => null)) as {
          ok?: boolean;
          nuntio?: boolean;
          outboundIp?: string | null;
        } | null;
        relayPingOk = Boolean(pingRes.ok && pingJson?.ok);
        relayNuntioReady = typeof pingJson?.nuntio === 'boolean' ? pingJson.nuntio : false;
        relayOutboundIp =
          typeof pingJson?.outboundIp === 'string' && pingJson.outboundIp.trim()
            ? pingJson.outboundIp.trim()
            : null;
      } catch {
        relayPingOk = false;
        relayNuntioReady = false;
      }
    }

    const effectiveEgressIp = relayOutboundIp || egressIp;

    try {
      const statusCheck = await fetchSelcomOrderStatus(creds, 'ADMINCHECK12345');
      const rawMsg = statusCheck.message || '';
      const isIpBlocked =
        String(statusCheck.resultcode) === '4032' || /not whitelisted|4032/i.test(rawMsg);
      const isAuthError =
        /api user not found|invalid.*signature|invalid.*key|unauthorized|invalid.*vendor|authentication/i.test(
          rawMsg,
        );
      const isGatewayReady =
        !isIpBlocked && !isAuthError && (statusCheck.ok || Boolean(statusCheck.hasSelcomPayload));

      res.json({
        configured: true,
        egressIp: effectiveEgressIp,
        relayOutboundIp,
        ipWhitelisted: isGatewayReady,
        relayPingOk,
        relayNuntioReady,
        lastSelcomStatus,
        gatewayResponse: rawMsg || (statusCheck.ok ? 'OK' : `HTTP ${statusCheck.httpStatus ?? 502}`),
        message: isIpBlocked
          ? `Selcom bado inazuia IP inayotuma maombi (${effectiveEgressIp}) kwa kosa la 4032.`
          : isAuthError
            ? `IP (${effectiveEgressIp}) imefika Selcom, lakini Selcom imekataa vitambulisho ("${rawMsg}"). Kagua SELCOM_API_KEY, SELCOM_API_SECRET na SELCOM_VENDOR (hakikisha ina TILL... kamili) kwenye Vercel.`
            : isGatewayReady
              ? `Muunganisho na Selcom uko tayari! (${isSelcomRelayEnabled() ? `Kupitia Relay Gateway · IP ${effectiveEgressIp}` : `IP ${effectiveEgressIp}`})`
              : `Relay Gateway au muunganisho wa Selcom haukujibu vizuri (${rawMsg || `HTTP ${statusCheck.httpStatus ?? 502}`}). Hakikisha link ya SELCOM_GATEWAY_URL inafika moja kwa moja kwenye selcom-relay.php.`,
      });
    } catch (err) {
      const errDetail = err instanceof Error ? err.message : 'Hitilafu ya mtandao';
      res.status(502).json({
        configured: true,
        egressIp: effectiveEgressIp,
        relayOutboundIp,
        ipWhitelisted: false,
        relayPingOk,
        relayNuntioReady,
        lastSelcomStatus,
        gatewayResponse: errDetail,
        message: `Imeshindwa kuwasiliana na Relay/Selcom: ${errDetail}`,
      });
    }
  });

  app.post('/api/admin/selcom-lookup', async (req: Request, res: Response) => {
    await handleAdminSelcomLookup(req, res);
  });

  app.post('/api/admin/selcom-test-push', async (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const creds = getSelcomCredentials();
    if (!creds) {
      res.status(503).json({
        ok: false,
        configured: false,
        error: 'Vitambulisho vya Selcom bado havijawekwa kwenye Settings > Secrets.',
      });
      return;
    }
    const urlIssue = getSelcomUrlIssue();
    if (urlIssue) {
      res.status(502).json({ ok: false, configured: true, error: urlIssue });
      return;
    }
    const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const msisdn = normalizeTzMsisdn(rawPhone);
    if (!msisdn) {
      res.status(400).json({
        ok: false,
        error: 'Weka namba sahihi ya simu ya Tanzania kujaribu PIN Push (mfano 07XXXXXXXX).',
      });
      return;
    }
    const parsedAmount = Number(req.body?.amount);
    const testAmount =
      Number.isFinite(parsedAmount) && parsedAmount >= 100 && parsedAmount <= 50000
        ? Math.round(parsedAmount)
        : 1000;

    const result = await executeSelcomCheckoutPush({
      creds,
      fullName: 'Admin Selcom Test',
      msisdn,
      amount: testAmount,
      publicOrigin: resolvePublicHttpsOrigin(req),
      orderPrefix: 'ADMINTST',
    });
    const lastSelcomStatus = await getLastSelcomCheckoutAsync();
    res.json({
      ok: result.ok,
      configured: true,
      orderId: result.orderId,
      step: result.step,
      result: result.result,
      resultcode: result.resultcode,
      viaRelay: result.viaRelay,
      gatewayMessage: result.gatewayMessage,
      paymentGatewayUrl: result.paymentGatewayUrl,
      message: result.ok ? result.message : result.error,
      error: result.ok ? undefined : result.error,
      lastSelcomStatus,
    });
  });

  app.get('/api/admin/till-sms', (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const { secret, envLocked } = getTillWebhookSecret();
    res.json({
      webhookSecret: secret,
      envLocked,
      webhookPath: '/api/till/sms-webhook',
      records: listTillSmsRecords(),
    });
  });

  app.post('/api/admin/till-sms/rotate-secret', (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const result = rotateTillWebhookSecret();
    res.json({
      webhookSecret: result.secret,
      envLocked: result.envLocked,
    });
  });

  app.post('/api/admin/till-sms/test', (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const sender = typeof req.body?.sender === 'string' ? req.body.sender.trim() : 'Simu Jaribio';
    if (rawMessage.length < 5 || rawMessage.length > 1200) {
      res.status(400).json({ error: 'Weka ujumbe wa SMS ulio kamili kujaribu.' });
      return;
    }
    const { record, duplicate } = ingestTillSms({
      rawMessage,
      sender,
      isSimulation: true,
    });
    res.json({ ok: true, record, duplicate, records: listTillSmsRecords() });
  });

  app.post('/api/admin/till-sms/ingest', (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const sender = typeof req.body?.sender === 'string' ? req.body.sender.trim() : 'Admin Simu';
    if (rawText.length < 5 || rawText.length > 24000) {
      res.status(400).json({ error: 'Bandika ujumbe wa SMS ulio kamili.' });
      return;
    }
    const result = ingestMultipleTillSms({
      rawText,
      sender,
      isSimulation: false,
    });
    res.json({
      ok: true,
      ingestedCount: result.ingested.length,
      duplicateCount: result.duplicateCount,
      ingested: result.ingested,
      records: result.records,
    });
  });

  app.post('/api/admin/till-sms/claim', (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const id = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    if (!id || !/^[a-z0-9_]{3,24}$/.test(username) || !orderId) {
      res.status(400).json({ error: 'Taarifa za kuthibitisha SMS si sahihi.' });
      return;
    }
    const updated = markTillSmsRecordClaimed({ id, username, orderId });
    if (!updated) {
      res.status(404).json({ error: 'SMS haikupatikana.' });
      return;
    }
    res.json({ ok: true, record: updated, records: listTillSmsRecords() });
  });

  app.post('/api/admin/till-sms/status', (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const id = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
    const status = req.body?.status;
    if (!id || (status !== 'unmatched' && status !== 'ignored')) {
      res.status(400).json({ error: 'Taarifa za kubadili hali ya SMS si sahihi.' });
      return;
    }
    const result = setTillSmsRecordStatus(id, status);
    if (!result.ok) {
      if (result.reason === 'push_channel_only') {
        res.status(403).json({
          error: 'SMS ya USSD PIN Push (DREAMNET STORE 1 · Till 61234721) imetengwa na haiwezi kurudishwa kwenye Lipa Namba 61251618.',
        });
        return;
      }
      if (result.reason === 'invalid_amount') {
        res.status(400).json({
          error: 'SMS hii haiwezi kurudishwa kwa kuwa kiasi ni chini ya TSh 20,000/= au ni ya jaribio.',
        });
        return;
      }
      res.status(404).json({ error: 'SMS haikupatikana.' });
      return;
    }
    res.json({ ok: true, records: listTillSmsRecords() });
  });

  app.get('/api/admin/neon-status', async (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const status = await getNeonStatusAsync();
    res.json(status);
  });

  app.post('/api/admin/neon-init', async (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const result = await initNeonSchemaAsync();
    res.status(result.ok ? 200 : result.configured ? 500 : 503).json(result);
  });

  app.post('/api/admin/neon-import', async (req: Request, res: Response) => {
    const adminSession = requireAdminAuth(req);
    if (!adminSession) {
      res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
      return;
    }
    const table = typeof req.body?.table === 'string' ? req.body.table.trim() : '';
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const result = await importNeonBatchAsync(table, rows);
    res.status(result.ok ? 200 : result.configured ? 400 : 503).json(result);
  });

  // Neon PostgreSQL API layer (parallel to Firestore for zero-downtime cutover)
  app.get('/api/db/health', (req: Request, res: Response) => {
    void handleDbHealth(req, res);
  });
  app.get('/api/db/mode', (req: Request, res: Response) => {
    void handleDbModeGet(req, res);
  });
  app.post('/api/db/admin/set-mode', (req: Request, res: Response) => {
    void handleDbAdminSetMode(req, res);
  });
  app.get('/api/db/public/payouts', (req: Request, res: Response) => {
    void handleDbPublicPayouts(req, res);
  });
  app.get('/api/db/public/check-referral', (req: Request, res: Response) => {
    void handleDbCheckReferral(req, res);
  });
  app.post('/api/db/auth/firebase-exchange', (req: Request, res: Response) => {
    void handleDbFirebaseExchange(req, res);
  });
  app.post('/api/db/auth/register', (req: Request, res: Response) => {
    void handleDbRegister(req, res);
  });
  app.post('/api/db/auth/login', (req: Request, res: Response) => {
    void handleDbLogin(req, res);
  });
  app.all('/api/db/member/profile', (req: Request, res: Response) => {
    void handleDbMemberProfile(req, res);
  });
  app.post('/api/db/member/bootstrap', (req: Request, res: Response) => {
    void handleDbMemberBootstrap(req, res);
  });
  app.post('/api/db/member/video-reward', (req: Request, res: Response) => {
    void handleDbVideoReward(req, res);
  });
  app.post('/api/db/member/claim-commission', (req: Request, res: Response) => {
    void handleDbClaimCommission(req, res);
  });
  app.post('/api/db/member/withdraw', (req: Request, res: Response) => {
    void handleDbMemberWithdraw(req, res);
  });
  app.post('/api/db/member/activate', (req: Request, res: Response) => {
    void handleDbMemberActivate(req, res);
  });
  app.get('/api/db/admin/overview', (req: Request, res: Response) => {
    void handleDbAdminOverview(req, res);
  });
  app.get('/api/db/admin/audit', (req: Request, res: Response) => {
    void handleDbAdminAudit(req, res);
  });
  app.post('/api/db/admin/activate', (req: Request, res: Response) => {
    void handleDbAdminActivate(req, res);
  });
  app.post('/api/db/admin/deactivate', (req: Request, res: Response) => {
    void handleDbAdminDeactivate(req, res);
  });
  app.post('/api/db/admin/clawback', (req: Request, res: Response) => {
    void handleDbAdminClawback(req, res);
  });
  app.post('/api/db/admin/delete-member', (req: Request, res: Response) => {
    void handleDbAdminDeleteMember(req, res);
  });
  app.post('/api/db/admin/repair-balance', (req: Request, res: Response) => {
    void handleDbAdminRepairBalance(req, res);
  });
  app.post('/api/db/admin/reconcile-commission', (req: Request, res: Response) => {
    void handleDbAdminReconcileCommission(req, res);
  });
  app.post('/api/db/admin/withdrawal-decision', (req: Request, res: Response) => {
    void handleDbAdminWithdrawalDecision(req, res);
  });
  app.post('/api/db/admin/reassign-sponsor', (req: Request, res: Response) => {
    void handleDbAdminReassignSponsor(req, res);
  });

  const httpServer = http.createServer(app);
  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const enableHmr = process.env.ENABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: enableHmr ? undefined : false,
        hmr: enableHmr ? { server: httpServer } : false,
        watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
      },
      appType: 'spa',
    });

    if (!enableHmr) {
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(
          [
            'import "/@vite/env";',
            'const sheetsMap = new Map();',
            'function updateStyle(id, content) {',
            '  let style = sheetsMap.get(id);',
            '  if (!style) {',
            '    style = document.createElement("style");',
            '    style.setAttribute("type", "text/css");',
            '    style.setAttribute("data-vite-dev-id", id);',
            '    style.textContent = content;',
            '    document.head.appendChild(style);',
            '  } else if (style.textContent !== content) {',
            '    style.textContent = content;',
            '  }',
            '  sheetsMap.set(id, style);',
            '}',
            'function removeStyle(id) {',
            '  const style = sheetsMap.get(id);',
            '  if (style) {',
            '    style.remove();',
            '    sheetsMap.delete(id);',
            '  }',
            '}',
            'const noop = () => {};',
            'function createHotContext() {',
            '  return { data: {}, accept: noop, acceptExports: noop, dispose: noop, prune: noop, decline: noop, invalidate: noop, on: noop, off: noop, send: noop };',
            '}',
            'function injectQuery(url, queryToInject) {',
            '  if (url[0] !== "." && url[0] !== "/") return url;',
            '  const pathname = url.replace(/[?#].*$/, "");',
            '  const { search, hash } = new URL(url, "http://vite.dev");',
            '  return pathname + "?" + queryToInject + (search ? "&" + search.slice(1) : "") + (hash || "");',
            '}',
            'class ErrorOverlay extends HTMLElement {}',
            'export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };',
          ].join('\n'),
        );
      });
    }

    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AdsCenter server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
