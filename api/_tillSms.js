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

function normalizeGluedSelcomText(raw) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/(Selcom\s+Pay)(?=[A-Z0-9])/gi, '$1\n')
    .replace(/(NEXTWAVE\s+STORE)(?=[A-Z0-9])/gi, '$1\n')
    .replace(/([^\s\n])(Merchant#)/gi, '$1\n$2')
    .replace(/([^\s\n])((?:Lipa\s*Namba|Trans\s*ID|Ref(?:erence)?|Channel|Payer|Mlipaji|Amount|Kiasi)\b)/gi, '$1\n$2')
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
    maskedAccount,
    network,
    packageId,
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

function payerNameMatches(inputName, recordName) {
  if (!inputName || !recordName) return false;
  const queryWords = normalizeNameWords(inputName);
  const recordWords = normalizeNameWords(recordName);
  if (queryWords.length < 2 || recordWords.length < 2) return false;

  return queryWords.every((qw) =>
    recordWords.some((rw) => rw === qw || (qw.length >= 4 && rw.startsWith(qw))),
  );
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

function getEffectiveParsed(record) {
  const existing = record?.parsed || {};
  // Self-heal records previously stored by the older parser with glued "61251618TZS" receiptCode
  const brokenReceipt =
    typeof existing.receiptCode === 'string' &&
    (existing.receiptCode.includes(SELCOM_TILL_NUMBER) || /TZS|TSH/i.test(existing.receiptCode));
  if (record?.rawMessage && (brokenReceipt || (!existing.transId && /Trans\s*ID/i.test(record.rawMessage)))) {
    return parseTillPaymentSms(record.rawMessage, record.sender || '');
  }
  return existing;
}

function evaluateTillMatch(record, params, expectedAmount) {
  if (record.isSimulation) return { kind: 'none' };
  const parsed = getEffectiveParsed(record);
  if (!parsed.isIncomingPayment) return { kind: 'none' };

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
  ].filter((t) => t.length >= 6 && !t.includes(SELCOM_TILL_NUMBER));

  const tokenMatched = candidateTokens.some(
    (tok) =>
      (recordReceipt && recordReceipt === tok) ||
      (recordTransNorm &&
        (recordTransNorm === tok || (tok.length >= 10 && recordTransNorm.endsWith(tok)))) ||
      (recordTransTail.length >= 6 && recordTransTail === tok),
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

  if (record.status === 'claimed') {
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

function matchFromStore(store, params) {
  const expectedAmount = PACKAGE_PRICES[params.packageId];
  if (!expectedAmount) return { verified: false, reason: 'invalid_package' };

  let sawAmountInsufficient = false;
  let sawAlreadyClaimed = false;
  let sawNeedName = false;

  for (let i = 0; i < store.records.length; i += 1) {
    const outcome = evaluateTillMatch(store.records[i], params, expectedAmount);
    if (outcome.kind === 'matched') {
      const matched = store.records[i];
      const parsed = outcome.parsed;
      const token =
        (isUsableUniqueReceiptCode(parsed.receiptCode) ? parsed.receiptCode : null) ||
        parsed.transId ||
        matched.id;
      const orderId = `TILL_AUTO_${normalizeRefToken(token)}`.slice(0, 64);
      const claimedAt = new Date().toISOString();

      store.records[i] = {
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
        amount: parsed.amount ?? expectedAmount,
        network: parsed.network,
      };
    }
    if (outcome.kind === 'amount_insufficient') sawAmountInsufficient = true;
    else if (outcome.kind === 'already_claimed') sawAlreadyClaimed = true;
    else if (outcome.kind === 'need_name') sawNeedName = true;
  }

  if (sawAmountInsufficient) {
    return { verified: false, reason: 'amount_insufficient' };
  }
  if (sawAlreadyClaimed) {
    return { verified: false, reason: 'already_claimed' };
  }
  if (sawNeedName) {
    return { verified: false, reason: 'need_name' };
  }
  return { verified: false, reason: 'no_match' };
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
  return (await readStoreAsync()).records;
}

export async function ingestTillSmsAsync(params) {
  const store = await readStoreAsync();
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
  const store = await readStoreAsync();
  const result = matchFromStore(store, params);
  if (result.verified) {
    await writeStoreAsync(store);
  }
  return result;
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
