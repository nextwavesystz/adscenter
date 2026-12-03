import type { VercelRequest, VercelResponse } from '../_selcom';
import {
  handleSelcomCheckout,
  handleSelcomOrderStatus,
  handleSelcomRelayDownload,
  handleSelcomStatus,
  handleSelcomWebhook,
} from '../_selcomHandlers';

function getSelcomAction(req: VercelRequest): string {
  const q = req.query?.action;
  if (typeof q === 'string' && q.trim()) return q.trim();
  if (Array.isArray(q) && q.length > 0) return q.join('/').trim();

  try {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    return pathname.replace(/^\/api\/selcom\/?/, '').replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const action = getSelcomAction(req);
  switch (action) {
    case 'status':
      return handleSelcomStatus(req, res);
    case 'relay-download':
      return handleSelcomRelayDownload(req, res);
    case 'checkout':
      return handleSelcomCheckout(req, res);
    case 'order-status':
      return handleSelcomOrderStatus(req, res);
    case 'webhook':
      return handleSelcomWebhook(req, res);
    default:
      res.status(404).json({ error: 'Selcom endpoint haijapatikana.' });
  }
}
