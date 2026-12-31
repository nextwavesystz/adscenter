import {
  checkAdminRateLimit,
  clearAdminRateLimit,
  getEnvAdminConfig,
  isAdminConfiguredAsync,
  requireAdminAuthAsync,
  revokeAdminTokenAsync,
  signAdminToken,
  verifyAdminPasswordAsync,
  writeStoredAdminAuthAsync,
} from './_adminAuth.js';
import { isServerlessRuntime, isSharedKvConfigured } from './_kv.js';
import {
  executeSelcomCheckoutPush,
  fetchSelcomOrderStatus,
  getLastSelcomCheckoutAsync,
  getSelcomBaseUrl,
  getSelcomCredentials,
  getSelcomUrlIssue,
  isSelcomRelayEnabled,
  listRecentSelcomOrdersAsync,
  normalizeTzMsisdn,
  readJsonBody,
  resolvePublicHttpsOrigin,
  searchSelcomOrdersAsync,
  updateSelcomOrderStatusAsync,
} from './_selcom.js';
import {
  getTillWebhookSecretAsync,
  ingestMultipleTillSmsAsync,
  ingestTillSmsAsync,
  listTillSmsRecordsAsync,
  markTillSmsRecordClaimedAsync,
  rotateTillWebhookSecretAsync,
  setTillSmsRecordStatusAsync,
} from './_tillSms.js';
import {
  dispatchAdminTestNuntioSms,
  getLastNuntioStatusAsync,
  getNuntioSenderId,
  isNuntioConfigured,
} from './_nuntioSms.js';
import {
  getNeonStatusAsync,
  importNeonBatchAsync,
  initNeonSchemaAsync,
} from './_neonDb.js';
import { autoActivateSelcomOrderInNeonAsync } from './_neonApi.js';

export async function handleAdminStatus(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const envCfg = getEnvAdminConfig();
    const configured = await isAdminConfiguredAsync();
    res.status(200).json({
      configured,
      envLocked: Boolean(envCfg),
      serverlessEphemeral: isServerlessRuntime() && !isSharedKvConfigured() && !envCfg,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Hitilafu ya seva';
    res.status(500).json({ error: `Imeshindwa kukagua hali ya Admin (${detail}).` });
  }
}

export async function handleAdminSetup(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!checkAdminRateLimit(req)) {
    res.status(429).json({ error: 'Majaribio mengi sana. Subiri dakika 15 kisha jaribu tena.' });
    return;
  }

  try {
    if (await isAdminConfiguredAsync()) {
      res.status(409).json({ error: 'Akaunti ya Admin tayari imeshasajiliwa. Tumia fomu ya kuingia.' });
      return;
    }

    const body = await readJsonBody(req);
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Username ya Admin iwe na herufi au namba 3 hadi 32 bila nafasi.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Neno la siri linapaswa kuwa na angalau herufi 8.' });
      return;
    }

    const stored = await writeStoredAdminAuthAsync(username, password);
    const issued = signAdminToken(stored.username);
    clearAdminRateLimit(req);
    res.status(201).json({
      token: issued.token,
      username: stored.username,
      expiresAt: issued.expiresAt,
      envLocked: false,
    });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kusanidi akaunti ya Admin.' });
  }
}

export async function handleAdminLogin(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!checkAdminRateLimit(req)) {
    res.status(429).json({ error: 'Majaribio mengi sana yameshindwa. Subiri dakika 15 kisha jaribu tena.' });
    return;
  }

  try {
    if (!(await isAdminConfiguredAsync())) {
      res.status(409).json({
        needsSetup: true,
        error:
          isServerlessRuntime() && !isSharedKvConfigured()
            ? 'ADMIN_USERNAME na ADMIN_PASSWORD hazijawekwa kwenye Vercel Environment Variables (au weka neno la siri hapa kwa matumizi ya muda).'
            : 'Akaunti ya Admin haijawekwa neno la siri bado. Weka neno la siri mara ya kwanza.',
      });
      return;
    }

    const body = await readJsonBody(req);
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!username || !password) {
      res.status(400).json({ error: 'Weka username na neno la siri.' });
      return;
    }

    const verified = await verifyAdminPasswordAsync(username, password);
    if (!verified.ok || !verified.canonicalUsername) {
      res.status(401).json({ error: 'Username au neno la siri si sahihi.' });
      return;
    }

    clearAdminRateLimit(req);
    const issued = signAdminToken(verified.canonicalUsername);
    res.status(200).json({
      token: issued.token,
      username: verified.canonicalUsername,
      expiresAt: issued.expiresAt,
      envLocked: Boolean(getEnvAdminConfig()),
    });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kuingia kwenye Admin.' });
  }
}

export async function handleAdminLogout(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (adminSession) {
    await revokeAdminTokenAsync(adminSession.jti);
  }
  res.status(200).json({ ok: true });
}

export async function handleAdminChangePassword(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  if (getEnvAdminConfig()) {
    res.status(400).json({
      error: 'Neno la siri linasimamiwa na Environment Variables. Badili ADMIN_PASSWORD huko.',
    });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const currentPassword =
      typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';

    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'Neno jipya la siri linapaswa kuwa na angalau herufi 8.' });
      return;
    }

    const verified = await verifyAdminPasswordAsync(adminSession.username, currentPassword);
    if (!verified.ok) {
      res.status(401).json({ error: 'Neno la siri la sasa si sahihi.' });
      return;
    }

    await writeStoredAdminAuthAsync(adminSession.username, newPassword);
    res.status(200).json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kubadili neno la siri.' });
  }
}

export async function handleAdminOverview(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  const creds = getSelcomCredentials();
  const [lastNuntioStatus, lastSelcomStatus, recentOrders] = await Promise.all([
    getLastNuntioStatusAsync(),
    getLastSelcomCheckoutAsync(),
    listRecentSelcomOrdersAsync(40),
  ]);
  res.status(200).json({
    username: adminSession.username,
    selcomConfigured: Boolean(creds),
    selcomVendor: creds?.vendor || null,
    relayConfigured: isSelcomRelayEnabled(),
    lastSelcomStatus,
    nuntioConfigured: isNuntioConfigured(),
    nuntioSenderId: getNuntioSenderId(),
    lastNuntioStatus,
    envLocked: Boolean(getEnvAdminConfig()),
    orders: recentOrders,
    serverTime: new Date().toISOString(),
  });
}

export async function handleAdminNuntioTest(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
    const message = typeof body?.message === 'string' ? body.message : '';
    const senderId = typeof body?.senderId === 'string' ? body.senderId.trim() : '';
    const result = await dispatchAdminTestNuntioSms({ phone, message, senderId });
    res.status(result.statusCode).json(result.body);
  } catch {
    res.status(500).json({ ok: false, error: 'Imeshindwa kujaribu Nuntio SMS.' });
  }
}

export async function handleAdminSelcomCheck(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  let egressIp = 'Haijulikani';
  try {
    const ipRes = await fetch('https://api.ipify.org?format=json');
    const ipJson = await ipRes.json().catch(() => ({}));
    if (ipJson.ip) egressIp = ipJson.ip;
  } catch {
    // Ignore IP lookup failure
  }

  const creds = getSelcomCredentials();
  if (!creds) {
    res.status(200).json({
      configured: false,
      egressIp,
      ipWhitelisted: false,
      message: 'Vitambulisho vya Selcom bado havijawekwa kwenye Vercel Environment Variables.',
    });
    return;
  }

  const urlIssue = getSelcomUrlIssue();
  if (urlIssue) {
    res.status(200).json({
      configured: true,
      egressIp,
      ipWhitelisted: false,
      gatewayResponse: urlIssue,
      message: urlIssue,
    });
    return;
  }

  const lastSelcomStatus = await getLastSelcomCheckoutAsync();
  let relayPingOk = null;
  let relayNuntioReady = null;
  let relayOutboundIp = null;
  if (isSelcomRelayEnabled() && !getSelcomUrlIssue()) {
    try {
      const pingRes = await fetch(`${getSelcomBaseUrl()}?ping=1&check_ip=1`, {
        method: 'GET',
        signal: AbortSignal.timeout(5500),
      });
      const pingJson = await pingRes.json().catch(() => null);
      relayPingOk = Boolean(pingRes.ok && pingJson?.ok);
      relayNuntioReady = typeof pingJson?.nuntio === 'boolean' ? pingJson.nuntio : false;
      relayOutboundIp =
        typeof pingJson?.outboundIp === 'string' && pingJson.outboundIp.trim()
          ? pingJson.outboundIp.trim()
          : null;
    } catch {
      relayPingOk = false;
      relayNuntioReady = false;
    }
  }

  const effectiveEgressIp = relayOutboundIp || egressIp;

  try {
    const statusCheck = await fetchSelcomOrderStatus(creds, 'ADMINCHECK12345');
    const rawMsg = statusCheck.message || '';
    const isIpBlocked =
      String(statusCheck.resultcode) === '4032' || /not whitelisted|4032/i.test(rawMsg);
    const isAuthError =
      /api user not found|invalid.*signature|invalid.*key|unauthorized|invalid.*vendor|authentication/i.test(
        rawMsg,
      );
    const isGatewayReady =
      !isIpBlocked && !isAuthError && (statusCheck.ok || Boolean(statusCheck.hasSelcomPayload));

    res.status(200).json({
      configured: true,
      egressIp: effectiveEgressIp,
      relayOutboundIp,
      ipWhitelisted: isGatewayReady,
      relayPingOk,
      relayNuntioReady,
      lastSelcomStatus,
      gatewayResponse: rawMsg || (statusCheck.ok ? 'OK' : `HTTP ${statusCheck.httpStatus ?? 502}`),
      message: isIpBlocked
        ? `Selcom bado inazuia IP inayotuma maombi (${effectiveEgressIp}) kwa kosa la 4032.`
        : isAuthError
          ? `IP (${effectiveEgressIp}) imefika Selcom, lakini Selcom imekataa vitambulisho ("${rawMsg}"). Kagua SELCOM_API_KEY, SELCOM_API_SECRET na SELCOM_VENDOR (hakikisha ina TILL... kamili) kwenye Vercel.`
          : isGatewayReady
            ? `Muunganisho na Selcom uko tayari! (${isSelcomRelayEnabled() ? `Kupitia Relay Gateway · IP ${effectiveEgressIp}` : `IP ${effectiveEgressIp}`})`
            : `Relay Gateway au muunganisho wa Selcom haukujibu vizuri (${rawMsg || `HTTP ${statusCheck.httpStatus ?? 502}`}). Hakikisha link ya SELCOM_GATEWAY_URL inafika moja kwa moja kwenye selcom-relay.php.`,
    });
  } catch (err) {
    const errDetail = err instanceof Error ? err.message : 'Hitilafu ya mtandao';
    res.status(502).json({
      configured: true,
      egressIp: effectiveEgressIp,
      relayOutboundIp,
      ipWhitelisted: false,
      relayPingOk,
      relayNuntioReady,
      lastSelcomStatus,
      gatewayResponse: errDetail,
      message: `Imeshindwa kuwasiliana na Relay/Selcom: ${errDetail}`,
    });
  }
}

export async function handleAdminSelcomTestPush(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  try {
    const creds = getSelcomCredentials();
    if (!creds) {
      res.status(503).json({
        ok: false,
        configured: false,
        error: 'Vitambulisho vya Selcom bado havijawekwa kwenye Vercel Environment Variables.',
      });
      return;
    }

    const urlIssue = getSelcomUrlIssue();
    if (urlIssue) {
      res.status(502).json({ ok: false, configured: true, error: urlIssue });
      return;
    }

    const body = await readJsonBody(req);
    const rawPhone = typeof body?.phone === 'string' ? body.phone.trim() : '';
    const msisdn = normalizeTzMsisdn(rawPhone);
    if (!msisdn) {
      res.status(400).json({
        ok: false,
        error: 'Weka namba sahihi ya simu ya Tanzania kujaribu PIN Push (mfano 07XXXXXXXX).',
      });
      return;
    }

    const parsedAmount = Number(body?.amount);
    const testAmount =
      Number.isFinite(parsedAmount) && parsedAmount >= 100 && parsedAmount <= 50000
        ? Math.round(parsedAmount)
        : 1000;

    const result = await executeSelcomCheckoutPush({
      creds,
      fullName: 'Admin Selcom Test',
      msisdn,
      amount: testAmount,
      publicOrigin: resolvePublicHttpsOrigin(req),
      orderPrefix: 'ADMINTST',
    });
    const lastSelcomStatus = await getLastSelcomCheckoutAsync();

    res.status(200).json({
      ok: result.ok,
      configured: true,
      orderId: result.orderId,
      step: result.step,
      result: result.result,
      resultcode: result.resultcode,
      viaRelay: result.viaRelay,
      gatewayMessage: result.gatewayMessage,
      paymentGatewayUrl: result.paymentGatewayUrl,
      message: result.ok ? result.message : result.error,
      error: result.ok ? undefined : result.error,
      lastSelcomStatus,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Hitilafu ya mtandao';
    res.status(500).json({
      ok: false,
      error: `Hitilafu wakati wa kujaribu Selcom PIN Push: ${detail}`,
    });
  }
}

export async function handleAdminTillSmsList(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  const [{ secret, envLocked }, records] = await Promise.all([
    getTillWebhookSecretAsync(),
    listTillSmsRecordsAsync(),
  ]);

  res.status(200).json({
    webhookSecret: secret,
    envLocked,
    webhookPath: '/api/till/sms-webhook',
    records,
  });
}

export async function handleAdminTillSmsRotateSecret(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  const result = await rotateTillWebhookSecretAsync();
  res.status(200).json({
    webhookSecret: result.secret,
    envLocked: result.envLocked,
  });
}

export async function handleAdminTillSmsTest(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const rawMessage = typeof body?.message === 'string' ? body.message.trim() : '';
    const sender = typeof body?.sender === 'string' ? body.sender.trim() : 'Simu Jaribio';
    if (rawMessage.length < 5 || rawMessage.length > 1200) {
      res.status(400).json({ error: 'Weka ujumbe wa SMS ulio kamili kujaribu.' });
      return;
    }

    const { record, duplicate } = await ingestTillSmsAsync({
      rawMessage,
      sender,
      isSimulation: true,
    });
    const records = await listTillSmsRecordsAsync();
    res.status(200).json({ ok: true, record, duplicate, records });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kujaribu SMS.' });
  }
}

export async function handleAdminTillSmsIngest(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const rawText = typeof body?.text === 'string' ? body.text.trim() : '';
    const sender = typeof body?.sender === 'string' ? body.sender.trim() : 'Admin Simu';
    if (rawText.length < 5 || rawText.length > 24000) {
      res.status(400).json({ error: 'Bandika ujumbe wa SMS ulio kamili.' });
      return;
    }

    const result = await ingestMultipleTillSmsAsync({
      rawText,
      sender,
      isSimulation: false,
    });
    res.status(200).json({
      ok: true,
      ingestedCount: result.ingested.length,
      duplicateCount: result.duplicateCount,
      ingested: result.ingested,
      records: result.records,
    });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kuhifadhi SMS zilizobandikwa.' });
  }
}

export async function handleAdminTillSmsClaim(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const id = typeof body?.id === 'string' ? body.id.trim() : '';
    const username =
      typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
    const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : '';
    if (!id || !/^[a-z0-9_]{3,24}$/.test(username) || !orderId) {
      res.status(400).json({ error: 'Taarifa za kuthibitisha SMS si sahihi.' });
      return;
    }

    const updated = await markTillSmsRecordClaimedAsync({ id, username, orderId });
    if (!updated) {
      res.status(404).json({ error: 'SMS haikupatikana.' });
      return;
    }
    const records = await listTillSmsRecordsAsync();
    res.status(200).json({ ok: true, record: updated, records });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kuthibitisha SMS.' });
  }
}

export async function handleAdminTillSmsStatusUpdate(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const id = typeof body?.id === 'string' ? body.id.trim() : '';
    const status = body?.status;
    if (!id || (status !== 'unmatched' && status !== 'ignored')) {
      res.status(400).json({ error: 'Taarifa za kubadili hali ya SMS si sahihi.' });
      return;
    }

    const result = await setTillSmsRecordStatusAsync(id, status);
    if (!result.ok) {
      if (result.reason === 'push_channel_only') {
        res.status(403).json({
          error: 'SMS ya USSD PIN Push (DREAMNET STORE 1 · Till 61234721) imetengwa na haiwezi kurudishwa kwenye Lipa Namba 61251618.',
        });
        return;
      }
      if (result.reason === 'invalid_amount') {
        res.status(400).json({
          error: 'SMS hii haiwezi kurudishwa kwa kuwa kiasi ni chini ya TSh 20,000/= au ni ya jaribio.',
        });
        return;
      }
      res.status(404).json({ error: 'SMS haikupatikana.' });
      return;
    }
    const records = await listTillSmsRecordsAsync();
    res.status(200).json({ ok: true, records });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kubadili hali ya SMS.' });
  }
}

export async function handleAdminSelcomLookup(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const query = typeof body?.query === 'string' ? body.query.trim().slice(0, 80) : '';
    if (query.length < 3) {
      res.status(400).json({
        ok: false,
        error: 'Andika angalau herufi/tarakimu 3 (Order ID AC..., Ref, TransID, @username, au simu).',
      });
      return;
    }

    const dbResult = await searchSelcomOrdersAsync(query);
    const paidStates = new Set(['COMPLETED', 'PAID', 'SUCCESS']);
    const failedStates = new Set([
      'CANCELLED',
      'USERCANCELLED',
      'ABORTED',
      'FAILED',
      'REJECTED',
      'DECLINED',
      'EXPIRED',
      'TIMEOUT',
    ]);

    // Always prefer a PAID/COMPLETED order over earlier CANCELLED/PENDING attempts
    const isDirectOrderQuery = /^AC[0-9]{10,16}[A-F0-9]{4,8}$/i.test(query);
    const paidOrderFromDb =
      dbResult.orders.find((o) => paidStates.has(String(o.paymentStatus || '').toUpperCase())) ||
      null;
    const pendingOrdersFromDb = dbResult.orders.filter(
      (o) => String(o.paymentStatus || '').toUpperCase() === 'PENDING',
    );
    const cancelledOrdersCount = dbResult.orders.filter((o) =>
      failedStates.has(String(o.paymentStatus || '').toUpperCase()),
    ).length;

    const candidatesToVerify = isDirectOrderQuery
      ? [query.toUpperCase()]
      : paidOrderFromDb
        ? [paidOrderFromDb.orderId]
        : [
            ...pendingOrdersFromDb.slice(0, 3).map((o) => o.orderId),
            ...(!paidOrderFromDb && pendingOrdersFromDb.length === 0 && dbResult.orders[0]
              ? [dbResult.orders[0].orderId]
              : []),
          ].filter((id) => /^AC[0-9]{10,16}[A-F0-9]{4,8}$/i.test(id));

    let liveSelcom = null;
    let autoActivatedNow = false;
    let userMissingInNeon = false;
    const creds = getSelcomCredentials();

    if (creds && candidatesToVerify.length > 0) {
      for (const orderIdToCheck of candidatesToVerify) {
        try {
          const check = await fetchSelcomOrderStatus(creds, orderIdToCheck);
          const checkStatus = String(check.paymentStatus || '').toUpperCase();
          if (check.ok && (check.paymentStatus || check.reference || check.transId)) {
            await updateSelcomOrderStatusAsync({
              orderId: orderIdToCheck,
              paymentStatus: check.paymentStatus,
              reference: check.reference,
              transId: check.transId,
              channel: check.channel,
              amount: check.amount,
            });
          }

          const shouldReplaceLive =
            !liveSelcom ||
            paidStates.has(checkStatus) ||
            (check.ok && !paidStates.has(String(liveSelcom.paymentStatus || '').toUpperCase()));
          if (shouldReplaceLive) {
            liveSelcom = {
              orderId: orderIdToCheck,
              ok: Boolean(check.ok),
              paymentStatus: check.paymentStatus || null,
              amount: check.amount ?? null,
              reference: check.reference || null,
              transId: check.transId || null,
              channel: check.channel || null,
              msisdn: check.msisdn || null,
              creationDate: check.creationDate || null,
              message: check.message || null,
            };
          }

          // Server-verified automatic unlock: zero manual tampering, atomic single-use lock
          if (check.ok && paidStates.has(checkStatus)) {
            const act = await autoActivateSelcomOrderInNeonAsync({
              orderId: orderIdToCheck,
              paidAmount: check.amount ?? null,
              reference: check.reference,
              transId: check.transId,
              channel: check.channel,
            });
            if (act?.activated) {
              autoActivatedNow = !act.alreadyActivated;
              userMissingInNeon = false;
            } else if (act?.reason === 'user_not_found') {
              userMissingInNeon = true;
            }
            break; // Stop checking once a COMPLETED payment is found!
          }
        } catch (err) {
          if (!liveSelcom) {
            liveSelcom = {
              orderId: orderIdToCheck,
              ok: false,
              paymentStatus: null,
              message: err instanceof Error ? err.message : 'Imeshindwa kuwasiliana na mtandao.',
            };
          }
        }
      }
    }

    const liveStatus = String(liveSelcom?.paymentStatus || '').toUpperCase();
    const matchedOrder =
      (liveSelcom?.orderId &&
        dbResult.orders.find(
          (o) => o.orderId.toUpperCase() === liveSelcom.orderId.toUpperCase(),
        )) ||
      paidOrderFromDb ||
      pendingOrdersFromDb[0] ||
      dbResult.orders[0] ||
      null;
    const ordStatus = paidStates.has(liveStatus)
      ? liveStatus
      : paidOrderFromDb
        ? String(paidOrderFromDb.paymentStatus).toUpperCase()
        : liveStatus || String(matchedOrder?.paymentStatus || '').toUpperCase();

    const lockForOrder =
      (liveSelcom?.orderId &&
        dbResult.usedLocks.find(
          (l) => l.orderId.toUpperCase() === liveSelcom.orderId.toUpperCase(),
        )) ||
      (matchedOrder &&
        dbResult.usedLocks.find(
          (l) => l.orderId.toUpperCase() === matchedOrder.orderId.toUpperCase(),
        )) ||
      null;

    const ownerUsername =
      lockForOrder?.username ||
      matchedOrder?.activatedByUsername ||
      matchedOrder?.username ||
      dbResult.users.find((u) => u.matchSource === 'order_owner')?.username ||
      null;

    const ownerUser = ownerUsername
      ? dbResult.users.find((u) => u.username.toLowerCase() === ownerUsername.toLowerCase()) || null
      : null;

    const sharedPhoneAccounts = dbResult.users
      .filter(
        (u) =>
          u.matchSource === 'phone' &&
          (!ownerUsername || u.username.toLowerCase() !== ownerUsername.toLowerCase()),
      )
      .slice(0, 3)
      .map((u) => ({
        username: u.username,
        activationStatus: u.activationStatus,
      }));

    let verdict = {
      kind: 'not_found',
      orderId: null,
      ownerUsername: null,
      packageId: null,
      amount: null,
      status: null,
      reference: null,
      transId: null,
      channel: null,
      autoActivatedNow: false,
      cancelledAttempts: 0,
      sharedPhoneAccounts: [],
    };

    const meta = {
      reference: liveSelcom?.reference || matchedOrder?.reference || null,
      transId: liveSelcom?.transId || matchedOrder?.transId || null,
      channel: liveSelcom?.channel || matchedOrder?.channel || null,
      cancelledAttempts: paidStates.has(ordStatus) ? cancelledOrdersCount : 0,
      sharedPhoneAccounts,
    };

    if (lockForOrder || autoActivatedNow || (paidStates.has(ordStatus) && ownerUser?.activationStatus === 'active')) {
      verdict = {
        kind: 'activated',
        orderId: lockForOrder?.orderId || liveSelcom?.orderId || matchedOrder?.orderId || null,
        ownerUsername: lockForOrder?.username || ownerUsername,
        packageId: lockForOrder?.packageId || matchedOrder?.packageId || ownerUser?.packageId || null,
        amount: liveSelcom?.amount ?? matchedOrder?.amount ?? null,
        status: 'COMPLETED',
        autoActivatedNow,
        ...meta,
      };
    } else if (paidStates.has(ordStatus)) {
      verdict = {
        kind: 'paid_stuck',
        orderId: liveSelcom?.orderId || matchedOrder?.orderId || null,
        ownerUsername,
        packageId: matchedOrder?.packageId || ownerUser?.packageId || null,
        amount: liveSelcom?.amount ?? matchedOrder?.amount ?? null,
        status: 'COMPLETED',
        autoActivatedNow: false,
        missingInNeon: userMissingInNeon || !ownerUser,
        ...meta,
      };
    } else if (failedStates.has(ordStatus)) {
      verdict = {
        kind: 'failed',
        orderId: liveSelcom?.orderId || matchedOrder?.orderId || null,
        ownerUsername,
        packageId: matchedOrder?.packageId || null,
        amount: liveSelcom?.amount ?? matchedOrder?.amount ?? null,
        status: ordStatus,
        autoActivatedNow: false,
        ...meta,
      };
    } else if (ordStatus === 'PENDING' || matchedOrder) {
      verdict = {
        kind: 'pending',
        orderId: liveSelcom?.orderId || matchedOrder?.orderId || null,
        ownerUsername,
        packageId: matchedOrder?.packageId || null,
        amount: liveSelcom?.amount ?? matchedOrder?.amount ?? null,
        status: ordStatus || 'PENDING',
        autoActivatedNow: false,
        ...meta,
      };
    }

    res.status(200).json({
      ok: true,
      query,
      dbAvailable: dbResult.dbAvailable,
      verdict,
      liveSelcom,
      orders: dbResult.orders,
      usedLocks: dbResult.usedLocks,
      users: dbResult.users,
    });
  } catch {
    res.status(500).json({ ok: false, error: 'Imeshindwa kukagua muamala kwenye seva.' });
  }
}

export async function handleAdminNeonStatus(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  const status = await getNeonStatusAsync();
  res.status(200).json(status);
}

export async function handleAdminNeonInit(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  const result = await initNeonSchemaAsync();
  res.status(result.ok ? 200 : result.configured ? 500 : 503).json(result);
}

export async function handleAdminNeonImport(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const table = typeof body?.table === 'string' ? body.table.trim() : '';
    const rows = Array.isArray(body?.rows) ? body.rows : [];
    const result = await importNeonBatchAsync(table, rows);
    res.status(result.ok ? 200 : result.configured ? 400 : 503).json(result);
  } catch {
    res.status(400).json({ ok: false, error: 'Data za uhamisho hazikusomeka.' });
  }
}
