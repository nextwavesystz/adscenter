import {
  fetchSelcomOrderStatus,
  getSelcomCredentials,
  readJsonBody,
  type VercelRequest,
  type VercelResponse,
} from '../_selcom';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody<{ order_id?: unknown }>(req);
    const orderId = typeof body?.order_id === 'string' ? body.order_id.trim() : '';
    const creds = getSelcomCredentials();
    if (orderId && /^[A-Za-z0-9_-]{6,64}$/.test(orderId) && creds) {
      await fetchSelcomOrderStatus(creds, orderId);
    }
  } catch {
    // Acknowledge receipt safely
  }

  res.status(200).json({ received: true });
}
