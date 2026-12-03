import {
  getEnvAdminConfig,
  requireAdminAuthAsync,
  verifyAdminPasswordAsync,
  writeStoredAdminAuthAsync,
} from '../_adminAuth';
import { readJsonBody, type VercelRequest, type VercelResponse } from '../_selcom';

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
  if (getEnvAdminConfig()) {
    res.status(400).json({
      error: 'Neno la siri linasimamiwa na Environment Variables. Badili ADMIN_PASSWORD huko.',
    });
    return;
  }

  try {
    const body = await readJsonBody<{ currentPassword?: unknown; newPassword?: unknown }>(req);
    const currentPassword =
      typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';

    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'Neno jipya la siri linapaswa kuwa na angalau herufi 8.' });
      return;
    }

    const verified = await verifyAdminPasswordAsync(adminSession.username, currentPassword);
    if (!verified.ok) {
      res.status(401).json({ error: 'Neno la siri la sasa si sahihi.' });
      return;
    }

    await writeStoredAdminAuthAsync(adminSession.username, newPassword);
    res.status(200).json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kubadili neno la siri.' });
  }
}
