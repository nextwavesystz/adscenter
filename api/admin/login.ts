import {
  checkAdminRateLimit,
  clearAdminRateLimit,
  getEnvAdminConfig,
  isAdminConfiguredAsync,
  signAdminToken,
  verifyAdminPasswordAsync,
} from '../_adminAuth';
import { readJsonBody, type VercelRequest, type VercelResponse } from '../_selcom';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!checkAdminRateLimit(req)) {
    res.status(429).json({ error: 'Majaribio mengi sana yameshindwa. Subiri dakika 15 kisha jaribu tena.' });
    return;
  }

  if (!(await isAdminConfiguredAsync())) {
    res.status(409).json({
      needsSetup: true,
      error: 'Akaunti ya Admin haijawekwa neno la siri bado. Weka neno la siri mara ya kwanza.',
    });
    return;
  }

  try {
    const body = await readJsonBody<{ username?: unknown; password?: unknown }>(req);
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!username || !password) {
      res.status(400).json({ error: 'Weka username na neno la siri.' });
      return;
    }

    const verified = await verifyAdminPasswordAsync(username, password);
    if (!verified.ok || !verified.canonicalUsername) {
      res.status(401).json({ error: 'Username au neno la siri si sahihi.' });
      return;
    }

    clearAdminRateLimit(req);
    const issued = signAdminToken(verified.canonicalUsername);
    res.status(200).json({
      token: issued.token,
      username: verified.canonicalUsername,
      expiresAt: issued.expiresAt,
      envLocked: Boolean(getEnvAdminConfig()),
    });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kuingia kwenye Admin.' });
  }
}
