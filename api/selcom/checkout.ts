import crypto from 'crypto';
import {
  buildSelcomEndpoint,
  buildSelcomHeaders,
  extractGatewayErrorText,
  getSelcomCredentials,
  normalizeTzMsisdn,
  PACKAGE_PRICES,
  readJsonBody,
  type VercelRequest,
  type VercelResponse,
} from '../_selcom';

export default async function handler(req: VercelRequest, res: VercelResponse) {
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
          'Mfumo wa malipo bado haujawashwa. Weka SELCOM_VENDOR, SELCOM_API_KEY, na SELCOM_API_SECRET kwenye mipangilio ya seva.',
      });
      return;
    }

    const body = await readJsonBody<{
      fullName?: unknown;
      phone?: unknown;
      packageId?: unknown;
    }>(req);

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

    const orderId = `AC-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const transId = `TX-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const buyerEmail = `user.${msisdn}@adscentertz.site`;

    const createOrderPayload: Record<string, string | number> = {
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

    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && /^https:\/\//i.test(appUrl)) {
      createOrderPayload.webhook = Buffer.from(
        `${appUrl.replace(/\/$/, '')}/api/selcom/webhook`,
      ).toString('base64');
    }

    const createOrderRes = await fetch(buildSelcomEndpoint('/checkout/create-order-minimal'), {
      method: 'POST',
      headers: buildSelcomHeaders(creds, createOrderPayload),
      body: JSON.stringify(createOrderPayload),
    });
    const createOrderJson = (await createOrderRes.json().catch(() => ({}))) as {
      result?: string;
      resultcode?: string;
      message?: string;
      error?: unknown;
      detail?: string;
      data?: Array<{ payment_gateway_url?: string }>;
    };

    if (!createOrderRes.ok || createOrderJson.result === 'FAIL') {
      const rawMsg = extractGatewayErrorText(createOrderJson) || '';
      const isIpBlocked =
        String(createOrderJson.resultcode) === '4032' || /not whitelisted/i.test(rawMsg);
      res.status(502).json({
        configured: true,
        code: isIpBlocked ? 'IP_NOT_WHITELISTED' : undefined,
        error: isIpBlocked
          ? 'IP ya seva hii bado haijaruhusiwa (4032) upande wa malipo. Tumia seva iliyosajiliwa au sajili IP ya seva hii.'
          : rawMsg || 'Imeshindwa kuanzisha oda ya malipo. Jaribu tena.',
      });
      return;
    }

    const walletPushPayload: Record<string, string | number> = {
      transid: transId,
      order_id: orderId,
      msisdn,
    };

    const walletPushRes = await fetch(buildSelcomEndpoint('/checkout/wallet-payment'), {
      method: 'POST',
      headers: buildSelcomHeaders(creds, walletPushPayload),
      body: JSON.stringify(walletPushPayload),
    });
    const walletPushJson = (await walletPushRes.json().catch(() => ({}))) as {
      result?: string;
      message?: string;
      error?: unknown;
      detail?: string;
    };

    const gatewayUrl = createOrderJson.data?.[0]?.payment_gateway_url
      ? Buffer.from(createOrderJson.data[0].payment_gateway_url, 'base64').toString('utf8')
      : undefined;

    if (!walletPushRes.ok || walletPushJson.result === 'FAIL') {
      const pushMsg = extractGatewayErrorText(walletPushJson) || '';
      res.status(502).json({
        configured: true,
        orderId,
        status: 'PENDING',
        paymentGatewayUrl: gatewayUrl,
        error:
          pushMsg ||
          'Imeshindwa kutuma ombi la PIN kwenye simu yako. Hakikisha namba iko hewani.',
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
  } catch {
    res.status(500).json({ error: 'Hitilafu ya seva wakati wa kuanzisha malipo.' });
  }
}
