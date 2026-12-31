import fs from 'fs';
import path from 'path';
import {
  executeSelcomCheckoutPush,
  fetchSelcomOrderStatus,
  getSelcomCredentials,
  getSelcomUrlIssue,
  isSelcomRelayEnabled,
  normalizeTzMsisdn,
  PACKAGE_PRICES,
  readJsonBody,
  resolvePublicHttpsOrigin,
  updateSelcomOrderStatusAsync,
} from './_selcom.js';
import { autoActivateSelcomOrderInNeonAsync } from './_neonApi.js';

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

    const uid = typeof body?.uid === 'string' ? body.uid.trim().slice(0, 128) : null;
    const username =
      typeof body?.username === 'string' ? body.username.trim().toLowerCase().slice(0, 32) : null;

    const checkoutResult = await executeSelcomCheckoutPush({
      creds,
      fullName,
      msisdn,
      amount,
      publicOrigin: resolvePublicHttpsOrigin(req),
      orderPrefix: 'AC',
      uid,
      username,
      packageId,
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

    res.status(200).json({
      configured: true,
      orderId: checkoutResult.orderId,
      status: checkoutResult.status,
      paymentGatewayUrl: checkoutResult.paymentGatewayUrl,
      message: checkoutResult.message,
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

    let serverActivation = null;
    const statusUpper = String(statusCheck.paymentStatus || '').trim().toUpperCase();
    if (orderId.startsWith('AC') && (statusCheck.paymentStatus || statusCheck.reference || statusCheck.transId)) {
      await updateSelcomOrderStatusAsync({
        orderId,
        paymentStatus: statusCheck.paymentStatus,
        reference: statusCheck.reference,
        transId: statusCheck.transId,
        channel: statusCheck.channel,
        amount: statusCheck.amount,
      });
      if (['COMPLETED', 'PAID', 'SUCCESS'].includes(statusUpper)) {
        serverActivation = await autoActivateSelcomOrderInNeonAsync({
          orderId,
          paidAmount: statusCheck.amount ?? null,
          reference: statusCheck.reference,
          transId: statusCheck.transId,
          channel: statusCheck.channel,
        });
      }
    }

    res.status(200).json({
      orderId,
      status: statusCheck.paymentStatus || 'PENDING',
      amount: statusCheck.amount ?? null,
      activated: Boolean(serverActivation?.activated),
      alreadyActivated: Boolean(serverActivation?.alreadyActivated),
    });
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
    const rawOrderId =
      body?.order_id ??
      body?.orderId ??
      body?.data?.[0]?.order_id ??
      req.query?.order_id ??
      '';
    const orderId = typeof rawOrderId === 'string' ? rawOrderId.trim() : '';
    const creds = getSelcomCredentials();
    if (orderId && /^[A-Za-z0-9_-]{6,64}$/.test(orderId) && creds) {
      const checked = await fetchSelcomOrderStatus(creds, orderId);
      if (checked?.ok && orderId.startsWith('AC')) {
        await updateSelcomOrderStatusAsync({
          orderId,
          paymentStatus: checked.paymentStatus,
          reference: checked.reference,
          transId: checked.transId,
          channel: checked.channel,
          amount: checked.amount,
        });
        const checkedUpper = String(checked.paymentStatus || '').trim().toUpperCase();
        if (['COMPLETED', 'PAID', 'SUCCESS'].includes(checkedUpper)) {
          await autoActivateSelcomOrderInNeonAsync({
            orderId,
            paidAmount: checked.amount ?? null,
            reference: checked.reference,
            transId: checked.transId,
            channel: checked.channel,
          });
        }
      }
    }
  } catch {
    // Acknowledge receipt safely
  }

  res.status(200).json({ received: true });
}
