import type { IncomingMessage, ServerResponse } from 'http';
import {
  handleSelcomCheckout,
  handleSelcomOrderStatus,
  handleSelcomRelayDownload,
  handleSelcomStatus,
  handleSelcomWebhook,
} from '../_selcomHandlers.js';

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
  try {
    const action = getSelcomAction(req);
    switch (action) {
      case 'status':
        return await handleSelcomStatus(req, res);
      case 'relay-download':
        return await handleSelcomRelayDownload(req, res);
      case 'checkout':
        return await handleSelcomCheckout(req, res);
      case 'order-status':
        return await handleSelcomOrderStatus(req, res);
      case 'webhook':
        return await handleSelcomWebhook(req, res);
      default:
        res.status(404).json({ error: 'Selcom endpoint haijapatikana.' });
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    res.status(500).json({
      error: detail
        ? `Hitilafu ya seva ya malipo (${detail}). Jaribu Lipa Namba 61251618.`
        : 'Hitilafu ya seva ya malipo. Jaribu Lipa Namba 61251618.',
    });
  }
}
