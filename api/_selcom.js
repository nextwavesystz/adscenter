import crypto from 'crypto';
import net from 'net';
import { kvGetJson, kvSetJson } from './_kv.js';
import { getSqlClient, isNeonConfigured } from './_neonDb.js';

export const DEFAULT_SELCOM_BASE_URL = 'https://apigw.selcommobile.com/v1';
const SELCOM_LAST_CHECKOUT_KV_KEY = 'adscenter:selcom_last_checkout';
let lastSelcomCheckoutMem = null;

export const PACKAGE_PRICES = {
  starter: 20000,
  pro: 30000,
  vip: 50000,
};

export function isBlockedPrivateHost(hostname) {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.local') || lower === '::1') {
    return true;
  }
  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  return false;
}

export function isSelcomRelayEnabled() {
  const custom = process.env.SELCOM_GATEWAY_URL?.trim();
  if (!custom) return false;
  const normalized = custom.replace(/\/+$/, '').toLowerCase();
  if (
    normalized === 'direct' ||
    normalized === 'none' ||
    normalized === 'off' ||
    normalized === 'false' ||
    normalized === DEFAULT_SELCOM_BASE_URL.toLowerCase()
  ) {
    return false;
  }
  return true;
}

export function getSelcomBaseUrl() {
  if (!isSelcomRelayEnabled()) return DEFAULT_SELCOM_BASE_URL;
  const custom = process.env.SELCOM_GATEWAY_URL.trim();
  try {
    const parsed = new URL(custom);
    if (parsed.protocol !== 'https:' || isBlockedPrivateHost(parsed.hostname)) {
      return DEFAULT_SELCOM_BASE_URL;
    }
    return custom.replace(/\/+$/, '');
  } catch {
    return DEFAULT_SELCOM_BASE_URL;
  }
}

export function buildSelcomEndpoint(endpointPath, query) {
  const baseUrl = getSelcomBaseUrl();
  if (/\.php$/i.test(baseUrl)) {
    const params = new URLSearchParams({ path: endpointPath });
    if (query) {
      for (const [k, v] of new URLSearchParams(query).entries()) {
        params.append(k, v);
      }
    }
    return `${baseUrl}?${params.toString()}`;
  }
  return `${baseUrl}${endpointPath}${query ? `?${query}` : ''}`;
}

export function cleanEnvCred(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/^["']+|["']+$/g, '').replace(/\s+/g, '').trim();
}

export function getSelcomCredentials() {
  let vendor = cleanEnvCred(process.env.SELCOM_VENDOR);
  const apiKey = cleanEnvCred(process.env.SELCOM_API_KEY);
  const apiSecret = cleanEnvCred(process.env.SELCOM_API_SECRET);
  if (!vendor || !apiKey || !apiSecret) return null;

  if (/^till\d{6,10}$/i.test(vendor)) {
    vendor = `TILL${vendor.slice(4)}`;
  } else if (/^\d{6,10}$/.test(vendor) && apiKey.toUpperCase().startsWith(`TILL${vendor}-`)) {
    vendor = `TILL${vendor}`;
  }

  return { vendor, apiKey, apiSecret };
}

export function normalizeTzMsisdn(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('00255')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('2550') && digits.length === 13) {
    digits = `255${digits.slice(4)}`;
  }
  if (digits.startsWith('255') && digits.length === 12 && (digits[3] === '6' || digits[3] === '7')) {
    return digits;
  }
  if (digits.startsWith('0') && digits.length === 10 && (digits[1] === '6' || digits[1] === '7')) {
    return `255${digits.slice(1)}`;
  }
  if ((digits.startsWith('6') || digits.startsWith('7')) && digits.length === 9) {
    return `255${digits}`;
  }
  return null;
}

export function formatSelcomTimestamp() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

export function buildSelcomHeaders(creds, payload) {
  const timestamp = formatSelcomTimestamp();
  const signedFields = Object.keys(payload);
  const signingData = [
    `timestamp=${timestamp}`,
    ...signedFields.map((field) => `${field}=${payload[field]}`),
  ].join('&');
  const digest = crypto.createHmac('sha256', creds.apiSecret).update(signingData).digest('base64');
  const authToken = Buffer.from(creds.apiKey).toString('base64');

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `SELCOM ${authToken}`,
    'Digest-Method': 'HS256',
    Digest: digest,
    Timestamp: timestamp,
    'Signed-Fields': signedFields.join(','),
  };

  if (isSelcomRelayEnabled() && getSelcomBaseUrl() !== DEFAULT_SELCOM_BASE_URL) {
    headers['X-Selcom-Authorization'] = `SELCOM ${authToken}`;
    headers['User-Agent'] = 'AdsCenter-Relay-Client/1.0';
  }

  return headers;
}

export function getSelcomUrlIssue() {
  if (!isSelcomRelayEnabled()) return null;
  const custom = process.env.SELCOM_GATEWAY_URL.trim();
  try {
    const parsed = new URL(custom);
    if (parsed.protocol !== 'https:') {
      return 'SELCOM_GATEWAY_URL lazima ianze na https://.';
    }
    if (isBlockedPrivateHost(parsed.hostname)) {
      return 'SELCOM_GATEWAY_URL haiwezi kutumia localhost au IP ya ndani.';
    }
    return null;
  } catch {
    return 'SELCOM_GATEWAY_URL si link sahihi (mfano sahihi: https://domainyako.com/selcom-relay.php).';
  }
}

export function resolvePublicHttpsOrigin(req) {
  const candidates = [
    process.env.APP_URL?.trim(),
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`
      : '',
    process.env.VERCEL_URL?.trim() ? `https://${process.env.VERCEL_URL.trim()}` : '',
  ];
  const fwdHost = req?.headers?.['x-forwarded-host'];
  const host =
    typeof fwdHost === 'string' && /^[a-z0-9.-]+(:\d+)?$/i.test(fwdHost.split(',')[0].trim())
      ? fwdHost.split(',')[0].trim()
      : '';
  if (host) {
    candidates.push(`https://${host}`);
  }
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Try next origin candidate
    }
  }
  return '';
}

export function extractGatewayErrorText(payload) {
  if (!payload || typeof payload !== 'object') return undefined;
  const obj = payload;
  if (typeof obj.message === 'string' && obj.message.trim()) {
    return obj.message.trim();
  }
  if (typeof obj.error === 'string' && obj.error.trim()) {
    return typeof obj.detail === 'string' && obj.detail.trim()
      ? `${obj.error.trim()}: ${obj.detail.trim()}`
      : obj.error.trim();
  }
  if (obj.error && typeof obj.error === 'object') {
    const nested = obj.error;
    const code = typeof nested.code === 'string' || typeof nested.code === 'number' ? String(nested.code) : '';
    const msg = typeof nested.message === 'string' ? nested.message : '';
    if (code || msg) {
      return [code ? `HTTP ${code}` : '', msg].filter(Boolean).join(': ');
    }
  }
  return undefined;
}

export function isSelcomApiSuccess(res, json) {
  if (!res?.ok || !json || typeof json !== 'object') return false;
  const resultUpper = typeof json.result === 'string' ? json.result.trim().toUpperCase() : '';
  const codeRaw =
    json.resultcode !== undefined && json.resultcode !== null
      ? String(json.resultcode).trim()
      : '';

  if (resultUpper === 'FAIL' || resultUpper === 'ERROR') {
    return false;
  }
  if (codeRaw && codeRaw !== '000' && codeRaw !== '0') {
    return false;
  }
  return resultUpper === 'SUCCESS' || codeRaw === '000' || codeRaw === '0';
}

function maskSelcomMsisdn(msisdn) {
  const s = String(msisdn || '');
  if (s.length < 7) return '***';
  return `${s.slice(0, 6)}***${s.slice(-3)}`;
}

function decodeSafeHttpsGatewayUrl(encoded) {
  if (typeof encoded !== 'string' || !encoded.trim()) return undefined;
  try {
    const decoded = Buffer.from(encoded.trim(), 'base64').toString('utf8').trim();
    const parsed = new URL(decoded);
    if (parsed.protocol === 'https:' && !isBlockedPrivateHost(parsed.hostname)) {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export async function recordLastSelcomCheckoutAsync(entry) {
  const safe = { ...entry, at: new Date().toISOString() };
  lastSelcomCheckoutMem = safe;
  await kvSetJson(SELCOM_LAST_CHECKOUT_KV_KEY, safe).catch(() => false);
}

export async function getLastSelcomCheckoutAsync() {
  const fromKv = await kvGetJson(SELCOM_LAST_CHECKOUT_KV_KEY);
  if (fromKv && typeof fromKv === 'object') return fromKv;
  return lastSelcomCheckoutMem;
}

let selcomOrdersTableReady = false;

async function ensureSelcomOrdersTable(sql) {
  if (selcomOrdersTableReady) return;
  await sql.query(
    `CREATE TABLE IF NOT EXISTS selcom_orders (
      order_id TEXT PRIMARY KEY,
      trans_id TEXT,
      selcom_reference TEXT,
      uid TEXT,
      username TEXT,
      full_name TEXT,
      msisdn TEXT,
      package_id TEXT,
      amount INT,
      channel TEXT,
      payment_status TEXT NOT NULL DEFAULT 'PENDING',
      activated_by_username TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  );
  await sql.query(
    `CREATE INDEX IF NOT EXISTS idx_selcom_orders_created ON selcom_orders (created_at DESC)`,
  );
  await sql.query(
    `CREATE INDEX IF NOT EXISTS idx_selcom_orders_ref ON selcom_orders (selcom_reference)`,
  );
  selcomOrdersTableReady = true;
}

export async function recordSelcomOrderAsync({
  orderId,
  transId = null,
  uid = null,
  username = null,
  fullName = null,
  msisdn = null,
  packageId = null,
  amount = null,
  paymentStatus = 'PENDING',
}) {
  if (!isNeonConfigured() || !orderId) return false;
  try {
    const sql = getSqlClient();
    await ensureSelcomOrdersTable(sql);
    await sql.query(
      `INSERT INTO selcom_orders (
         order_id, trans_id, uid, username, full_name, msisdn, package_id, amount, payment_status, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),NOW())
       ON CONFLICT (order_id) DO NOTHING`,
      [
        String(orderId).slice(0, 64),
        transId ? String(transId).slice(0, 64) : null,
        uid ? String(uid).slice(0, 128) : null,
        username ? String(username).trim().toLowerCase().slice(0, 32) : null,
        fullName ? String(fullName).trim().slice(0, 80) : null,
        msisdn ? String(msisdn).slice(0, 20) : null,
        packageId ? String(packageId).slice(0, 16) : null,
        Number.isFinite(Number(amount)) ? Math.round(Number(amount)) : null,
        String(paymentStatus || 'PENDING').toUpperCase().slice(0, 32),
      ],
    );
    return true;
  } catch {
    return false;
  }
}

export async function updateSelcomOrderStatusAsync({
  orderId,
  paymentStatus = null,
  reference = null,
  transId = null,
  channel = null,
  amount = null,
  activatedByUsername = null,
}) {
  if (!isNeonConfigured() || !orderId) return false;
  try {
    const sql = getSqlClient();
    await ensureSelcomOrdersTable(sql);
    await sql.query(
      `INSERT INTO selcom_orders (
         order_id, trans_id, selcom_reference, channel, amount, payment_status, activated_by_username, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,COALESCE($6, 'PENDING'),$7,NOW(),NOW())
       ON CONFLICT (order_id) DO UPDATE SET
         trans_id = COALESCE(EXCLUDED.trans_id, selcom_orders.trans_id),
         selcom_reference = COALESCE(EXCLUDED.selcom_reference, selcom_orders.selcom_reference),
         channel = COALESCE(EXCLUDED.channel, selcom_orders.channel),
         amount = COALESCE(EXCLUDED.amount, selcom_orders.amount),
         payment_status = COALESCE($6, selcom_orders.payment_status),
         activated_by_username = COALESCE(EXCLUDED.activated_by_username, selcom_orders.activated_by_username),
         updated_at = NOW()`,
      [
        String(orderId).slice(0, 64),
        transId ? String(transId).slice(0, 64) : null,
        reference ? String(reference).slice(0, 64) : null,
        channel ? String(channel).slice(0, 40) : null,
        Number.isFinite(Number(amount)) && Number(amount) > 0 ? Math.round(Number(amount)) : null,
        paymentStatus ? String(paymentStatus).toUpperCase().slice(0, 32) : null,
        activatedByUsername ? String(activatedByUsername).trim().toLowerCase().slice(0, 32) : null,
      ],
    );
    return true;
  } catch {
    return false;
  }
}

export async function listRecentSelcomOrdersAsync(limit = 40) {
  if (!isNeonConfigured()) return [];
  const safeLimit = Math.max(1, Math.min(100, Math.round(Number(limit) || 40)));
  try {
    const sql = getSqlClient();
    await ensureSelcomOrdersTable(sql);
    const rows = await sql.query(
      `SELECT order_id, trans_id, selcom_reference, uid, username, full_name, msisdn,
              package_id, amount, channel, payment_status, activated_by_username, created_at, updated_at
       FROM selcom_orders
       WHERE order_id LIKE 'AC%'
       ORDER BY
         CASE
           WHEN UPPER(payment_status) IN ('COMPLETED','PAID','SUCCESS') THEN 0
           WHEN UPPER(payment_status) = 'PENDING' THEN 1
           ELSE 2
         END,
         updated_at DESC
       LIMIT $1`,
      [safeLimit],
    );
    return rows.map((r) => ({
      orderId: String(r.order_id),
      transId: r.trans_id ? String(r.trans_id) : null,
      reference: r.selcom_reference ? String(r.selcom_reference) : null,
      uid: r.uid ? String(r.uid) : null,
      username: r.username ? String(r.username) : null,
      fullName: r.full_name ? String(r.full_name) : null,
      msisdn: r.msisdn ? String(r.msisdn) : null,
      phone: r.msisdn ? String(r.msisdn) : '',
      packageId: r.package_id ? String(r.package_id) : 'starter',
      amount: r.amount !== null && r.amount !== undefined ? Number(r.amount) : 0,
      channel: r.channel ? String(r.channel) : null,
      status: String(r.payment_status || 'PENDING'),
      paymentStatus: String(r.payment_status || 'PENDING'),
      activatedByUsername: r.activated_by_username ? String(r.activated_by_username) : null,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at || ''),
    }));
  } catch {
    return [];
  }
}

export async function searchSelcomOrdersAsync(rawQuery) {
  if (!isNeonConfigured()) return { orders: [], usedLocks: [], users: [], dbAvailable: false };
  const q = String(rawQuery || '').trim().slice(0, 80);
  if (q.length < 3) return { orders: [], usedLocks: [], users: [], dbAvailable: true };

  try {
    const sql = getSqlClient();
    await ensureSelcomOrdersTable(sql);
    const esc = q.replace(/[%_\\]/g, '\\$&');
    const pattern = `%${esc}%`;
    const cleanQ = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const cleanPattern = cleanQ.length >= 4 ? `%${cleanQ}%` : pattern;
    const isPhoneLike = /^[+\d\s()-]+$/.test(q.replace(/^@/, ''));
    const digits = isPhoneLike ? q.replace(/\D/g, '') : '';
    const phonePattern = digits.length >= 6 ? `%${digits.slice(-9)}%` : null;

    const orders = await sql.query(
      `SELECT order_id, trans_id, selcom_reference, uid, username, full_name, msisdn,
              package_id, amount, channel, payment_status, activated_by_username, created_at, updated_at
       FROM selcom_orders
       WHERE order_id NOT LIKE 'ADMINTST%'
         AND (
           order_id ILIKE $1 ESCAPE '\\'
           OR COALESCE(trans_id, '') ILIKE $1 ESCAPE '\\'
           OR COALESCE(selcom_reference, '') ILIKE $1 ESCAPE '\\'
           OR COALESCE(username, '') ILIKE $1 ESCAPE '\\'
           OR COALESCE(activated_by_username, '') ILIKE $1 ESCAPE '\\'
           OR COALESCE(full_name, '') ILIKE $1 ESCAPE '\\'
           OR ($2::text IS NOT NULL AND COALESCE(msisdn, '') LIKE $2)
           OR REPLACE(UPPER(COALESCE(trans_id, '')), '-', '') LIKE $3
         )
       ORDER BY
         CASE
           WHEN UPPER(payment_status) IN ('COMPLETED','PAID','SUCCESS') THEN 0
           WHEN UPPER(payment_status) = 'PENDING' THEN 1
           ELSE 2
         END,
         updated_at DESC
       LIMIT 20`,
      [pattern, phonePattern, cleanPattern],
    );

    const matchedOrderIds = Array.from(
      new Set(orders.map((r) => String(r.order_id || '').trim()).filter(Boolean)),
    );
    const matchedOrderUsernames = Array.from(
      new Set(
        orders
          .flatMap((r) => [r.username, r.activated_by_username])
          .map((v) => String(v || '').trim().toLowerCase())
          .filter(Boolean),
      ),
    );
    const matchedOrderUids = Array.from(
      new Set(orders.map((r) => String(r.uid || '').trim()).filter(Boolean)),
    );

    const [usedLocks, directUsers] = await Promise.all([
      sql.query(
        `SELECT o.id AS order_id, o.owner_uid, o.package_id, o.used_at,
                u.username, u.full_name, u.phone, u.activation_status
         FROM used_orders o
         LEFT JOIN users u ON u.uid = o.owner_uid
         WHERE o.id ILIKE $1 ESCAPE '\\'
            OR REPLACE(UPPER(o.id), '-', '') LIKE $2
            OR COALESCE(u.username, '') ILIKE $1 ESCAPE '\\'
            OR (cardinality($3::text[]) > 0 AND o.id = ANY($3::text[]))
         ORDER BY o.used_at DESC
         LIMIT 20`,
        [pattern, cleanPattern, matchedOrderIds],
      ),
      sql.query(
        `SELECT uid, username, full_name, phone, package_id, activation_status, last_order_id, activated_at, created_at
         FROM users
         WHERE COALESCE(last_order_id, '') ILIKE $1 ESCAPE '\\'
            OR REPLACE(UPPER(COALESCE(last_order_id, '')), '-', '') LIKE $2
            OR username ILIKE $1 ESCAPE '\\'
            OR full_name ILIKE $1 ESCAPE '\\'
            OR ($3::text IS NOT NULL AND phone LIKE $3)
            OR (cardinality($4::text[]) > 0 AND LOWER(username) = ANY($4::text[]))
            OR (cardinality($5::text[]) > 0 AND uid = ANY($5::text[]))
            OR (cardinality($6::text[]) > 0 AND COALESCE(last_order_id, '') = ANY($6::text[]))
         ORDER BY activated_at DESC NULLS LAST, created_at DESC
         LIMIT 25`,
        [
          pattern,
          cleanPattern,
          phonePattern,
          matchedOrderUsernames,
          matchedOrderUids,
          matchedOrderIds,
        ],
      ),
    ]);

    const orderOwnerSet = new Set(matchedOrderUsernames);
    const orderUidSet = new Set(matchedOrderUids);
    const orderIdSet = new Set(matchedOrderIds.map((id) => id.toUpperCase()));

    return {
      dbAvailable: true,
      orders: orders.map((r) => ({
        orderId: String(r.order_id),
        transId: r.trans_id ? String(r.trans_id) : null,
        reference: r.selcom_reference ? String(r.selcom_reference) : null,
        uid: r.uid ? String(r.uid) : null,
        username: r.username ? String(r.username) : null,
        fullName: r.full_name ? String(r.full_name) : null,
        msisdn: r.msisdn ? String(r.msisdn) : null,
        packageId: r.package_id ? String(r.package_id) : null,
        amount: r.amount !== null && r.amount !== undefined ? Number(r.amount) : null,
        channel: r.channel ? String(r.channel) : null,
        paymentStatus: String(r.payment_status || 'PENDING'),
        activatedByUsername: r.activated_by_username ? String(r.activated_by_username) : null,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
        updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at || ''),
      })),
      usedLocks: usedLocks.map((r) => ({
        orderId: String(r.order_id),
        ownerUid: String(r.owner_uid),
        packageId: String(r.package_id || ''),
        usedAt: r.used_at instanceof Date ? r.used_at.toISOString() : String(r.used_at || ''),
        username: r.username ? String(r.username) : null,
        fullName: r.full_name ? String(r.full_name) : null,
        phone: r.phone ? String(r.phone) : null,
        activationStatus: r.activation_status ? String(r.activation_status) : null,
      })),
      users: directUsers.map((r) => {
        const uname = String(r.username).toLowerCase();
        const uidStr = String(r.uid);
        const lastOrd = r.last_order_id ? String(r.last_order_id).toUpperCase() : '';
        const isOrderOwner =
          orderOwnerSet.has(uname) ||
          orderUidSet.has(uidStr) ||
          (lastOrd && orderIdSet.has(lastOrd));
        return {
          uid: uidStr,
          username: String(r.username),
          fullName: String(r.full_name),
          phone: String(r.phone),
          packageId: String(r.package_id),
          activationStatus: String(r.activation_status),
          lastOrderId: r.last_order_id ? String(r.last_order_id) : null,
          matchSource: isOrderOwner ? 'order_owner' : phonePattern ? 'phone' : 'search',
          activatedAt: r.activated_at
            ? r.activated_at instanceof Date
              ? r.activated_at.toISOString()
              : String(r.activated_at)
            : null,
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
        };
      }),
    };
  } catch {
    return { orders: [], usedLocks: [], users: [], dbAvailable: false };
  }
}

export async function parseSelcomResponse(res) {
  const rawText = await res.text().catch(() => '');
  let json = {};
  try {
    json = rawText ? JSON.parse(rawText) : {};
  } catch {
    json = {};
  }
  const textSnippet = rawText
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  const errorText =
    extractGatewayErrorText(json) ||
    (!res.ok ? `HTTP ${res.status}${textSnippet ? ` — ${textSnippet}` : ''}` : undefined);
  return { rawText, json, textSnippet, errorText };
}

export async function executeSelcomCheckoutPush({
  creds,
  fullName,
  msisdn,
  amount,
  publicOrigin,
  orderPrefix = 'AC',
  uid = null,
  username = null,
  packageId = null,
}) {
  const viaRelay = isSelcomRelayEnabled();
  const phoneMasked = maskSelcomMsisdn(msisdn);
  const cleanPrefix = String(orderPrefix || 'AC')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase() || 'AC';
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const ts = Date.now();
  const orderId = `${cleanPrefix}${ts}${suffix}`;
  const transId = `TX${ts}${suffix}`;
  const buyerEmail = `user.${msisdn}@adscentertz.site`;

  const safeBuyerName =
    String(fullName || '')
      .replace(/[&=\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'AdsCenter Member';

  const createOrderPayload = {
    vendor: creds.vendor,
    order_id: orderId,
    buyer_email: buyerEmail,
    buyer_name: safeBuyerName,
    buyer_phone: msisdn,
    amount,
    currency: 'TZS',
    buyer_remarks: 'AdsCenter',
    merchant_remarks: 'AdsCenter',
    no_of_items: 1,
  };

  if (publicOrigin) {
    createOrderPayload.webhook = Buffer.from(
      `${publicOrigin}/api/selcom/webhook`,
    ).toString('base64');
  }

  let createOrderRes;
  let parsedOrder;
  try {
    createOrderRes = await fetch(buildSelcomEndpoint('/checkout/create-order-minimal'), {
      method: 'POST',
      headers: buildSelcomHeaders(creds, createOrderPayload),
      body: JSON.stringify(createOrderPayload),
      signal: AbortSignal.timeout(5000),
    });
    parsedOrder = await parseSelcomResponse(createOrderRes);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Timeout/Hitilafu ya mtandao';
    await recordLastSelcomCheckoutAsync({
      ok: false,
      step: 'create_order',
      orderId,
      phoneMasked,
      viaRelay,
      error: errMsg,
    });
    return {
      ok: false,
      httpStatus: 502,
      configured: true,
      orderId,
      step: 'create_order',
      viaRelay,
      error: `Imeshindwa kuwasiliana na Selcom kuanzisha oda (${errMsg}). Tumia Lipa Namba 61251618.`,
    };
  }

  const createOrderJson = parsedOrder.json;
  const gatewayUrl = decodeSafeHttpsGatewayUrl(createOrderJson?.data?.[0]?.payment_gateway_url);

  if (!isSelcomApiSuccess(createOrderRes, createOrderJson)) {
    const rawMsg =
      parsedOrder.errorText ||
      (createOrderJson?.result ? `result=${createOrderJson.result}` : '') ||
      parsedOrder.textSnippet ||
      `HTTP ${createOrderRes.status}`;
    const resultcode =
      createOrderJson?.resultcode !== undefined && createOrderJson?.resultcode !== null
        ? String(createOrderJson.resultcode)
        : undefined;
    const isIpBlocked =
      resultcode === '4032' || /not whitelisted|4032/i.test(rawMsg);

    await recordLastSelcomCheckoutAsync({
      ok: false,
      step: 'create_order',
      orderId,
      phoneMasked,
      viaRelay,
      httpStatus: createOrderRes.status,
      result: createOrderJson?.result || null,
      resultcode: resultcode || null,
      error: rawMsg,
    });

    return {
      ok: false,
      httpStatus: 502,
      configured: true,
      orderId,
      step: 'create_order',
      viaRelay,
      result: createOrderJson?.result,
      resultcode,
      code: isIpBlocked ? 'IP_NOT_WHITELISTED' : resultcode,
      error: isIpBlocked
        ? 'IP ya seva hii bado haijaruhusiwa (4032) upande wa Selcom. Tumia Lipa Namba 61251618 (USSD) pembeni au subiri Selcom waruhusu IP.'
        : `Imeshindwa kuanzisha oda ya malipo (${rawMsg}${resultcode ? ` · code ${resultcode}` : ''}). Jaribu USSD 61251618.`,
    };
  }

  const walletPushPayload = {
    transid: transId,
    order_id: orderId,
    msisdn,
  };

  let walletPushRes;
  let parsedPush;
  try {
    walletPushRes = await fetch(buildSelcomEndpoint('/checkout/wallet-payment'), {
      method: 'POST',
      headers: buildSelcomHeaders(creds, walletPushPayload),
      body: JSON.stringify(walletPushPayload),
      signal: AbortSignal.timeout(6500),
    });
    parsedPush = await parseSelcomResponse(walletPushRes);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Timeout/Hitilafu ya mtandao';
    await recordLastSelcomCheckoutAsync({
      ok: false,
      step: 'wallet_push',
      orderId,
      phoneMasked,
      viaRelay,
      paymentGatewayUrl: gatewayUrl || null,
      error: errMsg,
    });
    return {
      ok: false,
      httpStatus: 502,
      configured: true,
      orderId,
      status: 'PENDING',
      step: 'wallet_push',
      viaRelay,
      paymentGatewayUrl: gatewayUrl,
      error: `Oda imeundwa lakini ombi la PIN limechelewa kujibu (${errMsg}). Jaribu tena au tumia Lipa Namba 61251618.`,
    };
  }

  const walletPushJson = parsedPush.json;
  const pushResultCode =
    walletPushJson?.resultcode !== undefined && walletPushJson?.resultcode !== null
      ? String(walletPushJson.resultcode)
      : undefined;

  if (!isSelcomApiSuccess(walletPushRes, walletPushJson)) {
    const pushMsg =
      parsedPush.errorText ||
      (walletPushJson?.result ? `result=${walletPushJson.result}` : '') ||
      parsedPush.textSnippet ||
      `HTTP ${walletPushRes.status}`;
    const isIpBlocked =
      pushResultCode === '4032' || /not whitelisted|4032/i.test(pushMsg);

    await recordLastSelcomCheckoutAsync({
      ok: false,
      step: 'wallet_push',
      orderId,
      phoneMasked,
      viaRelay,
      httpStatus: walletPushRes.status,
      result: walletPushJson?.result || null,
      resultcode: pushResultCode || null,
      paymentGatewayUrl: gatewayUrl || null,
      error: pushMsg,
    });

    return {
      ok: false,
      httpStatus: 502,
      configured: true,
      orderId,
      status: 'PENDING',
      step: 'wallet_push',
      viaRelay,
      result: walletPushJson?.result,
      resultcode: pushResultCode,
      code: isIpBlocked ? 'IP_NOT_WHITELISTED' : pushResultCode,
      paymentGatewayUrl: gatewayUrl,
      error: isIpBlocked
        ? 'IP ya seva hii bado haijaruhusiwa (4032) upande wa Selcom. Tumia Lipa Namba 61251618 (USSD).'
        : `Imeshindwa kutuma ombi la PIN (${pushMsg}${pushResultCode ? ` · code ${pushResultCode}` : ''}). Hakikisha namba iko hewani au tumia Lipa Namba 61251618.`,
    };
  }

  const successMsg = `Ombi la malipo (TSh ${amount.toLocaleString('en-US')}/=) limetumwa kwenye namba ${msisdn}. Angalia simu yako na uweke namba yako ya siri (PIN) kukamilisha malipo.`;
  await recordLastSelcomCheckoutAsync({
    ok: true,
    step: 'ok',
    orderId,
    phoneMasked,
    viaRelay,
    httpStatus: walletPushRes.status,
    result: walletPushJson?.result || 'SUCCESS',
    resultcode: pushResultCode || '000',
    message: typeof walletPushJson?.message === 'string' ? walletPushJson.message : 'Wallet push accepted',
    paymentGatewayUrl: gatewayUrl || null,
  });
  await recordSelcomOrderAsync({
    orderId,
    transId,
    uid,
    username,
    fullName: safeBuyerName,
    msisdn,
    packageId,
    amount,
    paymentStatus: 'PENDING',
  });

  return {
    ok: true,
    httpStatus: 200,
    configured: true,
    orderId,
    status: 'PENDING',
    step: 'ok',
    viaRelay,
    result: walletPushJson?.result || 'SUCCESS',
    resultcode: pushResultCode || '000',
    gatewayMessage: typeof walletPushJson?.message === 'string' ? walletPushJson.message : undefined,
    paymentGatewayUrl: gatewayUrl,
    message: successMsg,
  };
}

export async function fetchSelcomOrderStatus(creds, orderId) {
  const queryPayload = { order_id: orderId };
  const statusRes = await fetch(
    buildSelcomEndpoint('/checkout/order-status', `order_id=${encodeURIComponent(orderId)}`),
    {
      method: 'GET',
      headers: buildSelcomHeaders(creds, queryPayload),
      signal: AbortSignal.timeout(12000),
    },
  );
  const rawText = await statusRes.text().catch(() => '');
  let statusJson = {};
  try {
    statusJson = rawText ? JSON.parse(rawText) : {};
  } catch {
    statusJson = {};
  }

  const hasSelcomPayload =
    typeof statusJson.result === 'string' || typeof statusJson.resultcode === 'string';
  const textSnippet = rawText
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  const extractedMsg =
    extractGatewayErrorText(statusJson) ||
    (!statusRes.ok ? `HTTP ${statusRes.status}${textSnippet ? ` — ${textSnippet}` : ''}` : undefined);

  const firstRow = statusJson.data?.[0] || {};
  const rawAmt = Number(firstRow.amount);
  const amount = Number.isFinite(rawAmt) && rawAmt > 0 ? Math.round(rawAmt) : null;

  return {
    ok: statusRes.ok && statusJson.result !== 'FAIL',
    paymentStatus: firstRow.payment_status || null,
    amount,
    reference: firstRow.reference ? String(firstRow.reference).trim() : null,
    transId: firstRow.transid ? String(firstRow.transid).trim() : null,
    channel: firstRow.channel ? String(firstRow.channel).trim() : null,
    msisdn: firstRow.msisdn ? String(firstRow.msisdn).trim() : null,
    creationDate: firstRow.creation_date ? String(firstRow.creation_date).trim() : null,
    message: extractedMsg,
    resultcode: statusJson.resultcode,
    httpStatus: statusRes.status,
    hasSelcomPayload,
  };
}

export async function readJsonBody(req) {
  if (typeof req.body === 'string') {
    const trimmed = req.body.trim();
    return trimmed ? JSON.parse(trimmed) : {};
  }
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}
