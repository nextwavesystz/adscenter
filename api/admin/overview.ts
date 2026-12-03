import { getEnvAdminConfig, requireAdminAuthAsync } from '../_adminAuth';
import {
  getSelcomCredentials,
  isSelcomRelayEnabled,
  type VercelRequest,
  type VercelResponse,
} from '../_selcom';

export default async function handler(req: VercelRequest, res: VercelResponse) {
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
  res.status(200).json({
    username: adminSession.username,
    selcomConfigured: Boolean(creds),
    selcomVendor: creds?.vendor || null,
    relayConfigured: isSelcomRelayEnabled(),
    envLocked: Boolean(getEnvAdminConfig()),
    orders: [],
    serverTime: new Date().toISOString(),
  });
}
