import { requireAdminAuthAsync } from '../../_adminAuth';
import type { VercelRequest, VercelResponse } from '../../_selcom';
import { rotateTillWebhookSecretAsync } from '../../_tillSms';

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

  const result = await rotateTillWebhookSecretAsync();
  res.status(200).json({
    webhookSecret: result.secret,
    envLocked: result.envLocked,
  });
}
