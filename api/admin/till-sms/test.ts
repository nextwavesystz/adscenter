import { requireAdminAuthAsync } from '../../_adminAuth';
import { readJsonBody, type VercelRequest, type VercelResponse } from '../../_selcom';
import { ingestTillSmsAsync, listTillSmsRecordsAsync } from '../../_tillSms';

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
    const body = await readJsonBody<{ message?: unknown; sender?: unknown }>(req);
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
