import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  buildSelcomEndpoint,
  buildSelcomHeaders,
  fetchSelcomOrderStatus,
  getSelcomCredentials,
  getSelcomUrlIssue,
  isSelcomRelayEnabled,
  normalizeTzMsisdn,
  PACKAGE_PRICES,
  parseSelcomResponse,
  readJsonBody,
} from './_selcom.js';

export async function handleSelcomStatus(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const creds = getSelcomCredentials();
  res.status(200).json({
    configured: Boolean(creds),
    relayConfigured: isSelcomRelayEnabled(),
  });
}

export async function handleSelcomRelayDownload(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const relayPath = path.resolve(process.cwd(), 'relay', 'selcom-relay.php');
  if (!fs.existsSync(relayPath)) {
    res.status(404).send('Relay file not found.');
    return;
  }

  const content = fs.readFileSync(relayPath);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="selcom-relay.php"');
  res.status(200).send(content);
}

function resolvePublicHttpsOrigin(req) {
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
        return `${parsed.origin}`;
      }
    } catch {
      // Try next origin candidate
    }
  }
  return '';
}

export async function handleSelcomCheckout(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const creds = getSelcomCredentials();
    if (!creds) {
      res.status(503).json({
        configured: false,
        error:
          'Mfumo wa malipo bado haujawashwa. Weka SELCOM_VENDOR, SELCOM_API_KEY, na SELCOM_API_SECRET kwenye Vercel Environment Variables kisha Redeploy.',
      });
      return;
    }

    const body = await readJsonBody(req);
    const fullName = typeof body?.fullName === 'string' ? body.fullName.trim() : '';
    const rawPhone = typeof body?.phone === 'string' ? body.phone.trim() : '';
    const packageId = typeof body?.packageId === 'string' ? body.packageId.trim() : '';

    const msisdn = normalizeTzMsisdn(rawPhone);
    const amount = PACKAGE_PRICES[packageId];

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

    const orderId = `AC-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const transId = `TX-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const buyerEmail = `user.${msisdn}@adscentertz.site`;

    const createOrderPayload = {
      vendor: creds.vendor,
      order_id: orderId,
      buyer_email: buyerEmail,
      buyer_name: fullName,
      buyer_phone: msisdn,
      amount,
      currency: 'TZS',
      buyer_remarks: 'AdsCenter',
      merchant_remarks: 'AdsCenter',
      no_of_items: 1,
    };

    const publicOrigin = resolvePublicHttpsOrigin(req);
    if (publicOrigin) {
      createOrderPayload.webhook = Buffer.from(
        `${publicOrigin}/api/selcom/webhook`,
      ).toString('base64');
    }

    const createOrderRes = await fetch(buildSelcomEndpoint('/checkout/create-order-minimal'), {
      method: 'POST',
      headers: buildSelcomHeaders(creds, createOrderPayload),
      body: JSON.stringify(createOrderPayload),
      signal: AbortSignal.timeout(15000),
    });
    const parsedOrder = await parseSelcomResponse(createOrderRes);
    const createOrderJson = parsedOrder.json;

    if (!createOrderRes.ok || createOrderJson.result === 'FAIL') {
      const rawMsg = parsedOrder.errorText || '';
      const isIpBlocked =
        String(createOrderJson.resultcode) === '4032' || /not whitelisted|4032/i.test(rawMsg);
      res.status(502).json({
        configured: true,
        code: isIpBlocked ? 'IP_NOT_WHITELISTED' : createOrderJson.resultcode,
        error: isIpBlocked
          ? 'IP ya seva hii bado haijaruhusiwa (4032) upande wa Selcom. Tumia Lipa Namba 61251618 (USSD) pembeni au subiri Selcom waruhusu IP.'
          : rawMsg
            ? `Imeshindwa kuanzisha oda ya malipo (${rawMsg}). Jaribu USSD 61251618.`
            : 'Imeshindwa kuanzisha oda ya malipo. Jaribu tena au tumia Lipa Namba 61251618.',
      });
      return;
    }

    const walletPushPayload = {
      transid: transId,
      order_id: orderId,
      msisdn,
    };

    const walletPushRes = await fetch(buildSelcomEndpoint('/checkout/wallet-payment'), {
      method: 'POST',
      headers: buildSelcomHeaders(creds, walletPushPayload),
      body: JSON.stringify(walletPushPayload),
      signal: AbortSignal.timeout(15000),
    });
    const parsedPush = await parseSelcomResponse(walletPushRes);
    const walletPushJson = parsedPush.json;

    const gatewayUrl = createOrderJson.data?.[0]?.payment_gateway_url
      ? Buffer.from(createOrderJson.data[0].payment_gateway_url, 'base64').toString('utf8')
      : undefined;

    if (!walletPushRes.ok || walletPushJson.result === 'FAIL') {
      const pushMsg = parsedPush.errorText || '';
      const isIpBlocked =
        String(walletPushJson.resultcode) === '4032' || /not whitelisted|4032/i.test(pushMsg);
      res.status(502).json({
        configured: true,
        orderId,
        status: 'PENDING',
        paymentGatewayUrl: gatewayUrl,
        error: isIpBlocked
          ? 'IP ya seva hii bado haijaruhusiwa (4032) upande wa Selcom. Tumia Lipa Namba 61251618 (USSD).'
          : pushMsg
            ? `Imeshindwa kutuma ombi la PIN (${pushMsg}). Hakikisha namba iko hewani au tumia Lipa Namba 61251618.`
            : 'Imeshindwa kutuma ombi la PIN kwenye simu yako. Hakikisha namba iko hewani au tumia Lipa Namba 61251618.',
      });
      return;
    }

    res.status(200).json({
      configured: true,
      orderId,
      status: 'PENDING',
      paymentGatewayUrl: gatewayUrl,
      message: `Ombi la malipo (TSh ${amount.toLocaleString('en-US')}/=) limetumwa kwenye namba ${msisdn}. Angalia simu yako na uweke namba yako ya siri (PIN) kukamilisha malipo.`,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    res.status(500).json({
      error: detail
        ? `Hitilafu ya seva wakati wa kuanzisha malipo (${detail}). Tumia Lipa Namba 61251618.`
        : 'Hitilafu ya seva wakati wa kuanzisha malipo. Tumia Lipa Namba 61251618.',
    });
  }
}

export async function handleSelcomOrderStatus(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const rawOrderId = req.query?.orderId;
    const orderId =
      typeof rawOrderId === 'string'
        ? rawOrderId.trim()
        : Array.isArray(rawOrderId) && typeof rawOrderId[0] === 'string'
          ? rawOrderId[0].trim()
          : '';

    if (!orderId || !/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) {
      res.status(400).json({ error: 'Order ID si sahihi.' });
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
        status: 'PENDING',
        error: statusCheck.message || 'Imeshindwa kukagua hali ya malipo.',
      });
      return;
    }

    res.status(200).json({ orderId, status: statusCheck.paymentStatus || 'PENDING' });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kukagua hali ya malipo.' });
  }
}

export async function handleSelcomWebhook(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const orderId = typeof body?.order_id === 'string' ? body.order_id.trim() : '';
    const creds = getSelcomCredentials();
    if (orderId && /^[A-Za-z0-9_-]{6,64}$/.test(orderId) && creds) {
      await fetchSelcomOrderStatus(creds, orderId);
    }
  } catch {
    // Acknowledge receipt safely
  }

  res.status(200).json({ received: true });
}
