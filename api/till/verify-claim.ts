import { getRequestIp } from '../_adminAuth';
import {
  normalizeTzMsisdn,
  readJsonBody,
  type VercelRequest,
  type VercelResponse,
} from '../_selcom';
import { matchAndClaimTillPaymentAsync } from '../_tillSms';

const tillVerifyAttempts = new Map<string, { count: number; resetAt: number }>();

function checkTillVerifyRateLimit(req: VercelRequest): boolean {
  const ip = getRequestIp(req);
  const now = Date.now();
  const entry = tillVerifyAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    tillVerifyAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 25) {
    return false;
  }
  entry.count += 1;
  return true;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!checkTillVerifyRateLimit(req)) {
    res.status(429).json({
      verified: false,
      error: 'Umejaribu kukagua mara nyingi sana. Subiri kidogo kisha jaribu tena.',
    });
    return;
  }

  try {
    const body = await readJsonBody<{
      reference?: unknown;
      payerPhone?: unknown;
      fullName?: unknown;
      packageId?: unknown;
      username?: unknown;
    }>(req);

    const reference =
      typeof body?.reference === 'string' ? body.reference.trim().slice(0, 300) : '';
    const payerPhone =
      typeof body?.payerPhone === 'string' ? body.payerPhone.trim().slice(0, 24) : '';
    const fullName =
      typeof body?.fullName === 'string' ? body.fullName.trim().slice(0, 80) : '';
    const packageId = typeof body?.packageId === 'string' ? body.packageId.trim() : '';
    const username =
      typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';

    if (packageId !== 'starter' && packageId !== 'pro' && packageId !== 'vip') {
      res.status(400).json({ verified: false, error: 'Package iliyochaguliwa si sahihi.' });
      return;
    }
    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      res.status(400).json({ verified: false, error: 'Username ya akaunti si sahihi.' });
      return;
    }
    if (reference.length < 3 && !normalizeTzMsisdn(payerPhone)) {
      res.status(400).json({
        verified: false,
        error: 'Weka Jina la aliyelipa, namba ya simu iliyolipia, au Ref.',
      });
      return;
    }

    const match = await matchAndClaimTillPaymentAsync({
      reference,
      payerPhone,
      fullName,
      packageId,
      username,
    });

    if (!match.verified) {
      res.status(200).json({ verified: false });
      return;
    }

    res.status(200).json(match);
  } catch {
    res.status(500).json({ verified: false, error: 'Imeshindwa kuhakiki malipo ya Till.' });
  }
}
