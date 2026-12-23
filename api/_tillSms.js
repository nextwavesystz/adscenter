import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  getWritableDataDir,
  isSharedKvConfigured,
  kvGetJson,
  kvSetJson,
} from './_kv.js';
import { normalizeTzMsisdn, PACKAGE_PRICES } from './_selcom.js';

const STORE_DIR = getWritableDataDir();
const STORE_FILE = path.join(STORE_DIR, 'till-sms-store.json');
const TILL_KV_KEY = 'adscenter:till_sms_store_v1';
const MAX_RECORDS = 300;
const SELCOM_TILL_NUMBER = '61251618';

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
  const amountPatterns = [
    /(?:tzs|tshs?|shs?)\.?\s*([0-9][0-9,\s]{2,11})(?:\.\d{1,2})?/gi,
    /([0-9][0-9,]{2,10})(?:\.\d{1,2})?\s*(?:\/=|tzs|tshs?|shs?)\b/gi,
    /(?:kiasi|amount)\s*[:=-]?\s*(?:tzs|tshs?|shs?)?\.?\s*([0-9][0-9,\s]{2,11})/gi,
  ];
  let best = null;
  for (const pattern of amountPatterns) {
    for (const m of segment.matchAll(pattern)) {
      if (!m?.[1] || typeof m.index !== 'number') continue;
      const digits = m[1].replace(/[,\s]/g, '');
      const parsedInt = Number(digits);
      if (
        Number.isFinite(parsedInt) &&
        parsedInt >= 100 &&
        String(parsedInt) !== SELCOM_TILL_NUMBER
      ) {
        if (!best || m.index < best.index) {
          best = { index: m.index, amount: Math.round(parsedInt) };
        }
      }
    }
  }
  return best ? best.amount : null;
}

export function parseTillPaymentSms(rawMessage, sender = '') {
  const normalizedMsg = String(rawMessage || '').replace(/\s+/g, ' ').trim();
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
  const maskedMatch = normalizedMsg.match(
    /(?:^|[^\d])((?:\+?255|0)?[67]\d{2})[\s-]*[*xX#]{2,6}[\s-]*(\d{2,4})(?!\d)/,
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
      raw: maskedMatch[0].trim(),
    };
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
  const labeledNamePatterns = [
    /\b(?:Payer|Mlipaji|Mteja|Customer|Name|Jina|By)\s*[:#-]?\s*([A-Za-z][A-Za-z\s.'-]{2,60}?)(?:\s*\(|\s*[-–]\s*(?:\+?255|0)?[67]|\r?\n|,|\.|$)/i,
    /\bkutoka\s+(?:\+?255|0)?[67][\d\s*-]{6,12}\s*[-–]\s*([A-Za-z][A-Za-z\s.'-]{2,50}?)(?:\s+kwenda|\s+salio|\s*\(|\s*,|\.|$)/i,
    /\b(?:kutoka|from)\s+(?:kwa\s+)?([A-Za-z][A-Za-z\s.'-]{3,50}?)(?:\s*\(|\s*[-–]|\s+tarehe|\s+on\s|\s+kwenda|\s+salio|\s+ref|\s+trans|\s*,|\.|$)/i,
  ];
  for (const pattern of labeledNamePatterns) {
    const match = rawText.match(pattern) || normalizedMsg.match(pattern);
    if (match?.[1]) {
      const cleaned = match[1].replace(/\s+/g, ' ').trim();
      const words = normalizeNameWords(cleaned);
      if (words.length >= 2 && !/^(SELCOM|NEXTWAVE|MPESA|TIGOPESA|AIRTEL|HALOPESA|TANQR)$/i.test(words[0])) {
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
    if (token.length >= 5 && token !== SELCOM_TILL_NUMBER && !CODE_STOPWORDS.has(token) && /\d/.test(token)) {
      receiptCode = token;
    }
  }

  if (!receiptCode) {
    const tokenMatches = normalizedMsg.match(/\b[A-Z0-9]{7,18}\b/gi) || [];
    for (const rawTok of tokenMatches) {
      const upper = rawTok.toUpperCase();
      if (upper === SELCOM_TILL_NUMBER || CODE_STOPWORDS.has(upper)) continue;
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
  else if (/tigo|mixx|yas/i.test(combinedSource)) network = 'Yas';
  else if (/airtel/i.test(combinedSource)) network = 'Airtel';
  else if (/halopesa|halotel/i.test(combinedSource)) network = 'Halotel';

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

  const isIncomingPayment = Boolean(
    amount !== null &&
      amount >= PACKAGE_PRICES.starter &&
      hasPositiveKeyword &&
      !hasFailureOrOutgoing &&
      !isWrongTill,
  );

  return {
    amount,
    receiptCode,
    transId,
    payerName,
    payerPhone,
    payerPhones,
    maskedPhone,
    network,
    packageId,
    isIncomingPayment,
  };
}

export function ingestTillSms(params) {
  const store = readStoreFile();
  const cleanMsg = params.rawMessage.trim().slice(0, 1200);
  const cleanSender = (params.sender || 'SMS').trim().slice(0, 64);
  const parsed = parseTillPaymentSms(cleanMsg, cleanSender);

  const tenMinutesAgo = Date.now() - 10 * 60 * 1000;
  const existing = store.records.find((r) => {
    const sameRef =
      Boolean(parsed.receiptCode) &&
      r.parsed.receiptCode === parsed.receiptCode &&
      r.parsed.amount === parsed.amount;
    const sameTrans =
      Boolean(parsed.transId) &&
      r.parsed.transId === parsed.transId &&
      r.parsed.amount === parsed.amount;
    const recentSameText =
      r.rawMessage === cleanMsg && new Date(r.receivedAt).getTime() >= tenMinutesAgo;
    return sameRef || sameTrans || recentSameText;
  });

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
    .split(/(?=(?:^|\n)(?:From\s*:|Selcom\s+Pay\b))/i)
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

function payerNameMatches(inputName, recordName) {
  if (!inputName || !recordName) return false;
  const queryWords = normalizeNameWords(inputName);
  const recordWords = normalizeNameWords(recordName);
  if (queryWords.length < 2 || recordWords.length < 2) return false;

  return queryWords.every((qw) =>
    recordWords.some((rw) => rw === qw || (qw.length >= 4 && rw.startsWith(qw))),
  );
}

export function matchAndClaimTillPayment(params) {
  const expectedAmount = PACKAGE_PRICES[params.packageId];
  if (!expectedAmount) return { verified: false };

  const store = readStoreFile();
  const rawInput = params.reference.trim();
  const cleanRef = normalizeRefToken(rawInput);

  const pastedParsed = rawInput.length > 25 ? parseTillPaymentSms(rawInput) : null;

  const refMsisdn = normalizeTzMsisdn(rawInput);
  const profileMsisdn = params.payerPhone ? normalizeTzMsisdn(params.payerPhone) : null;
  const refLocalPhone = toLocalTzPhoneDigits(rawInput);
  const profileLocalPhone = params.payerPhone ? toLocalTzPhoneDigits(params.payerPhone) : null;

  const matchIdx = store.records.findIndex((r) => {
    if (r.status !== 'unmatched' || !r.parsed.isIncomingPayment || r.isSimulation) return false;
    const recordAmount = Number(r.parsed.amount ?? 0);
    if (!Number.isFinite(recordAmount) || recordAmount < expectedAmount || recordAmount < PACKAGE_PRICES.starter) {
      return false;
    }

    const recordReceipt = r.parsed.receiptCode ? normalizeRefToken(r.parsed.receiptCode) : '';
    const recordTransNorm = r.parsed.transId ? normalizeRefToken(r.parsed.transId) : '';
    const recordTransTail = r.parsed.transId
      ? normalizeRefToken(r.parsed.transId.split(/[.-]/).pop() || '')
      : '';

    const candidateTokens = [
      cleanRef,
      pastedParsed?.receiptCode ? normalizeRefToken(pastedParsed.receiptCode) : '',
      pastedParsed?.transId ? normalizeRefToken(pastedParsed.transId) : '',
    ].filter((t) => t.length >= 6);

    const tokenMatched = candidateTokens.some(
      (tok) =>
        (recordReceipt && recordReceipt === tok) ||
        (recordTransNorm &&
          (recordTransNorm === tok || (tok.length >= 10 && recordTransNorm.endsWith(tok)))) ||
        (recordTransTail.length >= 6 && recordTransTail === tok),
    );

    const recordPhones = Array.isArray(r.parsed.payerPhones) && r.parsed.payerPhones.length > 0
      ? r.parsed.payerPhones
      : r.parsed.payerPhone
        ? [r.parsed.payerPhone]
        : [];
    const exactPhoneMatched =
      recordPhones.length > 0 &&
      ((Boolean(refMsisdn) && recordPhones.includes(refMsisdn)) ||
        (Boolean(profileMsisdn) && recordPhones.includes(profileMsisdn)));

    const maskedRefMatched = phoneMatchesMasked(refLocalPhone, r.parsed.maskedPhone);
    const maskedProfileMatched = phoneMatchesMasked(profileLocalPhone, r.parsed.maskedPhone);
    const maskedPhoneMatched = maskedRefMatched || maskedProfileMatched;

    if (!rawInput) {
      return (
        exactPhoneMatched ||
        (maskedProfileMatched && payerNameMatches(params.fullName, r.parsed.payerName))
      );
    }

    const typedNameMatched = payerNameMatches(rawInput, r.parsed.payerName);
    const profileNameMatched = payerNameMatches(params.fullName, r.parsed.payerName);

    const strictMaskedMatch =
      maskedPhoneMatched &&
      (maskedRefMatched || typedNameMatched || profileNameMatched);

    const strictTypedNameMatch =
      typedNameMatched && (!r.parsed.maskedPhone || !refLocalPhone || maskedRefMatched);

    return tokenMatched || exactPhoneMatched || strictMaskedMatch || strictTypedNameMatch;
  });

  if (matchIdx === -1) {
    return { verified: false };
  }

  const matched = store.records[matchIdx];
  const token = matched.parsed.receiptCode || matched.parsed.transId || matched.id;
  const orderId = `TILL_AUTO_${normalizeRefToken(token)}`.slice(0, 64);
  const claimedAt = new Date().toISOString();

  store.records[matchIdx] = {
    ...matched,
    status: 'claimed',
    claimedByUsername: params.username,
    claimedOrderId: orderId,
    claimedAt,
  };
  writeStoreFile(store);

  return {
    verified: true,
    orderId,
    receiptCode: matched.parsed.receiptCode || matched.parsed.transId || matched.id,
    amount: matched.parsed.amount ?? expectedAmount,
    network: matched.parsed.network,
  };
}

export function setTillSmsRecordStatus(id, status) {
  const store = readStoreFile();
  const idx = store.records.findIndex((r) => r.id === id);
  if (idx === -1) return { ok: false, reason: 'not_found' };
  const target = store.records[idx];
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
    const store = readStoreFile();
    await writeStoreAsync(store);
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
  return (await readStoreAsync()).records;
}

export async function ingestTillSmsAsync(params) {
  const store = await readStoreAsync();
  const cleanMsg = params.rawMessage.trim().slice(0, 1200);
  const cleanSender = (params.sender || 'SMS').trim().slice(0, 64);
  const parsed = parseTillPaymentSms(cleanMsg, cleanSender);

  const tenMinutesAgo = Date.now() - 10 * 60 * 1000;
  const existing = store.records.find((r) => {
    const sameRef =
      Boolean(parsed.receiptCode) &&
      r.parsed.receiptCode === parsed.receiptCode &&
      r.parsed.amount === parsed.amount;
    const sameTrans =
      Boolean(parsed.transId) &&
      r.parsed.transId === parsed.transId &&
      r.parsed.amount === parsed.amount;
    const recentSameText =
      r.rawMessage === cleanMsg && new Date(r.receivedAt).getTime() >= tenMinutesAgo;
    return sameRef || sameTrans || recentSameText;
  });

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
  await writeStoreAsync(store);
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
  const expectedAmount = PACKAGE_PRICES[params.packageId];
  if (!expectedAmount) return { verified: false };

  const store = await readStoreAsync();
  const rawInput = params.reference.trim();
  const cleanRef = normalizeRefToken(rawInput);
  const pastedParsed = rawInput.length > 25 ? parseTillPaymentSms(rawInput) : null;

  const refMsisdn = normalizeTzMsisdn(rawInput);
  const profileMsisdn = params.payerPhone ? normalizeTzMsisdn(params.payerPhone) : null;
  const refLocalPhone = toLocalTzPhoneDigits(rawInput);
  const profileLocalPhone = params.payerPhone ? toLocalTzPhoneDigits(params.payerPhone) : null;

  const matchIdx = store.records.findIndex((r) => {
    if (r.status !== 'unmatched' || !r.parsed.isIncomingPayment || r.isSimulation) return false;
    const recordAmount = Number(r.parsed.amount ?? 0);
    if (!Number.isFinite(recordAmount) || recordAmount < expectedAmount || recordAmount < PACKAGE_PRICES.starter) {
      return false;
    }

    const recordReceipt = r.parsed.receiptCode ? normalizeRefToken(r.parsed.receiptCode) : '';
    const recordTransNorm = r.parsed.transId ? normalizeRefToken(r.parsed.transId) : '';
    const recordTransTail = r.parsed.transId
      ? normalizeRefToken(r.parsed.transId.split(/[.-]/).pop() || '')
      : '';

    const candidateTokens = [
      cleanRef,
      pastedParsed?.receiptCode ? normalizeRefToken(pastedParsed.receiptCode) : '',
      pastedParsed?.transId ? normalizeRefToken(pastedParsed.transId) : '',
    ].filter((t) => t.length >= 6);

    const tokenMatched = candidateTokens.some(
      (tok) =>
        (recordReceipt && recordReceipt === tok) ||
        (recordTransNorm &&
          (recordTransNorm === tok || (tok.length >= 10 && recordTransNorm.endsWith(tok)))) ||
        (recordTransTail.length >= 6 && recordTransTail === tok),
    );

    const recordPhones = Array.isArray(r.parsed.payerPhones) && r.parsed.payerPhones.length > 0
      ? r.parsed.payerPhones
      : r.parsed.payerPhone
        ? [r.parsed.payerPhone]
        : [];
    const exactPhoneMatched =
      recordPhones.length > 0 &&
      ((Boolean(refMsisdn) && recordPhones.includes(refMsisdn)) ||
        (Boolean(profileMsisdn) && recordPhones.includes(profileMsisdn)));

    const maskedRefMatched = phoneMatchesMasked(refLocalPhone, r.parsed.maskedPhone);
    const maskedProfileMatched = phoneMatchesMasked(profileLocalPhone, r.parsed.maskedPhone);
    const maskedPhoneMatched = maskedRefMatched || maskedProfileMatched;

    if (!rawInput) {
      return (
        exactPhoneMatched ||
        (maskedProfileMatched && payerNameMatches(params.fullName, r.parsed.payerName))
      );
    }

    const typedNameMatched = payerNameMatches(rawInput, r.parsed.payerName);
    const profileNameMatched = payerNameMatches(params.fullName, r.parsed.payerName);

    const strictMaskedMatch =
      maskedPhoneMatched &&
      (maskedRefMatched || typedNameMatched || profileNameMatched);

    const strictTypedNameMatch =
      typedNameMatched && (!r.parsed.maskedPhone || !refLocalPhone || maskedRefMatched);

    return tokenMatched || exactPhoneMatched || strictMaskedMatch || strictTypedNameMatch;
  });

  if (matchIdx === -1) {
    return { verified: false };
  }

  const matched = store.records[matchIdx];
  const token = matched.parsed.receiptCode || matched.parsed.transId || matched.id;
  const orderId = `TILL_AUTO_${normalizeRefToken(token)}`.slice(0, 64);
  const claimedAt = new Date().toISOString();

  store.records[matchIdx] = {
    ...matched,
    status: 'claimed',
    claimedByUsername: params.username,
    claimedOrderId: orderId,
    claimedAt,
  };
  await writeStoreAsync(store);

  return {
    verified: true,
    orderId,
    receiptCode: matched.parsed.receiptCode || matched.parsed.transId || matched.id,
    amount: matched.parsed.amount ?? expectedAmount,
    network: matched.parsed.network,
  };
}

export async function setTillSmsRecordStatusAsync(id, status) {
  const store = await readStoreAsync();
  const idx = store.records.findIndex((r) => r.id === id);
  if (idx === -1) return { ok: false, reason: 'not_found' };
  const target = store.records[idx];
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
  await writeStoreAsync(store);
  return { ok: true };
}

export async function markTillSmsRecordClaimedAsync(params) {
  const store = await readStoreAsync();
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
  await writeStoreAsync(store);
  return updated;
}
