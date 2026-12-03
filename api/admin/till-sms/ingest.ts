import { requireAdminAuthAsync } from '../../_adminAuth';
import { readJsonBody, type VercelRequest, type VercelResponse } from '../../_selcom';
import { ingestMultipleTillSmsAsync } from '../../_tillSms';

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
    const body = await readJsonBody<{ text?: unknown; sender?: unknown }>(req);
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
