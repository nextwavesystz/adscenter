import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import net from 'net';

export const DEFAULT_SELCOM_BASE_URL = 'https://apigw.selcommobile.com/v1';

export const PACKAGE_PRICES: Record<string, number> = {
  starter: 20000,
  pro: 30000,
  vip: 50000,
};

export type VercelRequest = IncomingMessage & {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
};

export type VercelResponse = ServerResponse & {
  status: (code: number) => VercelResponse;
  json: (payload: unknown) => void;
  send: (body: Buffer | string) => void;
};

function isBlockedPrivateHost(hostname: string): boolean {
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

export function isSelcomRelayEnabled(): boolean {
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

export function getSelcomBaseUrl(): string {
  if (!isSelcomRelayEnabled()) return DEFAULT_SELCOM_BASE_URL;
  const custom = process.env.SELCOM_GATEWAY_URL!.trim();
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

export function buildSelcomEndpoint(endpointPath: string, query?: string): string {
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

export function getSelcomCredentials() {
  const vendor = process.env.SELCOM_VENDOR?.trim();
  const apiKey = process.env.SELCOM_API_KEY?.trim();
  const apiSecret = process.env.SELCOM_API_SECRET?.trim();
  if (!vendor || !apiKey || !apiSecret) return null;
  return { vendor, apiKey, apiSecret };
}

export function normalizeTzMsisdn(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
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

export function formatSelcomTimestamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

export function buildSelcomHeaders(
  creds: { apiKey: string; apiSecret: string },
  payload: Record<string, string | number>,
) {
  const timestamp = formatSelcomTimestamp();
  const signedFields = Object.keys(payload);
  const signingData = [
    `timestamp=${timestamp}`,
    ...signedFields.map((field) => `${field}=${payload[field]}`),
  ].join('&');
  const digest = crypto.createHmac('sha256', creds.apiSecret).update(signingData).digest('base64');
  const authToken = Buffer.from(creds.apiKey).toString('base64');

  const headers: Record<string, string> = {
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

export function getSelcomUrlIssue(): string | null {
  if (!isSelcomRelayEnabled()) return null;
  const custom = process.env.SELCOM_GATEWAY_URL!.trim();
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

export function extractGatewayErrorText(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const obj = payload as Record<string, unknown>;
  if (typeof obj.message === 'string' && obj.message.trim()) {
    return obj.message.trim();
  }
  if (typeof obj.error === 'string' && obj.error.trim()) {
    return typeof obj.detail === 'string' && obj.detail.trim()
      ? `${obj.error.trim()}: ${obj.detail.trim()}`
      : obj.error.trim();
  }
  if (obj.error && typeof obj.error === 'object') {
    const nested = obj.error as Record<string, unknown>;
    const code = typeof nested.code === 'string' || typeof nested.code === 'number' ? String(nested.code) : '';
    const msg = typeof nested.message === 'string' ? nested.message : '';
    if (code || msg) {
      return [code ? `HTTP ${code}` : '', msg].filter(Boolean).join(': ');
    }
  }
  return undefined;
}

export async function fetchSelcomOrderStatus(
  creds: { vendor: string; apiKey: string; apiSecret: string },
  orderId: string,
): Promise<{
  ok: boolean;
  paymentStatus: string | null;
  message?: string;
  resultcode?: string;
  httpStatus?: number;
  hasSelcomPayload?: boolean;
}> {
  const queryPayload = { order_id: orderId };
  const statusRes = await fetch(
    buildSelcomEndpoint('/checkout/order-status', `order_id=${encodeURIComponent(orderId)}`),
    {
      method: 'GET',
      headers: buildSelcomHeaders(creds, queryPayload),
    },
  );
  const rawText = await statusRes.text().catch(() => '');
  let statusJson: {
    result?: string;
    resultcode?: string;
    message?: string;
    error?: unknown;
    detail?: string;
    data?: Array<{ payment_status?: string }>;
  } = {};
  try {
    statusJson = rawText ? (JSON.parse(rawText) as typeof statusJson) : {};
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

  return {
    ok: statusRes.ok && statusJson.result !== 'FAIL',
    paymentStatus: statusJson.data?.[0]?.payment_status || null,
    message: extractedMsg,
    resultcode: statusJson.resultcode,
    httpStatus: statusRes.status,
    hasSelcomPayload,
  };
}

export async function parseSelcomResponse<T extends Record<string, unknown>>(res: Response): Promise<{
  rawText: string;
  json: T;
  errorText?: string;
}> {
  const rawText = await res.text().catch(() => '');
  let json = {} as T;
  try {
    json = rawText ? (JSON.parse(rawText) as T) : ({} as T);
  } catch {
    json = {} as T;
  }
  const textSnippet = rawText
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  const errorText =
    extractGatewayErrorText(json) ||
    (!res.ok ? `HTTP ${res.status}${textSnippet ? ` — ${textSnippet}` : ''}` : undefined);
  return { rawText, json, errorText };
}

export async function readJsonBody<T = Record<string, unknown>>(req: VercelRequest): Promise<T> {
  if (typeof req.body === 'string') {
    const trimmed = req.body.trim();
    return trimmed ? (JSON.parse(trimmed) as T) : ({} as T);
  }
  if (req.body && typeof req.body === 'object') {
    return req.body as T;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? (JSON.parse(raw) as T) : ({} as T);
}
