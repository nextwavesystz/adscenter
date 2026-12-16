import crypto from 'crypto';
import net from 'net';
import { kvGetJson, kvSetJson } from './_kv.js';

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

  const rawAmt = Number(statusJson.data?.[0]?.amount);
  const amount = Number.isFinite(rawAmt) && rawAmt > 0 ? Math.round(rawAmt) : null;

  return {
    ok: statusRes.ok && statusJson.result !== 'FAIL',
    paymentStatus: statusJson.data?.[0]?.payment_status || null,
    amount,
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
