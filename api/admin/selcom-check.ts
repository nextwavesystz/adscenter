import { requireAdminAuthAsync } from '../_adminAuth';
import {
  fetchSelcomOrderStatus,
  getSelcomCredentials,
  getSelcomUrlIssue,
  isSelcomRelayEnabled,
  type VercelRequest,
  type VercelResponse,
} from '../_selcom';

export default async function handler(req: VercelRequest, res: VercelResponse) {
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
    const ipJson = (await ipRes.json().catch(() => ({}))) as { ip?: string };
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
      message: 'Vitambulisho vya Selcom bado havijawekwa kwenye Environment Variables.',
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

  try {
    const statusCheck = await fetchSelcomOrderStatus(creds, 'ADMINCHECK12345');
    const rawMsg = statusCheck.message || '';
    const isIpBlocked =
      String(statusCheck.resultcode) === '4032' || /not whitelisted|4032/i.test(rawMsg);
    const isGatewayReady =
      !isIpBlocked && (statusCheck.ok || Boolean(statusCheck.hasSelcomPayload));

    res.status(200).json({
      configured: true,
      egressIp,
      ipWhitelisted: isGatewayReady,
      gatewayResponse: rawMsg || (statusCheck.ok ? 'OK' : `HTTP ${statusCheck.httpStatus ?? 502}`),
      message: isIpBlocked
        ? `Selcom bado inazuia IP inayotuma maombi (${egressIp}) kwa kosa la 4032.`
        : isGatewayReady
          ? `Muunganisho na Selcom uko tayari! (${isSelcomRelayEnabled() ? 'Kupitia Relay Gateway' : `IP ${egressIp}`})`
          : `Relay Gateway au muunganisho wa Selcom haukujibu vizuri (${rawMsg || `HTTP ${statusCheck.httpStatus ?? 502}`}). Hakikisha link ya SELCOM_GATEWAY_URL inafika moja kwa moja kwenye selcom-relay.php.`,
    });
  } catch (err) {
    const errDetail = err instanceof Error ? err.message : 'Hitilafu ya mtandao';
    res.status(502).json({
      configured: true,
      egressIp,
      ipWhitelisted: false,
      gatewayResponse: errDetail,
      message: `Imeshindwa kuwasiliana na Relay/Selcom: ${errDetail}`,
    });
  }
}
