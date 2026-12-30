import type { IncomingMessage, ServerResponse } from 'http';
import {
  handleAdminChangePassword,
  handleAdminLogin,
  handleAdminLogout,
  handleAdminNeonImport,
  handleAdminNeonInit,
  handleAdminNeonStatus,
  handleAdminNuntioTest,
  handleAdminOverview,
  handleAdminSelcomCheck,
  handleAdminSelcomLookup,
  handleAdminSelcomTestPush,
  handleAdminSetup,
  handleAdminStatus,
  handleAdminTillSmsClaim,
  handleAdminTillSmsIngest,
  handleAdminTillSmsList,
  handleAdminTillSmsRotateSecret,
  handleAdminTillSmsStatusUpdate,
  handleAdminTillSmsTest,
} from '../_adminHandlers.js';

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

function cleanRouteSegment(raw: string): string {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  return decoded.replace(/^\/+|\/+$/g, '').trim();
}

function getAdminRoute(req: VercelRequest): string {
  const q = req.query?.route;
  if (typeof q === 'string' && q.trim()) {
    return cleanRouteSegment(q);
  }
  if (Array.isArray(q) && q.length > 0) {
    return cleanRouteSegment(q.join('/'));
  }

  try {
    const u = new URL(req.url || '/', 'http://localhost');
    const qRoute = u.searchParams.get('route');
    if (qRoute && qRoute.trim()) {
      return cleanRouteSegment(qRoute);
    }
    return cleanRouteSegment(u.pathname.replace(/^\/api\/admin\/?/, '').replace(/^index\/?/, ''));
  } catch {
    return '';
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const route = getAdminRoute(req);
    switch (route) {
      case 'status':
        return await handleAdminStatus(req, res);
      case 'setup':
        return await handleAdminSetup(req, res);
      case 'login':
        return await handleAdminLogin(req, res);
      case 'logout':
        return await handleAdminLogout(req, res);
      case 'change-password':
        return await handleAdminChangePassword(req, res);
      case 'overview':
        return await handleAdminOverview(req, res);
      case 'nuntio-test':
        return await handleAdminNuntioTest(req, res);
      case 'selcom-check':
        return await handleAdminSelcomCheck(req, res);
      case 'selcom-lookup':
        return await handleAdminSelcomLookup(req, res);
      case 'selcom-test-push':
        return await handleAdminSelcomTestPush(req, res);
      case 'till-sms':
        return await handleAdminTillSmsList(req, res);
      case 'till-sms/rotate-secret':
        return await handleAdminTillSmsRotateSecret(req, res);
      case 'till-sms/test':
        return await handleAdminTillSmsTest(req, res);
      case 'till-sms/ingest':
        return await handleAdminTillSmsIngest(req, res);
      case 'till-sms/claim':
        return await handleAdminTillSmsClaim(req, res);
      case 'till-sms/status':
        return await handleAdminTillSmsStatusUpdate(req, res);
      case 'neon-status':
        return await handleAdminNeonStatus(req, res);
      case 'neon-init':
        return await handleAdminNeonInit(req, res);
      case 'neon-import':
        return await handleAdminNeonImport(req, res);
      default:
        res.status(404).json({ error: `Admin endpoint haijapatikana (${route || 'empty'}).` });
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    res.status(500).json({
      error: detail ? `Hitilafu ya seva ya Admin (${detail}).` : 'Hitilafu ya seva ya Admin.',
    });
  }
}
