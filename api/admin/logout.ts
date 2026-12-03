import { requireAdminAuthAsync, revokeAdminTokenAsync } from '../_adminAuth';
import type { VercelRequest, VercelResponse } from '../_selcom';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const adminSession = await requireAdminAuthAsync(req);
  if (adminSession) {
    await revokeAdminTokenAsync(adminSession.jti);
  }
  res.status(200).json({ ok: true });
}
