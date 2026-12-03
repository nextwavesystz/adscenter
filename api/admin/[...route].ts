import type { VercelRequest, VercelResponse } from '../_selcom';
import {
  handleAdminChangePassword,
  handleAdminLogin,
  handleAdminLogout,
  handleAdminOverview,
  handleAdminSelcomCheck,
  handleAdminSetup,
  handleAdminStatus,
  handleAdminTillSmsClaim,
  handleAdminTillSmsIngest,
  handleAdminTillSmsList,
  handleAdminTillSmsRotateSecret,
  handleAdminTillSmsStatusUpdate,
  handleAdminTillSmsTest,
} from '../_adminHandlers';

function getAdminRoute(req: VercelRequest): string {
  const q = req.query?.route;
  if (typeof q === 'string' && q.trim()) return q.trim();
  if (Array.isArray(q) && q.length > 0) return q.join('/').trim();

  try {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    return pathname.replace(/^\/api\/admin\/?/, '').replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const route = getAdminRoute(req);
  switch (route) {
    case 'status':
      return handleAdminStatus(req, res);
    case 'setup':
      return handleAdminSetup(req, res);
    case 'login':
      return handleAdminLogin(req, res);
    case 'logout':
      return handleAdminLogout(req, res);
    case 'change-password':
      return handleAdminChangePassword(req, res);
    case 'overview':
      return handleAdminOverview(req, res);
    case 'selcom-check':
      return handleAdminSelcomCheck(req, res);
    case 'till-sms':
      return handleAdminTillSmsList(req, res);
    case 'till-sms/rotate-secret':
      return handleAdminTillSmsRotateSecret(req, res);
    case 'till-sms/test':
      return handleAdminTillSmsTest(req, res);
    case 'till-sms/ingest':
      return handleAdminTillSmsIngest(req, res);
    case 'till-sms/claim':
      return handleAdminTillSmsClaim(req, res);
    case 'till-sms/status':
      return handleAdminTillSmsStatusUpdate(req, res);
    default:
      res.status(404).json({ error: 'Admin endpoint haijapatikana.' });
  }
}
