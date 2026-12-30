import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  getWritableDataDir,
  isSharedKvConfigured,
  kvGetJson,
  kvSetJson,
} from './_kv.js';
import { getSqlClient, isNeonConfigured } from './_neonDb.js';
import { normalizeTzMsisdn, PACKAGE_PRICES } from './_selcom.js';

const STORE_DIR = getWritableDataDir();
const STORE_FILE = path.join(STORE_DIR, 'till-sms-store.json');
const TILL_KV_KEY = 'adscenter:till_sms_store_v1';
const MAX_RECORDS = 300;
const SELCOM_TILL_NUMBER = '61251618';

let tillTableReady = false;

async function ensureTillSmsTable(sql) {
  if (tillTableReady) return;
  await sql.query(
    `CREATE TABLE IF NOT EXISTS till_sms_records (
      id TEXT PRIMARY KEY,
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      sender TEXT NOT NULL DEFAULT 'SMS',
      raw_message TEXT NOT NULL,
      is_simulation BOOLEAN NOT NULL DEFAULT FALSE,
      parsed_json JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'unmatched' CHECK (status IN ('unmatched', 'claimed', 'ignored')),
      claimed_by_username TEXT,
      claimed_order_id TEXT,
      claimed_at TIMESTAMPTZ
    )`,
  );
  await sql.query(
    `CREATE INDEX IF NOT EXISTS idx_till_sms_status_received ON till_sms_records (status, received_at DESC)`,
  );
  tillTableReady = true;
}

function rowToTillRecord(r) {
  let parsed = r.parsed_json;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = {};
    }
  }
  const toIso = (v) => {
    if (!v) return undefined;
    if (v instanceof Date) return v.toISOString();
    const ms = Date.parse(String(v));
    return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
  };
  return {
    id: String(r.id),
    receivedAt: toIso(r.received_at) || new Date().toISOString(),
    sender: String(r.sender || 'SMS'),
    rawMessage: String(r.raw_message || ''),
    isSimulation: Boolean(r.is_simulation),
    parsed: parsed && typeof parsed === 'object' ? parsed : {},
    status: r.status === 'claimed' ? 'claimed' : r.status === 'ignored' ? 'ignored' : 'unmatched',
    claimedByUsername: r.claimed_by_username ? String(r.claimed_by_username) : undefined,
    claimedOrderId: r.claimed_order_id ? String(r.claimed_order_id) : undefined,
    claimedAt: toIso(r.claimed_at),
  };
}

async function listNeonTillRecords() {
  if (!isNeonConfigured()) return null;
  try {
    const sql = getSqlClient();
    await ensureTillSmsTable(sql);
    // Keep ALL unmatched real payment SMS forever + latest 1,000 records overall
    const rows = await sql.query(
      `(SELECT * FROM till_sms_records WHERE status = 'unmatched' ORDER BY received_at DESC LIMIT 1000)
       UNION
       (SELECT * FROM till_sms_records ORDER BY received_at DESC LIMIT 1000)
       ORDER BY received_at DESC`,
    );
    return rows.map(rowToTillRecord);
  } catch {
    return null;
  }
}

async function upsertNeonTillRecord(record) {
  if (!isNeonConfigured()) return false;
  try {
    const sql = getSqlClient();
    await ensureTillSmsTable(sql);
    await sql.query(
      `INSERT INTO till_sms_records (
         id, received_at, sender, raw_message, is_simulation, parsed_json,
         status, claimed_by_username, claimed_order_id, claimed_at
       ) VALUES ($1,$2::timestamptz,$3,$4,$5,$6::jsonb,$7,$8,$9,$10::timestamptz)
       ON CONFLICT (id) DO NOTHING`,
      [
        record.id,
        record.receivedAt || new Date().toISOString(),
        record.sender || 'SMS',
        record.rawMessage || '',
        Boolean(record.isSimulation),
        JSON.stringify(record.parsed || {}),
        record.status || 'unmatched',
        record.claimedByUsername || null,
        record.claimedOrderId || null,
        record.claimedAt || null,
      ],
    );
    return true;
  } catch {
    return false;
  }
}

async function atomicClaimNeonTillRecord(record, params, orderId, parsed, claimedAt) {
  if (!isNeonConfigured()) return { ok: true, usedDb: false };
  try {
    const sql = getSqlClient();
    await ensureTillSmsTable(sql);
    // Seed row into Neon if it previously lived only in KV/file
    await upsertNeonTillRecord(record);
    const updated = await sql.query(
      `UPDATE till_sms_records
       SET status = 'claimed',
           claimed_by_username = $2,
           claimed_order_id = $3,
           claimed_at = $4::timestamptz,
           parsed_json = $5::jsonb
       WHERE id = $1
         AND (
           status = 'unmatched'
           OR (status = 'claimed' AND LOWER(COALESCE(claimed_by_username, '')) = LOWER($2))
         )
       RETURNING id`,
      [record.id, params.username, orderId, claimedAt, JSON.stringify(parsed || {})],
    );
    return { ok: Boolean(updated[0]), usedDb: true };
  } catch {
    return { ok: true, usedDb: false };
  }
}

function mergeTillRecords(primaryRecords, secondaryRecords) {
  const byId = new Map();
  const pickBetter = (a, b) => {
    if (!a) return b;
    if (!b) return a;
    if (a.status === 'claimed' && b.status !== 'claimed') return a;
    if (b.status === 'claimed' && a.status !== 'claimed') return b;
    const aMs = a.claimedAt ? Date.parse(a.claimedAt) : Date.parse(a.receivedAt || '');
    const bMs = b.claimedAt ? Date.parse(b.claimedAt) : Date.parse(b.receivedAt || '');
    return bMs > aMs ? b : a;
  };
  for (const r of secondaryRecords || []) {
    if (r?.id) byId.set(r.id, pickBetter(byId.get(r.id), r));
  }
  for (const r of primaryRecords || []) {
    if (r?.id) byId.set(r.id, pickBetter(byId.get(r.id), r));
  }
  return Array.from(byId.values()).sort(
    (a, b) => Date.parse(b.receivedAt || '') - Date.parse(a.receivedAt || ''),
  );
}

function readStoreFile() {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const storedSecret =
        typeof parsed.webhookSecret === 'string' && parsed.webhookSecret.length >= 16
          ? parsed.webhookSecret
          : crypto.randomBytes(24).toString('hex');
      const records = Array.isArray(parsed.records) ? parsed.records : [];
      return {
        webhookSecret: envSecret || storedSecret,
        records: records.slice(0, MAX_RECORDS),
      };
    }
  } catch {
    // Recreate clean store below
  }

  const initial = {
    webhookSecret: envSecret || crypto.randomBytes(24).toString('hex'),
    records: [],
  };
  writeStoreFile(initial);
  return initial;
}

function writeStoreFile(data) {
  try {
    if (!fs.existsSync(STORE_DIR)) {
      fs.mkdirSync(STORE_DIR, { recursive: true });
    }
    const trimmed = {
      webhookSecret: data.webhookSecret,
      records: data.records.slice(0, MAX_RECORDS),
    };
    fs.writeFileSync(STORE_FILE, JSON.stringify(trimmed, null, 2), { mode: 0o600 });
  } catch {
    // Ignore read-only disk failure in constrained serverless sandboxes
  }
}

async function readStoreAsync() {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (isSharedKvConfigured()) {
    const kv = await kvGetJson(TILL_KV_KEY);
    if (kv && typeof kv === 'object' && !Array.isArray(kv)) {
      const storedSecret =
        typeof kv.webhookSecret === 'string' && kv.webhookSecret.length >= 16
          ? kv.webhookSecret
          : crypto.randomBytes(24).toString('hex');
      const records = Array.isArray(kv.records) ? kv.records : [];
      return {
        webhookSecret: envSecret || storedSecret,
        records: records.slice(0, MAX_RECORDS),
      };
    }
  }
  return readStoreFile();
}

async function writeStoreAsync(data) {
  const trimmed = {
    webhookSecret: data.webhookSecret,
    records: data.records.slice(0, MAX_RECORDS),
  };
  writeStoreFile(trimmed);
  if (isSharedKvConfigured()) {
    await kvSetJson(TILL_KV_KEY, trimmed);
  }
}

export function getTillWebhookSecret() {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (envSecret) {
    return { secret: envSecret, envLocked: true };
  }
  const store = readStoreFile();
  return { secret: store.webhookSecret, envLocked: false };
}

export function rotateTillWebhookSecret() {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (envSecret) {
    return { secret: envSecret, envLocked: true };
  }
  const store = readStoreFile();
  const nextSecret = crypto.randomBytes(24).toString('hex');
  writeStoreFile({ ...store, webhookSecret: nextSecret });
  return { secret: nextSecret, envLocked: false };
}

export function listTillSmsRecords() {
  return readStoreFile().records;
}

function normalizeRefToken(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeNameWords(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);
}

function toLocalTzPhoneDigits(rawPhone) {
  const msisdn = normalizeTzMsisdn(rawPhone);
  if (!msisdn) return null;
  return `0${msisdn.slice(3)}`;
}

const CODE_STOPWORDS = new Set([
  'SELCOM',
  'NEXTWAVE',
  'STORE',
  'TANQR',
  'MPESA',
  'TIGOPESA',
  'AIRTEL',
  'HALOPESA',
  'HALOTEL',
  'VODACOM',
  'CONFIRMED',
  'RECEIVED',
  'UMEPOKEA',
  'THIBITISHA',
  'SALIO',
  'BALANCE',
  'MPAWA',
  'TZS',
  'TSH',
  'TIPS',
  'MERCHANT',
  'CHANNEL',
  'PAYER',
  'TRANSID',
]);

function extractEarliestAmount(segment) {
  const cleanedSegment = String(segment || '').replace(
    /\b(?:merchant#?|lipa\s*namba|till(?:\s*no)?)\s*[:.#-]?\s*\d{5,12}\b/gi,
    ' ',
  );
  const amountPatterns = [
    /(?:tzs|tshs?|shs?)\.?\s*([0-9][0-9,\s]{2,11})(?:\.\d{1,2})?/gi,
    /([0-9][0-9,]{2,10})(?:\.\d{1,2})?\s*(?:\/=|tzs|tshs?|shs?)\b/gi,
    /(?:kiasi|amount)\s*[:=-]?\s*(?:tzs|tshs?|shs?)?\.?\s*([0-9][0-9,\s]{2,11})/gi,
  ];
  let best = null;
  for (const pattern of amountPatterns) {
    for (const m of cleanedSegment.matchAll(pattern)) {
      if (!m?.[1] || typeof m.index !== 'number') continue;
      const digits = m[1].replace(/[,\s]/g, '');
      const parsedInt = Number(digits);
      if (
        Number.isFinite(parsedInt) &&
        parsedInt >= 100 &&
        String(parsedInt) !== SELCOM_TILL_NUMBER &&
        String(parsedInt) !== '61234721'
      ) {
        if (!best || m.index < best.index) {
          best = { index: m.index, amount: Math.round(parsedInt) };
        }
      }
    }
  }
  return best ? best.amount : null;
}

function normalizeGluedSelcomText(raw) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/(Selcom\s+Pay)(?=[A-Z0-9])/gi, '$1\n')
    .replace(/(NEXTWAVE\s+STORE)(?=[A-Z0-9])/gi, '$1\n')
    .replace(/(DREAMNET\s+STORE(?:\s+\d+)?)(?=[A-Z0-9])/gi, '$1\n')
    .replace(/([^\s\n])(Merchant#)/gi, '$1\n$2')
    .replace(/([^\s\n])((?:Lipa\s*Namba|Trans\s*ID|Ref(?:erence)?|Channel|Payer|Mlipaji|Amount|Kiasi|Remarks)\b)/gi, '$1\n$2')
    .replace(/(\d)(TZS|TSHS?|SHS?)(?=\s|\d|\.)/gi, '$1\n$2')
    .replace(/(\))(\d{1,2}\/\d{1,2}\/\d{2,4}\b)/g, '$1\n$2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseTillPaymentSms(rawMessage, sender = '') {
  const normalizedMsg = normalizeGluedSelcomText(rawMessage);
  const combinedSource = `${sender} ${normalizedMsg}`;

  const headPart =
    normalizedMsg.split(
      /\b(?:salio(?:\s+\w+){0,2}|new\s+(?:[a-z0-9-]+\s+){0,3}balance|current\s+balance|available\s+balance|balance\s*[:=-]?|bal\s*[:=-]?|makato|tozo|fee|commission)\b/i,
    )[0] || normalizedMsg;

  const amount = extractEarliestAmount(headPart) ?? extractEarliestAmount(normalizedMsg);

  let packageId = null;
  if (amount !== null) {
    if (amount >= PACKAGE_PRICES.vip) packageId = 'vip';
    else if (amount >= PACKAGE_PRICES.pro) packageId = 'pro';
    else if (amount >= PACKAGE_PRICES.starter) packageId = 'starter';
  }

  let maskedPhone = null;
  let maskedAccount = null;
  const maskedMatch = normalizedMsg.match(
    /(?:^|[^\d])((?:\+?255|0)?[67]\d{1,2})[\s-]*[*xX#•]{2,10}[\s-]*(\d{2,4})(?!\d)/,
  );
  if (maskedMatch?.[1] && maskedMatch?.[2]) {
    const rawPrefix = maskedMatch[1].replace(/\D/g, '');
    const prefixLocal = rawPrefix.startsWith('255')
      ? `0${rawPrefix.slice(3)}`
      : rawPrefix.startsWith('0')
        ? rawPrefix
        : `0${rawPrefix}`;
    maskedPhone = {
      prefixLocal,
      suffix: maskedMatch[2],
      raw: maskedMatch[0].replace(/^[^\d+]+/, '').trim(),
    };
  } else {
    const maskedAcctMatch = normalizedMsg.match(
      /(?:^|[^\d])(\d{2,6})[\s-]*[*xX#•]{2,10}[\s-]*(\d{2,6})(?!\d)/,
    );
    if (maskedAcctMatch?.[1] && maskedAcctMatch?.[2]) {
      maskedAccount = {
        prefix: maskedAcctMatch[1],
        suffix: maskedAcctMatch[2],
        raw: maskedAcctMatch[0].replace(/^[^\d]+/, '').trim(),
      };
    }
  }

  const payerPhones = [];
  const phoneCandidates =
    normalizedMsg.match(/(?:\+?255[\s-]?|0)?[67][\d\s-]{7,10}\d/g) || [];
  for (const cand of phoneCandidates) {
    const digitsOnly = cand.replace(/\D/g, '');
    if (digitsOnly === SELCOM_TILL_NUMBER) continue;
    const msisdn = normalizeTzMsisdn(digitsOnly);
    if (msisdn && !payerPhones.includes(msisdn)) {
      payerPhones.push(msisdn);
    }
  }
  const payerPhone = payerPhones[0] ?? null;

  let payerName = null;
  const rawText = String(rawMessage || '');
  const spacedText = normalizeGluedSelcomText(rawText);
  const labeledNamePatterns = [
    /\b(?:Payer|Mlipaji|Mteja|Customer|Name|Jina|By)\s*[:#-]?\s*(?:(?:\+?255|0)?[67][\d\s*-]{6,14}\s*[-–]?\s*)?([A-Za-z][A-Za-z\s.'-]{2,60}?)(?:\s*\(|\s*[-–]\s*(?:\+?255|0)?[67]|\s+\d{1,2}\/\d{1,2}\/\d{2,4}|\s+Ref\b|\s+Channel\b|\s+Trans\s*ID\b|\r?\n|,|\.|$)/i,
    /\bkutoka\s+(?:\+?255|0)?[67][\d\s*-]{6,12}\s*[-–]\s*([A-Za-z][A-Za-z\s.'-]{2,50}?)(?:\s+kwenda|\s+salio|\s*\(|\s*,|\.|$)/i,
    /\b(?:kutoka|from)\s+(?:kwa\s+)?(?:(?:\+?255|0)?[67][\d\s*xX#•-]{5,14}\s+)?([A-Za-z][A-Za-z\s.'-]{3,50}?)(?:\s*\(|\s*[-–]|\s+tarehe|\s+on\s|\s+kwenda|\s+salio|\s+ref\b|\s+trans\b|\s*,|\.|$)/i,
  ];
  for (const pattern of labeledNamePatterns) {
    const match = spacedText.match(pattern) || rawText.match(pattern);
    if (match?.[1]) {
      const cleaned = match[1].replace(/\s+/g, ' ').trim();
      const words = normalizeNameWords(cleaned);
      if (words.length >= 2 && !/^(SELCOM|NEXTWAVE|MPESA|TIGOPESA|AIRTEL|HALOPESA|TANQR|CHANNEL|BANK)$/i.test(words[0])) {
        payerName = cleaned.toUpperCase();
        break;
      }
    }
  }

  let transId = null;
  const transIdMatch = normalizedMsg.match(
    /\bTrans\s*ID\s*[:.#-]?\s*([A-Z0-9][A-Z0-9._-]{5,42})/i,
  );
  if (transIdMatch?.[1]) {
    transId = transIdMatch[1].toUpperCase();
  }

  let receiptCode = null;
  const labeledReceipt = normalizedMsg.match(
    /\b(?:kumbukumbu|ref(?:erence)?(?:\s*(?:no|id))?|receipt(?:\s*no)?|muamala(?:\s*no)?|tid)\s*[:.#-]?\s*([A-Z0-9][A-Z0-9._-]{4,28})/i,
  );
  if (labeledReceipt?.[1]) {
    const token = normalizeRefToken(labeledReceipt[1]);
    if (
      token.length >= 5 &&
      !token.includes(SELCOM_TILL_NUMBER) &&
      !CODE_STOPWORDS.has(token) &&
      /\d/.test(token)
    ) {
      receiptCode = token;
    }
  }

  if (!receiptCode) {
    const tokenMatches = normalizedMsg.match(/\b[A-Z0-9]{7,18}\b/gi) || [];
    for (const rawTok of tokenMatches) {
      const upper = rawTok.toUpperCase();
      if (
        upper.includes(SELCOM_TILL_NUMBER) ||
        /TZS|TSH|CHANNEL|PAYER|TRANSID|NEXTWAVE|SELCOM/.test(upper) ||
        CODE_STOPWORDS.has(upper)
      ) {
        continue;
      }
      if (payerPhones.some((p) => upper.includes(p) || upper === `0${p.slice(3)}`)) continue;
      if (/[A-Z]/.test(upper) && /\d/.test(upper)) {
        receiptCode = upper;
        break;
      }
    }
  }

  if (!receiptCode && transId) {
    receiptCode = normalizeRefToken(transId).slice(0, 28);
  }

  let network = 'Selcom';
  if (/m-?pesa|vodacom/i.test(combinedSource)) network = 'Vodacom';
  else if (/tigo\s*-?\s*pesa|mixx|yas\b/i.test(combinedSource)) network = 'Yas';
  else if (/airtel/i.test(combinedSource)) network = 'Airtel';
  else if (/halo\s*-?\s*pesa|halotel/i.test(combinedSource)) network = 'Halotel';
  else if (/\bnmb\b/i.test(combinedSource)) network = 'NMB Bank';
  else if (/\bcrdb\b/i.test(combinedSource)) network = 'CRDB Bank';
  else if (/\bnbc\b/i.test(combinedSource)) network = 'NBC Bank';
  else if (/\babsa\b|\bstanbic\b|\bequity\b|\bexim\b|\bkcb\b|\bpbz\b|\bdtb\b|\bbank\b/i.test(combinedSource)) network = 'Bank';

  const isPushChannelSms = /(?:dream\s*net|61234721|remarks\s*adscenter)/i.test(normalizedMsg);
  const hasPositiveKeyword =
    /(?:umepokea|imepokelewa|received|malipo|lipa\s*namba|61251618|nextwave|selcom\s*pay|merchant#|payer|transid|tanqr|thibitish|confirmed)/i.test(
      normalizedMsg,
    );
  const hasFailureOrOutgoing =
    /(?:imeshindwa|failed|reversed|imerudishwa|refund|cancelled|umemtumia|umetuma|umetolewa|withdrawn|kutolewa)/i.test(
      normalizedMsg,
    );
  const mentionsOurTill =
    normalizedMsg.includes(SELCOM_TILL_NUMBER) || /nextwave\s*store/i.test(normalizedMsg);
  const tillMention = normalizedMsg.match(
    /\b(?:merchant#?|lipa\s*namba|till(?:\s*no)?)\s*[:.#-]?\s*(\d{5,10})\b/i,
  );
  const isWrongTill = Boolean(
    !mentionsOurTill && tillMention?.[1] && tillMention[1] !== SELCOM_TILL_NUMBER,
  );

  // Strict channel separation:
  // - DREAMNET STORE 1 = Automatic Selcom USSD PIN Push (verified exclusively via /api/selcom/order-status AC...)
  // - NEXTWAVE STORE / 61251618 = Manual Lipa Namba SMS Relay (verified via /api/till/verify-claim TILL_AUTO_...)
  const channel = isPushChannelSms
    ? 'selcom_push_auto'
    : mentionsOurTill
      ? 'lipa_namba_61251618'
      : 'unknown';

  const isIncomingPayment = Boolean(
    amount !== null &&
      amount >= PACKAGE_PRICES.starter &&
      hasPositiveKeyword &&
      !hasFailureOrOutgoing &&
      !isWrongTill &&
      !isPushChannelSms &&
      mentionsOurTill,
  );

  return {
    amount,
    receiptCode,
    transId,
    payerName,
    payerPhone,
    payerPhones,
    maskedPhone,
    maskedAccount,
    network,
    packageId,
    channel,
    isIncomingPayment,
  };
}

function isUsableUniqueReceiptCode(code) {
  const tok = normalizeRefToken(code);
  return Boolean(tok && tok.length >= 5 && !tok.includes(SELCOM_TILL_NUMBER) && !/TZS|TSH/.test(tok));
}

function isDuplicateRecord(existingRecord, parsed, cleanMsg, tenMinutesAgo) {
  const sameRef =
    isUsableUniqueReceiptCode(parsed.receiptCode) &&
    isUsableUniqueReceiptCode(existingRecord.parsed?.receiptCode) &&
    normalizeRefToken(existingRecord.parsed.receiptCode) === normalizeRefToken(parsed.receiptCode) &&
    existingRecord.parsed.amount === parsed.amount;
  const sameTrans =
    Boolean(parsed.transId) &&
    Boolean(existingRecord.parsed?.transId) &&
    normalizeRefToken(existingRecord.parsed.transId) === normalizeRefToken(parsed.transId) &&
    existingRecord.parsed.amount === parsed.amount;
  const recentSameText =
    existingRecord.rawMessage === cleanMsg &&
    new Date(existingRecord.receivedAt).getTime() >= tenMinutesAgo;
  return sameRef || sameTrans || recentSameText;
}

export function ingestTillSms(params) {
  const store = readStoreFile();
  const cleanMsg = params.rawMessage.trim().slice(0, 1200);
  const cleanSender = (params.sender || 'SMS').trim().slice(0, 64);
  const parsed = parseTillPaymentSms(cleanMsg, cleanSender);

  const tenMinutesAgo = Date.now() - 10 * 60 * 1000;
  const existing = store.records.find((r) => isDuplicateRecord(r, parsed, cleanMsg, tenMinutesAgo));

  if (existing) {
    return { record: existing, duplicate: true };
  }

  const record = {
    id: `SMS-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    receivedAt: new Date().toISOString(),
    sender: cleanSender,
    rawMessage: cleanMsg,
    isSimulation: Boolean(params.isSimulation),
    parsed,
    status: parsed.isIncomingPayment ? 'unmatched' : 'ignored',
  };

  store.records = [record, ...store.records].slice(0, MAX_RECORDS);
  writeStoreFile(store);
  return { record, duplicate: false };
}

export function splitBulkSmsMessages(rawText) {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const headerSplit = normalized
    .split(/(?=(?:^|\n)(?:From\s*:|Selcom\s+Pay\b)|Selcom\s+Pay(?=NEXTWAVE))/i)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length >= 5);

  if (headerSplit.length > 1) {
    return headerSplit.slice(0, 40);
  }

  const blockSplit = normalized
    .split(/\n{3,}|^[-=]{3,}$/m)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length >= 5);

  return (blockSplit.length > 1 ? blockSplit : [normalized]).slice(0, 40);
}

export function ingestMultipleTillSms(params) {
  const chunks = splitBulkSmsMessages(params.rawText);
  const ingested = [];
  let duplicateCount = 0;

  for (const chunk of chunks) {
    let chunkSender = (params.sender || 'Admin Paste').trim();
    let chunkBody = chunk;
    const fromMatch = chunkBody.match(/^From\s*:\s*([^\n]+)\n([\s\S]+)$/i);
    if (fromMatch?.[1] && fromMatch?.[2]) {
      chunkSender = fromMatch[1].trim().slice(0, 64);
      chunkBody = fromMatch[2].trim();
    }
    const { record, duplicate } = ingestTillSms({
      rawMessage: chunkBody,
      sender: chunkSender,
      isSimulation: params.isSimulation,
    });
    if (duplicate) {
      duplicateCount += 1;
    } else {
      ingested.push(record);
    }
  }

  return {
    ingested,
    duplicateCount,
    records: listTillSmsRecords(),
  };
}

function phoneMatchesMasked(localPhone, masked) {
  if (!localPhone || !masked) return false;
  return localPhone.startsWith(masked.prefixLocal) && localPhone.endsWith(masked.suffix);
}

function accountMatchesMasked(rawInput, maskedAccount) {
  if (!rawInput || !maskedAccount) return false;
  const digits = String(rawInput).replace(/\D/g, '');
  return (
    digits.length >= 8 &&
    digits.startsWith(maskedAccount.prefix) &&
    digits.endsWith(maskedAccount.suffix)
  );
}

function extractEmbeddedLocalPhone(rawInput) {
  const direct = toLocalTzPhoneDigits(rawInput);
  if (direct) return direct;
  const m = String(rawInput || '').match(/(?:\+?255[\s-]?|0)?[67][\d\s-]{7,10}\d/);
  return m?.[0] ? toLocalTzPhoneDigits(m[0]) : null;
}

function extractEmbeddedMsisdn(rawInput) {
  const direct = normalizeTzMsisdn(rawInput);
  if (direct) return direct;
  const m = String(rawInput || '').match(/(?:\+?255[\s-]?|0)?[67][\d\s-]{7,10}\d/);
  return m?.[0] ? normalizeTzMsisdn(m[0]) : null;
}

function normalizeNameTokensWithInitials(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 1);
}

function payerNameMatches(inputName, recordName) {
  if (!inputName || !recordName) return false;
  const queryWords = normalizeNameWords(inputName);
  const recordWords = normalizeNameWords(recordName);
  if (queryWords.length < 2 || recordWords.length < 2) return false;

  const queryInitials = normalizeNameTokensWithInitials(inputName);
  const recordInitials = normalizeNameTokensWithInitials(recordName);

  // Count how many full words match exactly or by 4+ char prefix
  const fullMatches = queryWords.filter((qw) =>
    recordWords.some(
      (rw) =>
        rw === qw ||
        (qw.length >= 4 && rw.startsWith(qw)) ||
        (rw.length >= 4 && qw.startsWith(rw)),
    ),
  );
  if (fullMatches.length < 2) return false;

  // Allow abbreviated middle-name initials (e.g. "JOHN P MUSA" <-> "JOHN PAUL MUSA")
  return queryWords.every((qw) =>
    recordInitials.some(
      (rw) =>
        rw === qw ||
        (rw.length === 1 && qw.startsWith(rw)) ||
        (qw.length >= 4 && rw.startsWith(qw)) ||
        (rw.length >= 4 && qw.startsWith(rw)),
    ),
  ) || (queryInitials.length === recordInitials.length && fullMatches.length >= 2 && queryInitials.every((qw, i) => {
    const rw = recordInitials[i];
    return rw === qw || (rw.length === 1 && qw.startsWith(rw)) || (qw.length === 1 && rw.startsWith(qw));
  }));
}

function hasNameWordOverlap(inputName, recordName) {
  if (!inputName || !recordName) return false;
  const queryWords = normalizeNameWords(inputName).filter((w) => w.length >= 3);
  const recordWords = normalizeNameWords(recordName).filter((w) => w.length >= 3);
  if (queryWords.length === 0 || recordWords.length === 0) return false;
  return queryWords.some((qw) =>
    recordWords.some((rw) => rw === qw || (qw.length >= 4 && rw.startsWith(qw)) || (rw.length >= 4 && qw.startsWith(rw))),
  );
}

export function isPushChannelSmsText(rawMessage) {
  return /(?:dream\s*net|61234721|remarks\s*adscenter)/i.test(String(rawMessage || ''));
}

export function getEffectiveParsed(record) {
  const existing = record?.parsed || {};
  // Self-heal records previously stored by the older parser with glued "61251618TZS" receiptCode
  // or missing channel classification (especially DREAMNET STORE 1 / Till 61234721 USSD Push SMS)
  const brokenReceipt =
    typeof existing.receiptCode === 'string' &&
    (existing.receiptCode.includes(SELCOM_TILL_NUMBER) || /TZS|TSH/i.test(existing.receiptCode));
  const missingChannel = !existing.channel;
  const rawIsPush = isPushChannelSmsText(record?.rawMessage);
  if (
    record?.rawMessage &&
    (brokenReceipt ||
      missingChannel ||
      rawIsPush ||
      (!existing.transId && /Trans\s*ID/i.test(record.rawMessage)))
  ) {
    return parseTillPaymentSms(record.rawMessage, record.sender || '');
  }
  return existing;
}

function evaluateTillMatch(record, params, expectedAmount) {
  if (record.isSimulation) return { kind: 'none' };
  const parsed = getEffectiveParsed(record);
  const isPushChannel =
    isPushChannelSmsText(record.rawMessage) || parsed.channel === 'selcom_push_auto';
  if (!parsed.isIncomingPayment && !isPushChannel) return { kind: 'none' };

  const rawInput = params.reference.trim();
  const cleanRef = normalizeRefToken(rawInput);
  const pastedParsed = rawInput.length > 25 ? parseTillPaymentSms(rawInput) : null;

  const refMsisdn = extractEmbeddedMsisdn(rawInput);
  const profileMsisdn = params.payerPhone ? normalizeTzMsisdn(params.payerPhone) : null;
  const refLocalPhone = extractEmbeddedLocalPhone(rawInput);
  const profileLocalPhone = params.payerPhone ? toLocalTzPhoneDigits(params.payerPhone) : null;

  const recordReceipt = isUsableUniqueReceiptCode(parsed.receiptCode)
    ? normalizeRefToken(parsed.receiptCode)
    : '';
  const recordTransNorm = parsed.transId ? normalizeRefToken(parsed.transId) : '';
  const recordTransTail = parsed.transId
    ? normalizeRefToken(parsed.transId.split(/[.-]/).pop() || '')
    : '';

  const candidateTokens = [
    cleanRef,
    pastedParsed?.receiptCode && isUsableUniqueReceiptCode(pastedParsed.receiptCode)
      ? normalizeRefToken(pastedParsed.receiptCode)
      : '',
    pastedParsed?.transId ? normalizeRefToken(pastedParsed.transId) : '',
  ].filter((t) => t.length >= 5 && !t.includes(SELCOM_TILL_NUMBER));

  const tokenMatched = candidateTokens.some(
    (tok) =>
      (recordReceipt &&
        (recordReceipt === tok ||
          (tok.length >= 8 && (recordReceipt.endsWith(tok) || tok.endsWith(recordReceipt))))) ||
      (recordTransNorm &&
        (recordTransNorm === tok ||
          (tok.length >= 8 && (recordTransNorm.endsWith(tok) || recordTransNorm.includes(tok))))) ||
      (recordTransTail.length >= 5 && recordTransTail === tok),
  );

  const recordPhones =
    Array.isArray(parsed.payerPhones) && parsed.payerPhones.length > 0
      ? parsed.payerPhones
      : parsed.payerPhone
        ? [parsed.payerPhone]
        : [];
  const exactPhoneMatched =
    recordPhones.length > 0 &&
    ((Boolean(refMsisdn) && recordPhones.includes(refMsisdn)) ||
      (Boolean(profileMsisdn) && recordPhones.includes(profileMsisdn)));

  const maskedRefMatched = phoneMatchesMasked(refLocalPhone, parsed.maskedPhone);
  const maskedProfileMatched = phoneMatchesMasked(profileLocalPhone, parsed.maskedPhone);
  const maskedAcctMatched = accountMatchesMasked(rawInput, parsed.maskedAccount);

  const typedNameMatched = payerNameMatches(rawInput, parsed.payerName);
  const profileNameMatched = payerNameMatches(params.fullName, parsed.payerName);
  const anyNameOverlap =
    hasNameWordOverlap(rawInput, parsed.payerName) ||
    hasNameWordOverlap(params.fullName, parsed.payerName);
  const isOwnAccountPhone = Boolean(
    refLocalPhone && profileLocalPhone && refLocalPhone === profileLocalPhone,
  );

  let identityMatched = false;
  let needsNameForSecurity = false;

  if (!rawInput) {
    identityMatched =
      exactPhoneMatched ||
      (maskedProfileMatched && (profileNameMatched || hasNameWordOverlap(params.fullName, parsed.payerName)));
  } else {
    const secureMaskedPhoneMatch =
      (maskedRefMatched && (isOwnAccountPhone || anyNameOverlap || !parsed.payerName)) ||
      (maskedProfileMatched && (typedNameMatched || profileNameMatched));

    const secureMaskedAccountMatch =
      maskedAcctMatched && (typedNameMatched || profileNameMatched || anyNameOverlap);

    const strictTypedNameMatch =
      typedNameMatched && (!parsed.maskedPhone || !refLocalPhone || maskedRefMatched);

    identityMatched =
      tokenMatched ||
      exactPhoneMatched ||
      secureMaskedPhoneMatch ||
      secureMaskedAccountMatch ||
      strictTypedNameMatch;

    if (!identityMatched && maskedRefMatched && parsed.payerName) {
      needsNameForSecurity = true;
    }
  }

  if (!identityMatched) {
    return { kind: needsNameForSecurity ? 'need_name' : 'none', parsed };
  }

  // Hard cross-channel block: DREAMNET STORE 1 SMS belongs exclusively to automatic USSD PIN Push
  // and can NEVER be reused to activate an account via Lipa Namba 61251618 SMS Relay.
  if (isPushChannel) {
    return { kind: 'push_channel_blocked', parsed };
  }

  if (record.status === 'claimed') {
    const claimedUser = String(record.claimedByUsername || '').trim().toLowerCase();
    const requestUser = String(params.username || '').trim().toLowerCase();
    if (claimedUser && requestUser && claimedUser === requestUser) {
      const recordAmount = Number(parsed.amount ?? 0);
      if (
        !Number.isFinite(recordAmount) ||
        recordAmount < expectedAmount ||
        recordAmount < PACKAGE_PRICES.starter
      ) {
        return { kind: 'amount_insufficient', parsed };
      }
      // Allow the SAME account owner to retry activation if the previous step failed transiently
      return { kind: 'reclaim_same_owner', parsed };
    }
    return { kind: 'already_claimed', parsed };
  }
  if (record.status !== 'unmatched') {
    return { kind: 'none', parsed };
  }

  const recordAmount = Number(parsed.amount ?? 0);
  if (!Number.isFinite(recordAmount) || recordAmount < expectedAmount || recordAmount < PACKAGE_PRICES.starter) {
    return { kind: 'amount_insufficient', parsed };
  }

  return { kind: 'matched', parsed };
}

function findMatchCandidate(records, params) {
  const expectedAmount = PACKAGE_PRICES[params.packageId];
  if (!expectedAmount) return { outcome: 'invalid_package' };

  let sawAmountInsufficient = false;
  let sawAlreadyClaimed = false;
  let sawPushChannelBlocked = false;
  let sawNeedName = false;
  let firstReclaim = null;

  for (let i = 0; i < records.length; i += 1) {
    const outcome = evaluateTillMatch(records[i], params, expectedAmount);
    if (outcome.kind === 'matched') {
      return { outcome: 'matched', index: i, record: records[i], parsed: outcome.parsed, expectedAmount };
    }
    if (outcome.kind === 'reclaim_same_owner' && !firstReclaim) {
      firstReclaim = { index: i, record: records[i], parsed: outcome.parsed, expectedAmount };
    } else if (outcome.kind === 'push_channel_blocked') {
      sawPushChannelBlocked = true;
    } else if (outcome.kind === 'amount_insufficient') {
      sawAmountInsufficient = true;
    } else if (outcome.kind === 'already_claimed') {
      sawAlreadyClaimed = true;
    } else if (outcome.kind === 'need_name') {
      sawNeedName = true;
    }
  }

  if (firstReclaim) {
    return { outcome: 'reclaim_same_owner', ...firstReclaim };
  }
  if (sawAmountInsufficient) return { outcome: 'amount_insufficient' };
  if (sawAlreadyClaimed) return { outcome: 'already_claimed' };
  if (sawPushChannelBlocked) return { outcome: 'push_channel_blocked' };
  if (sawNeedName) return { outcome: 'need_name' };
  return { outcome: 'no_match' };
}

function buildOrderPayload(matched, parsed, expectedAmount) {
  const token =
    (isUsableUniqueReceiptCode(parsed.receiptCode) ? parsed.receiptCode : null) ||
    parsed.transId ||
    matched.id;
  const orderId =
    matched.claimedOrderId && /^TILL_AUTO_[A-Z0-9]{5,54}$/i.test(String(matched.claimedOrderId))
      ? String(matched.claimedOrderId).toUpperCase()
      : `TILL_AUTO_${normalizeRefToken(token)}`.slice(0, 64);
  return { token, orderId, amount: parsed.amount ?? expectedAmount, network: parsed.network };
}

function matchFromStore(store, params) {
  const cand = findMatchCandidate(store.records, params);
  if (cand.outcome !== 'matched' && cand.outcome !== 'reclaim_same_owner') {
    return { verified: false, reason: cand.outcome };
  }
  const { index, record: matched, parsed, expectedAmount } = cand;
  const { token, orderId, amount, network } = buildOrderPayload(matched, parsed, expectedAmount);
  const claimedAt = matched.claimedAt || new Date().toISOString();

  store.records[index] = {
    ...matched,
    parsed,
    status: 'claimed',
    claimedByUsername: params.username,
    claimedOrderId: orderId,
    claimedAt,
  };

  return {
    verified: true,
    orderId,
    receiptCode: token,
    amount,
    network,
    reclaimed: cand.outcome === 'reclaim_same_owner',
  };
}

export function matchAndClaimTillPayment(params) {
  const store = readStoreFile();
  const result = matchFromStore(store, params);
  if (result.verified) {
    writeStoreFile(store);
  }
  return result;
}

export function setTillSmsRecordStatus(id, status) {
  const store = readStoreFile();
  const idx = store.records.findIndex((r) => r.id === id);
  if (idx === -1) return { ok: false, reason: 'not_found' };
  const target = store.records[idx];
  if (
    status === 'unmatched' &&
    (isPushChannelSmsText(target.rawMessage) || target.parsed?.channel === 'selcom_push_auto')
  ) {
    return { ok: false, reason: 'push_channel_only' };
  }
  if (
    status === 'unmatched' &&
    (!target.parsed?.isIncomingPayment ||
      Number(target.parsed?.amount ?? 0) < PACKAGE_PRICES.starter ||
      target.isSimulation)
  ) {
    return { ok: false, reason: 'invalid_amount' };
  }
  store.records[idx] = {
    ...target,
    status,
  };
  writeStoreFile(store);
  return { ok: true };
}

export function markTillSmsRecordClaimed(params) {
  const store = readStoreFile();
  const idx = store.records.findIndex((r) => r.id === params.id);
  if (idx === -1) return null;
  const updated = {
    ...store.records[idx],
    status: 'claimed',
    claimedByUsername: params.username,
    claimedOrderId: params.orderId,
    claimedAt: new Date().toISOString(),
  };
  store.records[idx] = updated;
  writeStoreFile(store);
  return updated;
}

export async function getTillWebhookSecretAsync() {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (envSecret) {
    return { secret: envSecret, envLocked: true };
  }
  if (isSharedKvConfigured()) {
    const kv = await kvGetJson(TILL_KV_KEY);
    if (
      kv &&
      typeof kv === 'object' &&
      !Array.isArray(kv) &&
      typeof kv.webhookSecret === 'string' &&
      kv.webhookSecret.length >= 16
    ) {
      return { secret: kv.webhookSecret, envLocked: false };
    }
    // Never overwrite KV with empty records on transient read errors or missing secret
    const store = readStoreFile();
    return { secret: store.webhookSecret, envLocked: false };
  }
  const store = readStoreFile();
  return { secret: store.webhookSecret, envLocked: false };
}

export async function rotateTillWebhookSecretAsync() {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (envSecret) {
    return { secret: envSecret, envLocked: true };
  }
  const store = await readStoreAsync();
  const nextSecret = crypto.randomBytes(24).toString('hex');
  await writeStoreAsync({ ...store, webhookSecret: nextSecret });
  return { secret: nextSecret, envLocked: false };
}

export async function listTillSmsRecordsAsync() {
  const [kvStore, neonRecords] = await Promise.all([readStoreAsync(), listNeonTillRecords()]);
  if (!neonRecords) return kvStore.records;
  return mergeTillRecords(neonRecords, kvStore.records);
}

export async function ingestTillSmsAsync(params) {
  const [store, neonRecords] = await Promise.all([readStoreAsync(), listNeonTillRecords()]);
  const merged = neonRecords ? mergeTillRecords(neonRecords, store.records) : store.records;
  const cleanMsg = params.rawMessage.trim().slice(0, 1200);
  const cleanSender = (params.sender || 'SMS').trim().slice(0, 64);
  const parsed = parseTillPaymentSms(cleanMsg, cleanSender);

  const tenMinutesAgo = Date.now() - 10 * 60 * 1000;
  const existing = merged.find((r) => isDuplicateRecord(r, parsed, cleanMsg, tenMinutesAgo));

  if (existing) {
    // Ensure existing record is also safely persisted in Neon
    if (neonRecords) await upsertNeonTillRecord(existing);
    return { record: existing, duplicate: true };
  }

  const record = {
    id: `SMS-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    receivedAt: new Date().toISOString(),
    sender: cleanSender,
    rawMessage: cleanMsg,
    isSimulation: Boolean(params.isSimulation),
    parsed,
    status: parsed.isIncomingPayment ? 'unmatched' : 'ignored',
  };

  store.records = [record, ...store.records].slice(0, MAX_RECORDS);
  await Promise.all([writeStoreAsync(store), upsertNeonTillRecord(record)]);
  return { record, duplicate: false };
}

export async function ingestMultipleTillSmsAsync(params) {
  const chunks = splitBulkSmsMessages(params.rawText);
  const ingested = [];
  let duplicateCount = 0;

  for (const chunk of chunks) {
    let chunkSender = (params.sender || 'Admin Paste').trim();
    let chunkBody = chunk;
    const fromMatch = chunkBody.match(/^From\s*:\s*([^\n]+)\n([\s\S]+)$/i);
    if (fromMatch?.[1] && fromMatch?.[2]) {
      chunkSender = fromMatch[1].trim().slice(0, 64);
      chunkBody = fromMatch[2].trim();
    }
    const { record, duplicate } = await ingestTillSmsAsync({
      rawMessage: chunkBody,
      sender: chunkSender,
      isSimulation: params.isSimulation,
    });
    if (duplicate) {
      duplicateCount += 1;
    } else {
      ingested.push(record);
    }
  }

  return {
    ingested,
    duplicateCount,
    records: await listTillSmsRecordsAsync(),
  };
}

export async function matchAndClaimTillPaymentAsync(params) {
  const [store, neonRecords] = await Promise.all([readStoreAsync(), listNeonTillRecords()]);
  const merged = neonRecords ? mergeTillRecords(neonRecords, store.records) : store.records;

  const cand = findMatchCandidate(merged, params);
  if (cand.outcome !== 'matched' && cand.outcome !== 'reclaim_same_owner') {
    return { verified: false, reason: cand.outcome };
  }

  const { record: matched, parsed, expectedAmount } = cand;
  const { token, orderId, amount, network } = buildOrderPayload(matched, parsed, expectedAmount);
  const claimedAt = matched.claimedAt || new Date().toISOString();

  // Atomic lock in Neon PostgreSQL so two users can NEVER claim the same SMS simultaneously
  const dbClaim = await atomicClaimNeonTillRecord(matched, params, orderId, parsed, claimedAt);
  if (dbClaim.usedDb && !dbClaim.ok) {
    return { verified: false, reason: 'already_claimed' };
  }

  const updatedRecord = {
    ...matched,
    parsed,
    status: 'claimed',
    claimedByUsername: params.username,
    claimedOrderId: orderId,
    claimedAt,
  };
  const kvIdx = store.records.findIndex((r) => r.id === matched.id);
  if (kvIdx >= 0) {
    store.records[kvIdx] = updatedRecord;
  } else {
    store.records = [updatedRecord, ...store.records].slice(0, MAX_RECORDS);
  }
  await writeStoreAsync(store);

  return {
    verified: true,
    orderId,
    receiptCode: token,
    amount,
    network,
    reclaimed: cand.outcome === 'reclaim_same_owner',
  };
}

export async function setTillSmsRecordStatusAsync(id, status) {
  const [store, neonRecords] = await Promise.all([readStoreAsync(), listNeonTillRecords()]);
  const merged = neonRecords ? mergeTillRecords(neonRecords, store.records) : store.records;
  const target = merged.find((r) => r.id === id);
  if (!target) return { ok: false, reason: 'not_found' };
  if (
    status === 'unmatched' &&
    (isPushChannelSmsText(target.rawMessage) || target.parsed?.channel === 'selcom_push_auto')
  ) {
    return { ok: false, reason: 'push_channel_only' };
  }
  if (
    status === 'unmatched' &&
    (!target.parsed?.isIncomingPayment ||
      Number(target.parsed?.amount ?? 0) < PACKAGE_PRICES.starter ||
      target.isSimulation)
  ) {
    return { ok: false, reason: 'invalid_amount' };
  }
  const updated = { ...target, status };
  const idx = store.records.findIndex((r) => r.id === id);
  if (idx >= 0) store.records[idx] = updated;
  else store.records = [updated, ...store.records].slice(0, MAX_RECORDS);
  await writeStoreAsync(store);
  if (isNeonConfigured()) {
    try {
      const sql = getSqlClient();
      await ensureTillSmsTable(sql);
      await upsertNeonTillRecord(updated);
      await sql.query(`UPDATE till_sms_records SET status = $2 WHERE id = $1`, [id, status]);
    } catch {
      // Non-fatal fallback if DB temporarily unreachable
    }
  }
  return { ok: true };
}

export async function markTillSmsRecordClaimedAsync(params) {
  const [store, neonRecords] = await Promise.all([readStoreAsync(), listNeonTillRecords()]);
  const merged = neonRecords ? mergeTillRecords(neonRecords, store.records) : store.records;
  const target = merged.find((r) => r.id === params.id);
  if (!target) return null;
  const claimedAt = new Date().toISOString();
  const updated = {
    ...target,
    status: 'claimed',
    claimedByUsername: params.username,
    claimedOrderId: params.orderId,
    claimedAt,
  };
  const idx = store.records.findIndex((r) => r.id === params.id);
  if (idx >= 0) store.records[idx] = updated;
  else store.records = [updated, ...store.records].slice(0, MAX_RECORDS);
  await writeStoreAsync(store);
  if (isNeonConfigured()) {
    try {
      const sql = getSqlClient();
      await ensureTillSmsTable(sql);
      await upsertNeonTillRecord(updated);
      await sql.query(
        `UPDATE till_sms_records
         SET status = 'claimed',
             claimed_by_username = $2,
             claimed_order_id = $3,
             claimed_at = $4::timestamptz
         WHERE id = $1`,
        [params.id, params.username, params.orderId, claimedAt],
      );
    } catch {
      // Non-fatal fallback if DB temporarily unreachable
    }
  }
  return updated;
}
