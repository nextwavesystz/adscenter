import type { IncomingMessage, ServerResponse } from 'http';
import {
  handleDbAdminActivate,
  handleDbAdminAudit,
  handleDbAdminClawback,
  handleDbAdminDeactivate,
  handleDbAdminDeleteMember,
  handleDbAdminOverview,
  handleDbAdminReassignSponsor,
  handleDbAdminReconcileCommission,
  handleDbAdminRepairBalance,
  handleDbAdminSetMode,
  handleDbAdminWithdrawalDecision,
  handleDbCheckReferral,
  handleDbClaimCommission,
  handleDbFirebaseExchange,
  handleDbHealth,
  handleDbLogin,
  handleDbMemberActivate,
  handleDbMemberBootstrap,
  handleDbMemberProfile,
  handleDbMemberWithdraw,
  handleDbModeGet,
  handleDbPublicPayouts,
  handleDbRegister,
  handleDbVideoReward,
} from '../_neonApi.js';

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

function getDbRoute(req: VercelRequest): string {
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
    return cleanRouteSegment(u.pathname.replace(/^\/api\/db\/?/, '').replace(/^index\/?/, ''));
  } catch {
    return '';
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const route = getDbRoute(req);
    switch (route) {
      case 'health':
        return await handleDbHealth(req, res);
      case 'mode':
        return await handleDbModeGet(req, res);
      case 'admin/set-mode':
        return await handleDbAdminSetMode(req, res);
      case 'public/payouts':
        return await handleDbPublicPayouts(req, res);
      case 'public/check-referral':
        return await handleDbCheckReferral(req, res);
      case 'auth/firebase-exchange':
        return await handleDbFirebaseExchange(req, res);
      case 'auth/register':
        return await handleDbRegister(req, res);
      case 'auth/login':
        return await handleDbLogin(req, res);
      case 'member/profile':
        return await handleDbMemberProfile(req, res);
      case 'member/bootstrap':
        return await handleDbMemberBootstrap(req, res);
      case 'member/video-reward':
        return await handleDbVideoReward(req, res);
      case 'member/claim-commission':
        return await handleDbClaimCommission(req, res);
      case 'member/withdraw':
        return await handleDbMemberWithdraw(req, res);
      case 'member/activate':
        return await handleDbMemberActivate(req, res);
      case 'admin/overview':
        return await handleDbAdminOverview(req, res);
      case 'admin/audit':
        return await handleDbAdminAudit(req, res);
      case 'admin/activate':
        return await handleDbAdminActivate(req, res);
      case 'admin/deactivate':
        return await handleDbAdminDeactivate(req, res);
      case 'admin/clawback':
        return await handleDbAdminClawback(req, res);
      case 'admin/delete-member':
        return await handleDbAdminDeleteMember(req, res);
      case 'admin/repair-balance':
        return await handleDbAdminRepairBalance(req, res);
      case 'admin/reconcile-commission':
        return await handleDbAdminReconcileCommission(req, res);
      case 'admin/withdrawal-decision':
        return await handleDbAdminWithdrawalDecision(req, res);
      case 'admin/reassign-sponsor':
        return await handleDbAdminReassignSponsor(req, res);
      default:
        res.status(404).json({ ok: false, error: `Database endpoint haijapatikana (${route || 'empty'}).` });
    }
  } catch (err) {
    const raw = err instanceof Error ? err.message : '';
    const detail = raw.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://***').slice(0, 180);
    res.status(500).json({
      ok: false,
      error: detail ? `Hitilafu ya seva ya Database (${detail}).` : 'Hitilafu ya seva ya Database.',
    });
  }
}
