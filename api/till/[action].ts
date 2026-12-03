import type { VercelRequest, VercelResponse } from '../_selcom';
import { handleTillSmsWebhook, handleTillVerifyClaim } from '../_tillHandlers';

function getTillAction(req: VercelRequest): string {
  const q = req.query?.action;
  if (typeof q === 'string' && q.trim()) return q.trim();
  if (Array.isArray(q) && q.length > 0) return q.join('/').trim();

  try {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    return pathname.replace(/^\/api\/till\/?/, '').replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const action = getTillAction(req);
  switch (action) {
    case 'sms-webhook':
      return handleTillSmsWebhook(req, res);
    case 'verify-claim':
      return handleTillVerifyClaim(req, res);
    default:
      res.status(404).json({ error: 'Till endpoint haijapatikana.' });
  }
}
