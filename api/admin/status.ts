import { getEnvAdminConfig, isAdminConfiguredAsync } from '../_adminAuth';
import type { VercelRequest, VercelResponse } from '../_selcom';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const envCfg = getEnvAdminConfig();
  const configured = await isAdminConfiguredAsync();
  res.status(200).json({
    configured,
    envLocked: Boolean(envCfg),
  });
}
