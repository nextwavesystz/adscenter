import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  getWritableDataDir,
  isSharedKvConfigured,
  kvGetJson,
  kvSetJson,
} from './_kv';
import { normalizeTzMsisdn, PACKAGE_PRICES } from './_selcom';

const STORE_DIR = getWritableDataDir();
const STORE_FILE = path.join(STORE_DIR, 'till-sms-store.json');
const TILL_KV_KEY = 'adscenter:till_sms_store_v1';
const MAX_RECORDS = 300;
const SELCOM_TILL_NUMBER = '61251618';

export type TillSmsNetwork = 'Vodacom' | 'Yas' | 'Airtel' | 'Halotel' | 'Selcom';
export type TillSmsStatus = 'unmatched' | 'claimed' | 'ignored';

export interface MaskedPhonePattern {
  prefixLocal: string;
  suffix: string;
  raw: string;
}

export interface ParsedTillSms {
  amount: number | null;
  receiptCode: string | null;
  transId: string | null;
  payerName: string | null;
  payerPhone: string | null;
  maskedPhone: MaskedPhonePattern | null;
  network: TillSmsNetwork;
  packageId: 'starter' | 'pro' | 'vip' | null;
  isIncomingPayment: boolean;
}

export interface TillSmsRecord {
  id: string;
  receivedAt: string;
  sender: string;
  rawMessage: string;
  isSimulation?: boolean;
  parsed: ParsedTillSms;
  status: TillSmsStatus;
  claimedByUsername?: string;
  claimedOrderId?: string;
  claimedAt?: string;
}

interface TillSmsStoreFile {
  webhookSecret: string;
  records: TillSmsRecord[];
}

function readStoreFile(): TillSmsStoreFile {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<TillSmsStoreFile>;
      const storedSecret =
        typeof parsed.webhookSecret === 'string' && parsed.webhookSecret.length >= 16
          ? parsed.webhookSecret
          : crypto.randomBytes(24).toString('hex');
      const records = Array.isArray(parsed.records) ? (parsed.records as TillSmsRecord[]) : [];
      return {
        webhookSecret: envSecret || storedSecret,
        records: records.slice(0, MAX_RECORDS),
      };
    }
  } catch {
    // Recreate clean store below
  }

  const initial: TillSmsStoreFile = {
    webhookSecret: envSecret || crypto.randomBytes(24).toString('hex'),
    records: [],
  };
  writeStoreFile(initial);
  return initial;
}

function writeStoreFile(data: TillSmsStoreFile): void {
  try {
    if (!fs.existsSync(STORE_DIR)) {
      fs.mkdirSync(STORE_DIR, { recursive: true });
    }
    const trimmed: TillSmsStoreFile = {
      webhookSecret: data.webhookSecret,
      records: data.records.slice(0, MAX_RECORDS),
    };
    fs.writeFileSync(STORE_FILE, JSON.stringify(trimmed, null, 2), { mode: 0o600 });
  } catch {
    // Ignore read-only disk failure in constrained serverless sandboxes
  }
}

async function readStoreAsync(): Promise<TillSmsStoreFile> {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (isSharedKvConfigured()) {
    const kv = await kvGetJson<Partial<TillSmsStoreFile>>(TILL_KV_KEY);
    if (kv) {
      const storedSecret =
        typeof kv.webhookSecret === 'string' && kv.webhookSecret.length >= 16
          ? kv.webhookSecret
          : crypto.randomBytes(24).toString('hex');
      const records = Array.isArray(kv.records) ? (kv.records as TillSmsRecord[]) : [];
      return {
        webhookSecret: envSecret || storedSecret,
        records: records.slice(0, MAX_RECORDS),
      };
    }
  }
  return readStoreFile();
}

async function writeStoreAsync(data: TillSmsStoreFile): Promise<void> {
  const trimmed: TillSmsStoreFile = {
    webhookSecret: data.webhookSecret,
    records: data.records.slice(0, MAX_RECORDS),
  };
  writeStoreFile(trimmed);
  if (isSharedKvConfigured()) {
    await kvSetJson(TILL_KV_KEY, trimmed);
  }
}

export function getTillWebhookSecret(): { secret: string; envLocked: boolean } {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (envSecret) {
    return { secret: envSecret, envLocked: true };
  }
  const store = readStoreFile();
  return { secret: store.webhookSecret, envLocked: false };
}

export function rotateTillWebhookSecret(): { secret: string; envLocked: boolean } {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (envSecret) {
    return { secret: envSecret, envLocked: true };
  }
  const store = readStoreFile();
  const nextSecret = crypto.randomBytes(24).toString('hex');
  writeStoreFile({ ...store, webhookSecret: nextSecret });
  return { secret: nextSecret, envLocked: false };
}

export function listTillSmsRecords(): TillSmsRecord[] {
  return readStoreFile().records;
}

function normalizeRefToken(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeNameWords(value: string): string[] {
  return value
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);
}

function toLocalTzPhoneDigits(rawPhone: string): string | null {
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

export function parseTillPaymentSms(rawMessage: string, sender = ''): ParsedTillSms {
  const normalizedMsg = rawMessage.replace(/\s+/g, ' ').trim();
  const combinedSource = `${sender} ${normalizedMsg}`;

  // Split before balance phrase so "Salio jipya ni TSh..." never overrides paid amount
  const headPart =
    normalizedMsg.split(/\b(?:salio(?:\s+jipya)?|new\s+balance|current\s+balance)\b/i)[0] ||
    normalizedMsg;

  let amount: number | null = null;
  const amountPatterns = [
    /(?:tzs|tsh|shs?)\.?\s*([0-9][0-9,]{2,10})(?:\.\d{1,2})?/i,
    /([0-9][0-9,]{2,10})(?:\.\d{1,2})?\s*(?:\/=|tzs|tsh)\b/i,
    /(?:kiasi|amount)\s*[:=-]?\s*(?:tzs|tsh|shs?)?\.?\s*([0-9][0-9,]{2,10})/i,
  ];
  for (const segment of [headPart, normalizedMsg]) {
    for (const pattern of amountPatterns) {
      const m = segment.match(pattern);
      if (m?.[1]) {
        const parsedInt = Number(m[1].replace(/,/g, ''));
        if (Number.isFinite(parsedInt) && parsedInt >= 1000 && String(parsedInt) !== SELCOM_TILL_NUMBER) {
          amount = Math.round(parsedInt);
          break;
        }
      }
    }
    if (amount !== null) break;
  }

  let packageId: ParsedTillSms['packageId'] = null;
  if (amount !== null) {
    if (amount >= PACKAGE_PRICES.vip) packageId = 'vip';
    else if (amount >= PACKAGE_PRICES.pro) packageId = 'pro';
    else if (amount >= PACKAGE_PRICES.starter) packageId = 'starter';
  }

  // Extract masked Selcom phone e.g. (0698***9985) or 255754***321
  let maskedPhone: MaskedPhonePattern | null = null;
  const maskedMatch = normalizedMsg.match(/\b((?:0|255)[67]\d{2})\*{2,5}(\d{3,4})\b/);
  if (maskedMatch?.[1] && maskedMatch?.[2]) {
    const rawPrefix = maskedMatch[1];
    const prefixLocal = rawPrefix.startsWith('255') ? `0${rawPrefix.slice(3)}` : rawPrefix;
    maskedPhone = {
      prefixLocal,
      suffix: maskedMatch[2],
      raw: maskedMatch[0],
    };
  }

  // Extract full unmasked customer phone number (ignoring Till 61251618)
  let payerPhone: string | null = null;
  const phoneCandidates = normalizedMsg.match(/(?:\+?255|0)[67][\d\s-]{7,10}\d/g) || [];
  for (const cand of phoneCandidates) {
    const digitsOnly = cand.replace(/\D/g, '');
    if (digitsOnly === SELCOM_TILL_NUMBER) continue;
    const msisdn = normalizeTzMsisdn(digitsOnly);
    if (msisdn) {
      payerPhone = msisdn;
      break;
    }
  }

  // Extract Payer Name e.g. "Payer NOAH MBARUKU (0698***9985)" or "kutoka 0754123456 - AMINA JUMA"
  let payerName: string | null = null;
  const payerLineMatch = rawMessage.match(
    /\bPayer\s*[:#-]?\s*([A-Za-z][A-Za-z\s.'-]{2,60}?)(?:\s*\(|\r?\n|$)/i,
  );
  if (payerLineMatch?.[1]) {
    const cleaned = payerLineMatch[1].replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 3) {
      payerName = cleaned.toUpperCase();
    }
  } else {
    const mpesaNameMatch = normalizedMsg.match(
      /kutoka\s+(?:\+?255|0)[67]\d{8}\s*[-–]\s*([A-Za-z][A-Za-z\s.'-]{2,50}?)(?:\s+kwenda|\s+salio|\.)/i,
    );
    if (mpesaNameMatch?.[1]) {
      payerName = mpesaNameMatch[1].replace(/\s+/g, ' ').trim().toUpperCase();
    }
  }

  // Extract TransID e.g. "TransID 504-MP261202.1941.E47805"
  let transId: string | null = null;
  const transIdMatch = normalizedMsg.match(
    /\bTrans\s*ID\s*[:.#-]?\s*([A-Z0-9][A-Z0-9._-]{5,42})/i,
  );
  if (transIdMatch?.[1]) {
    transId = transIdMatch[1].toUpperCase();
  }

  // Extract Ref / Receipt code e.g. "Ref 2001384642" or "Kumbukumbu: YAS8849201"
  let receiptCode: string | null = null;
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
      if (payerPhone && (upper.includes(payerPhone) || upper === `0${payerPhone.slice(3)}`)) continue;
      if (/[A-Z]/.test(upper) && /\d/.test(upper)) {
        receiptCode = upper;
        break;
      }
    }
  }

  if (!receiptCode && transId) {
    receiptCode = normalizeRefToken(transId).slice(0, 28);
  }

  let network: TillSmsNetwork = 'Selcom';
  if (/m-?pesa|vodacom/i.test(combinedSource)) network = 'Vodacom';
  else if (/tigo|mixx|yas/i.test(combinedSource)) network = 'Yas';
  else if (/airtel/i.test(combinedSource)) network = 'Airtel';
  else if (/halopesa|halotel/i.test(combinedSource)) network = 'Halotel';

  const hasPositiveKeyword =
    /(?:umepokea|imepokelewa|received|malipo|lipa\s*namba|61251618|nextwave|selcom\s*pay|merchant#|payer|transid|tanqr|thibitish|confirmed)/i.test(
      normalizedMsg,
    );
  const hasFailureOrOutgoing =
    /(?:imeshindwa|failed|reversed|imerudishwa|cancelled|umemtumia|umetuma)/i.test(normalizedMsg) &&
    !/(?:umepokea|received|imepokelewa|61251618|nextwave)/i.test(normalizedMsg);

  const isIncomingPayment = Boolean(
    amount && amount >= PACKAGE_PRICES.starter && hasPositiveKeyword && !hasFailureOrOutgoing,
  );

  return {
    amount,
    receiptCode,
    transId,
    payerName,
    payerPhone,
    maskedPhone,
    network,
    packageId,
    isIncomingPayment,
  };
}

export function ingestTillSms(params: {
  rawMessage: string;
  sender?: string;
  isSimulation?: boolean;
}): { record: TillSmsRecord; duplicate: boolean } {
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

  const record: TillSmsRecord = {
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

export function splitBulkSmsMessages(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // Split when multiple "Selcom Pay" / "From :" receipts are pasted together
  const headerSplit = normalized
    .split(/(?=(?:^|\n)(?:From\s*:|Selcom\s+Pay\b))/i)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length >= 5);

  if (headerSplit.length > 1) {
    return headerSplit.slice(0, 40);
  }

  // Otherwise split on triple newlines or divider lines if multiple SMS blocks were pasted
  const blockSplit = normalized
    .split(/\n{3,}|^[-=]{3,}$/m)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length >= 5);

  return (blockSplit.length > 1 ? blockSplit : [normalized]).slice(0, 40);
}

export function ingestMultipleTillSms(params: {
  rawText: string;
  sender?: string;
  isSimulation?: boolean;
}): {
  ingested: TillSmsRecord[];
  duplicateCount: number;
  records: TillSmsRecord[];
} {
  const chunks = splitBulkSmsMessages(params.rawText);
  const ingested: TillSmsRecord[] = [];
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

function phoneMatchesMasked(localPhone: string | null, masked: MaskedPhonePattern | null): boolean {
  if (!localPhone || !masked) return false;
  return localPhone.startsWith(masked.prefixLocal) && localPhone.endsWith(masked.suffix);
}

function payerNameMatches(inputName: string | undefined, recordName: string | null): boolean {
  if (!inputName || !recordName) return false;
  const queryWords = normalizeNameWords(inputName);
  const recordWords = normalizeNameWords(recordName);
  if (queryWords.length < 2 || recordWords.length < 2) return false;

  // All typed words (at least 2 distinct words) must appear in the Selcom Payer name
  return queryWords.every((qw) =>
    recordWords.some((rw) => rw === qw || (qw.length >= 4 && rw.startsWith(qw))),
  );
}

export function matchAndClaimTillPayment(params: {
  reference: string;
  payerPhone?: string;
  fullName?: string;
  packageId: 'starter' | 'pro' | 'vip';
  username: string;
}):
  | {
      verified: true;
      orderId: string;
      receiptCode: string;
      amount: number;
      network: TillSmsNetwork;
    }
  | { verified: false } {
  const expectedAmount = PACKAGE_PRICES[params.packageId];
  if (!expectedAmount) return { verified: false };

  const store = readStoreFile();
  const rawInput = params.reference.trim();
  const cleanRef = normalizeRefToken(rawInput);

  // If user pasted an entire confirmation SMS, also parse out any embedded TransID / Ref / Phone
  const pastedParsed = rawInput.length > 25 ? parseTillPaymentSms(rawInput) : null;

  const refMsisdn = normalizeTzMsisdn(rawInput);
  const profileMsisdn = params.payerPhone ? normalizeTzMsisdn(params.payerPhone) : null;
  const refLocalPhone = toLocalTzPhoneDigits(rawInput);
  const profileLocalPhone = params.payerPhone ? toLocalTzPhoneDigits(params.payerPhone) : null;

  const matchIdx = store.records.findIndex((r) => {
    if (r.status !== 'unmatched' || !r.parsed.isIncomingPayment) return false;
    if ((r.parsed.amount ?? 0) < expectedAmount) return false;

    const recordReceipt = r.parsed.receiptCode ? normalizeRefToken(r.parsed.receiptCode) : '';
    const recordTransNorm = r.parsed.transId ? normalizeRefToken(r.parsed.transId) : '';
    const recordTransTail = r.parsed.transId
      ? normalizeRefToken(r.parsed.transId.split(/[.-]/).pop() || '')
      : '';

    const candidateTokens = [
      cleanRef,
      pastedParsed?.receiptCode ? normalizeRefToken(pastedParsed.receiptCode) : '',
      pastedParsed?.transId ? normalizeRefToken(pastedParsed.transId) : '',
    ].filter((t) => t.length >= 5);

    const tokenMatched = candidateTokens.some(
      (tok) =>
        (recordReceipt &&
          (recordReceipt === tok ||
            (tok.length >= 7 && recordReceipt.includes(tok)) ||
            (recordReceipt.length >= 7 && tok.includes(recordReceipt)))) ||
        (recordTransNorm &&
          (recordTransNorm === tok ||
            recordTransNorm.endsWith(tok) ||
            (tok.length >= 7 && recordTransNorm.includes(tok)))) ||
        (recordTransTail.length >= 5 && recordTransTail === tok),
    );

    const exactPhoneMatched =
      Boolean(r.parsed.payerPhone) &&
      ((Boolean(refMsisdn) && r.parsed.payerPhone === refMsisdn) ||
        (Boolean(profileMsisdn) && r.parsed.payerPhone === profileMsisdn));

    const maskedPhoneMatched =
      phoneMatchesMasked(refLocalPhone, r.parsed.maskedPhone) ||
      phoneMatchesMasked(profileLocalPhone, r.parsed.maskedPhone);

    const nameMatched =
      payerNameMatches(rawInput, r.parsed.payerName) ||
      (!rawInput && payerNameMatches(params.fullName, r.parsed.payerName));

    return tokenMatched || exactPhoneMatched || maskedPhoneMatched || nameMatched;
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

export function setTillSmsRecordStatus(id: string, status: TillSmsStatus): boolean {
  const store = readStoreFile();
  const idx = store.records.findIndex((r) => r.id === id);
  if (idx === -1) return false;
  store.records[idx] = {
    ...store.records[idx],
    status,
  };
  writeStoreFile(store);
  return true;
}

export function markTillSmsRecordClaimed(params: {
  id: string;
  username: string;
  orderId: string;
}): TillSmsRecord | null {
  const store = readStoreFile();
  const idx = store.records.findIndex((r) => r.id === params.id);
  if (idx === -1) return null;
  const updated: TillSmsRecord = {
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

export async function getTillWebhookSecretAsync(): Promise<{ secret: string; envLocked: boolean }> {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (envSecret) {
    return { secret: envSecret, envLocked: true };
  }
  const store = await readStoreAsync();
  if (isSharedKvConfigured()) {
    await writeStoreAsync(store);
  }
  return { secret: store.webhookSecret, envLocked: false };
}

export async function rotateTillWebhookSecretAsync(): Promise<{ secret: string; envLocked: boolean }> {
  const envSecret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (envSecret) {
    return { secret: envSecret, envLocked: true };
  }
  const store = await readStoreAsync();
  const nextSecret = crypto.randomBytes(24).toString('hex');
  await writeStoreAsync({ ...store, webhookSecret: nextSecret });
  return { secret: nextSecret, envLocked: false };
}

export async function listTillSmsRecordsAsync(): Promise<TillSmsRecord[]> {
  return (await readStoreAsync()).records;
}

export async function ingestTillSmsAsync(params: {
  rawMessage: string;
  sender?: string;
  isSimulation?: boolean;
}): Promise<{ record: TillSmsRecord; duplicate: boolean }> {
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

  const record: TillSmsRecord = {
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

export async function ingestMultipleTillSmsAsync(params: {
  rawText: string;
  sender?: string;
  isSimulation?: boolean;
}): Promise<{
  ingested: TillSmsRecord[];
  duplicateCount: number;
  records: TillSmsRecord[];
}> {
  const chunks = splitBulkSmsMessages(params.rawText);
  const ingested: TillSmsRecord[] = [];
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

export async function matchAndClaimTillPaymentAsync(params: {
  reference: string;
  payerPhone?: string;
  fullName?: string;
  packageId: 'starter' | 'pro' | 'vip';
  username: string;
}): Promise<
  | {
      verified: true;
      orderId: string;
      receiptCode: string;
      amount: number;
      network: TillSmsNetwork;
    }
  | { verified: false }
> {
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
    if (r.status !== 'unmatched' || !r.parsed.isIncomingPayment) return false;
    if ((r.parsed.amount ?? 0) < expectedAmount) return false;

    const recordReceipt = r.parsed.receiptCode ? normalizeRefToken(r.parsed.receiptCode) : '';
    const recordTransNorm = r.parsed.transId ? normalizeRefToken(r.parsed.transId) : '';
    const recordTransTail = r.parsed.transId
      ? normalizeRefToken(r.parsed.transId.split(/[.-]/).pop() || '')
      : '';

    const candidateTokens = [
      cleanRef,
      pastedParsed?.receiptCode ? normalizeRefToken(pastedParsed.receiptCode) : '',
      pastedParsed?.transId ? normalizeRefToken(pastedParsed.transId) : '',
    ].filter((t) => t.length >= 5);

    const tokenMatched = candidateTokens.some(
      (tok) =>
        (recordReceipt &&
          (recordReceipt === tok ||
            (tok.length >= 7 && recordReceipt.includes(tok)) ||
            (recordReceipt.length >= 7 && tok.includes(recordReceipt)))) ||
        (recordTransNorm &&
          (recordTransNorm === tok ||
            recordTransNorm.endsWith(tok) ||
            (tok.length >= 7 && recordTransNorm.includes(tok)))) ||
        (recordTransTail.length >= 5 && recordTransTail === tok),
    );

    const exactPhoneMatched =
      Boolean(r.parsed.payerPhone) &&
      ((Boolean(refMsisdn) && r.parsed.payerPhone === refMsisdn) ||
        (Boolean(profileMsisdn) && r.parsed.payerPhone === profileMsisdn));

    const maskedPhoneMatched =
      phoneMatchesMasked(refLocalPhone, r.parsed.maskedPhone) ||
      phoneMatchesMasked(profileLocalPhone, r.parsed.maskedPhone);

    const nameMatched =
      payerNameMatches(rawInput, r.parsed.payerName) ||
      (!rawInput && payerNameMatches(params.fullName, r.parsed.payerName));

    return tokenMatched || exactPhoneMatched || maskedPhoneMatched || nameMatched;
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

export async function setTillSmsRecordStatusAsync(id: string, status: TillSmsStatus): Promise<boolean> {
  const store = await readStoreAsync();
  const idx = store.records.findIndex((r) => r.id === id);
  if (idx === -1) return false;
  store.records[idx] = {
    ...store.records[idx],
    status,
  };
  await writeStoreAsync(store);
  return true;
}

export async function markTillSmsRecordClaimedAsync(params: {
  id: string;
  username: string;
  orderId: string;
}): Promise<TillSmsRecord | null> {
  const store = await readStoreAsync();
  const idx = store.records.findIndex((r) => r.id === params.id);
  if (idx === -1) return null;
  const updated: TillSmsRecord = {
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

