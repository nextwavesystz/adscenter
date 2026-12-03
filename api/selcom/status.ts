import {
  getSelcomCredentials,
  isSelcomRelayEnabled,
  type VercelRequest,
  type VercelResponse,
} from '../_selcom';

export default function handler(req: VercelRequest, res: VercelResponse) {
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
