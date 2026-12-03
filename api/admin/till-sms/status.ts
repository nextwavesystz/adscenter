import { requireAdminAuthAsync } from '../../_adminAuth';
import { readJsonBody, type VercelRequest, type VercelResponse } from '../../_selcom';
import { listTillSmsRecordsAsync, setTillSmsRecordStatusAsync } from '../../_tillSms';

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
    const body = await readJsonBody<{ id?: unknown; status?: unknown }>(req);
    const id = typeof body?.id === 'string' ? body.id.trim() : '';
    const status = body?.status;
    if (!id || (status !== 'unmatched' && status !== 'ignored')) {
      res.status(400).json({ error: 'Taarifa za kubadili hali ya SMS si sahihi.' });
      return;
    }

    const ok = await setTillSmsRecordStatusAsync(id, status);
    if (!ok) {
      res.status(404).json({ error: 'SMS haikupatikana.' });
      return;
    }
    const records = await listTillSmsRecordsAsync();
    res.status(200).json({ ok: true, records });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kubadili hali ya SMS.' });
  }
}
