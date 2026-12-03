import {
  checkAdminRateLimit,
  clearAdminRateLimit,
  isAdminConfiguredAsync,
  signAdminToken,
  writeStoredAdminAuthAsync,
} from '../_adminAuth';
import { readJsonBody, type VercelRequest, type VercelResponse } from '../_selcom';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!checkAdminRateLimit(req)) {
    res.status(429).json({ error: 'Majaribio mengi sana. Subiri dakika 15 kisha jaribu tena.' });
    return;
  }

  if (await isAdminConfiguredAsync()) {
    res.status(409).json({ error: 'Akaunti ya Admin tayari imeshasajiliwa. Tumia fomu ya kuingia.' });
    return;
  }

  try {
    const body = await readJsonBody<{ username?: unknown; password?: unknown }>(req);
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Username ya Admin iwe na herufi au namba 3 hadi 32 bila nafasi.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Neno la siri linapaswa kuwa na angalau herufi 8.' });
      return;
    }

    const stored = await writeStoredAdminAuthAsync(username, password);
    const issued = signAdminToken(stored.username);
    clearAdminRateLimit(req);
    res.status(201).json({
      token: issued.token,
      username: stored.username,
      expiresAt: issued.expiresAt,
      envLocked: false,
    });
  } catch {
    res.status(500).json({ error: 'Imeshindwa kusanidi akaunti ya Admin.' });
  }
}
