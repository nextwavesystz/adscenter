import {
  fetchSelcomOrderStatus,
  getSelcomCredentials,
  type VercelRequest,
  type VercelResponse,
} from '../_selcom';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const rawOrderId = req.query?.orderId;
    const orderId =
      typeof rawOrderId === 'string'
        ? rawOrderId.trim()
        : Array.isArray(rawOrderId) && typeof rawOrderId[0] === 'string'
          ? rawOrderId[0].trim()
          : '';

    if (!orderId || !/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) {
      res.status(400).json({ error: 'Order ID si sahihi.' });
      return;
    }

    const creds = getSelcomCredentials();
    if (!creds) {
      res.status(503).json({ configured: false, error: 'Mfumo wa malipo haujawashwa bado.' });
      return;
    }

    const statusCheck = await fetchSelcomOrderStatus(creds, orderId);
    if (!statusCheck.ok) {
      res.status(502).json({
        orderId,
        status: 'PENDING',
        error: statusCheck.message || 'Imeshindwa kukagua hali ya malipo.',
      });
      return;
    }

    res.status(200).json({ orderId, status: statusCheck.paymentStatus || 'PENDING' });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kukagua hali ya malipo.' });
  }
}
