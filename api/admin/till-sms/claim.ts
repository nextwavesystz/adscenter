import { requireAdminAuthAsync } from '../../_adminAuth';
import { readJsonBody, type VercelRequest, type VercelResponse } from '../../_selcom';
import { listTillSmsRecordsAsync, markTillSmsRecordClaimedAsync } from '../../_tillSms';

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

  try {
    const body = await readJsonBody<{ id?: unknown; username?: unknown; orderId?: unknown }>(req);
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
