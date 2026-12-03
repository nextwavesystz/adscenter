import { requireAdminAuthAsync } from '../_adminAuth';
import type { VercelRequest, VercelResponse } from '../_selcom';
import { getTillWebhookSecretAsync, listTillSmsRecordsAsync } from '../_tillSms';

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
