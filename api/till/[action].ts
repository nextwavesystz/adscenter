import type { IncomingMessage, ServerResponse } from 'http';
import {
  handleTillSmsWebhook,
  handleTillVerifyClaim,
  handleTillWelcomeSms,
} from '../_tillHandlers.js';

type VercelRequest = IncomingMessage & {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status: (code: number) => VercelResponse;
  json: (payload: unknown) => void;
  send: (body: Buffer | string) => void;
};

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
  try {
    const action = getTillAction(req);
    switch (action) {
      case 'sms-webhook':
        return await handleTillSmsWebhook(req, res);
      case 'verify-claim':
        return await handleTillVerifyClaim(req, res);
      case 'welcome-sms':
        return await handleTillWelcomeSms(req, res);
      default:
        res.status(404).json({ error: 'Till endpoint haijapatikana.' });
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    res.status(500).json({
      error: detail ? `Hitilafu ya seva ya Till (${detail}).` : 'Hitilafu ya seva ya Till.',
    });
  }
}
