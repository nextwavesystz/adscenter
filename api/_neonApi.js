import crypto from 'crypto';
import { getSqlClient, isNeonConfigured } from './_neonDb.js';
import { requireAdminAuthAsync } from './_adminAuth.js';
import { fetchSelcomOrderStatus, readJsonBody } from './_selcom.js';
import { listTillSmsRecordsAsync } from './_tillSms.js';
import {
  checkAuthRateLimit,
  hashMemberPassword,
  hashPhoneRefLock,
  requireMemberAuthAsync,
  signMemberToken,
  verifyFirebaseIdToken,
  verifyMemberPassword,
} from './_neonMemberAuth.js';

const PACKAGE_PRICES = {
  starter: 20000,
  pro: 30000,
  vip: 50000,
};

const PACKAGE_RANKS = {
  starter: 1,
  pro: 2,
  vip: 3,
};

const PACKAGE_COMMISSIONS = {
  starter: [12000, 3000, 2000],
  pro: [19000, 4000, 3000],
  vip: [35000, 5000, 4000],
};

function expectedWithdrawFee(netAmount) {
  if (netAmount < 50000) return 3000;
  if (netAmount < 100000) return 5000;
  if (netAmount < 250000) return 8000;
  if (netAmount < 500000) return 15000;
  if (netAmount < 1000000) return 25000;
  if (netAmount < 2500000) return 40000;
  if (netAmount < 5000000) return 70000;
  return 100000;
}

function normalizeUsername(raw) {
  const clean = String(raw || '').trim().toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '');
  return /^[a-z0-9_]{3,24}$/.test(clean) ? clean : '';
}

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (/^255[67]\d{8}$/.test(digits)) return digits;
  if (/^0[67]\d{8}$/.test(digits)) return `255${digits.slice(1)}`;
  if (/^[67]\d{8}$/.test(digits)) return `255${digits}`;
  return '';
}

function normalizePkg(raw) {
  return raw === 'vip' ? 'vip' : raw === 'pro' ? 'pro' : 'starter';
}

function maskPhone(msisdn) {
  const p = normalizePhone(msisdn);
  if (!p) return '+255 7**...***';
  return `+255 ${p.slice(3, 6)}...${p.slice(-3)}`;
}

function safeIso(val) {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  const ms = Date.parse(String(val));
  return Number.isNaN(ms) ? new Date().toISOString() : new Date(ms).toISOString();
}

function sanitizeUserRow(r) {
  const profit = Math.max(0, Number(r.profit ?? 0));
  const rawBalance = Math.max(0, Number(r.balance ?? 0));
  return {
    uid: String(r.uid),
    username: String(r.username),
    email: r.email ? String(r.email) : undefined,
    fullName: String(r.full_name),
    phone: String(r.phone),
    packageId: normalizePkg(r.package_id),
    activationStatus: String(r.activation_status || 'unpaid'),
    lastOrderId: r.last_order_id ? String(r.last_order_id) : undefined,
    invitedByCode: r.invited_by_code ? String(r.invited_by_code) : undefined,
    commissionEarned: Math.max(0, Number(r.commission_earned ?? 0)),
    lastClaimedCommissionId: r.last_claimed_commission_id
      ? String(r.last_claimed_commission_id)
      : undefined,
    profit,
    balance: Math.min(rawBalance, profit),
    watchedIds: Array.isArray(r.watched_ids)
      ? r.watched_ids.filter((id) => Number.isInteger(Number(id))).map(Number)
      : [],
    videoWithdrawAllowed: Boolean(r.video_withdraw_allowed),
    activatedAt: r.activated_at ? safeIso(r.activated_at) : undefined,
    createdAt: safeIso(r.created_at),
    updatedAt: safeIso(r.updated_at),
  };
}

function sanitizeCommissionRow(r) {
  return {
    id: String(r.id),
    recipientUid: String(r.recipient_uid),
    buyerUid: String(r.buyer_uid),
    buyerUsername: String(r.buyer_username),
    packageId: normalizePkg(r.package_id),
    level: Number(r.level) === 2 ? 2 : Number(r.level) === 3 ? 3 : 1,
    amount: Math.max(0, Number(r.amount ?? 0)),
    orderId: String(r.order_id || ''),
    status: r.status === 'claimed' ? 'claimed' : 'earned',
    createdAt: safeIso(r.created_at),
    claimedAt: r.claimed_at ? safeIso(r.claimed_at) : undefined,
  };
}

function sanitizeWithdrawalRow(r) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    amount: Math.max(0, Number(r.amount ?? 0)),
    fee: r.fee === null || r.fee === undefined ? undefined : Number(r.fee),
    netAmount: r.net_amount === null || r.net_amount === undefined ? undefined : Number(r.net_amount),
    payoutSource: r.payout_source === 'video_special' ? 'video_special' : 'referral',
    phone: String(r.phone),
    status:
      r.status === 'approved'
        ? 'approved'
        : r.status === 'cancelled'
          ? 'cancelled'
          : 'pending',
    createdAt: safeIso(r.created_at),
  };
}

function ensureDb(res) {
  if (!isNeonConfigured()) {
    res.status(503).json({ ok: false, error: 'DATABASE_URL haijawekwa kwenye seva.' });
    return null;
  }
  return getSqlClient();
}

function sanitizeErr(err) {
  const raw = err instanceof Error ? err.message : String(err ?? 'Hitilafu ya seva');
  return raw.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://***').slice(0, 200);
}

async function resolveUplines(sql, invitedByCode, selfUid) {
  let u1 = null;
  let u2 = null;
  let u3 = null;
  let nextCode = invitedByCode || null;
  const seen = new Set([selfUid]);

  for (let i = 0; i < 3; i += 1) {
    if (!nextCode) break;
    const rows = await sql.query(
      `SELECT code, owner_uid, parent_code FROM referrals WHERE code = $1 LIMIT 1`,
      [nextCode],
    );
    const ref = rows[0];
    if (!ref) break;
    const ownerUid = String(ref.owner_uid);
    if (!seen.has(ownerUid)) {
      seen.add(ownerUid);
      if (i === 0) u1 = ownerUid;
      else if (i === 1) u2 = ownerUid;
      else if (i === 2) u3 = ownerUid;
    }
    nextCode = ref.parent_code ? String(ref.parent_code) : null;
  }
  return { u1, u2, u3 };
}

async function issueUplineCommissions(sql, buyer, targetPkg, orderId) {
  const amounts = PACKAGE_COMMISSIONS[targetPkg];
  const created = [];
  let nextCode = buyer.invited_by_code ? String(buyer.invited_by_code) : null;
  const seen = new Set([String(buyer.uid)]);

  for (let idx = 0; idx < 3; idx += 1) {
    if (!nextCode) break;
    const refRows = await sql.query(
      `SELECT owner_uid, parent_code FROM referrals WHERE code = $1 LIMIT 1`,
      [nextCode],
    );
    const ref = refRows[0];
    if (!ref) break;
    const recipientUid = String(ref.owner_uid);
    const level = idx + 1;

    if (recipientUid && !seen.has(recipientUid)) {
      seen.add(recipientUid);
      const commId = `${buyer.uid}_${targetPkg}_L${level}`;
      const inserted = await sql.query(
        `INSERT INTO commissions (
           id, recipient_uid, buyer_uid, buyer_username, package_id, level, amount, order_id, status, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'earned',NOW())
         ON CONFLICT (id) DO NOTHING
         RETURNING *`,
        [
          commId,
          recipientUid,
          buyer.uid,
          buyer.username,
          targetPkg,
          level,
          amounts[idx],
          orderId,
        ],
      );
      if (inserted[0]) created.push(sanitizeCommissionRow(inserted[0]));
    }
    nextCode = ref.parent_code ? String(ref.parent_code) : null;
  }
  return created;
}

async function clawbackBuyerCommissions(sql, buyerUid) {
  const commRows = await sql.query(
    `SELECT * FROM commissions WHERE buyer_uid = $1`,
    [buyerUid],
  );
  let totalClawedBack = 0;
  for (const c of commRows) {
    if (c.status === 'claimed') {
      const amount = Math.max(0, Number(c.amount ?? 0));
      if (amount > 0) {
        totalClawedBack += amount;
        await sql.query(
          `UPDATE users
           SET commission_earned = GREATEST(0, commission_earned - $2),
               profit = GREATEST(0, profit - $2),
               balance = LEAST(GREATEST(0, balance - $2), GREATEST(0, profit - $2)),
               updated_at = NOW()
           WHERE uid = $1`,
          [c.recipient_uid, amount],
        );
      }
    }
    await sql.query(`DELETE FROM commissions WHERE id = $1`, [c.id]);
  }
  return { count: commRows.length, totalClawedBack };
}

// ============================================================
// HEALTH & PUBLIC ENDPOINTS
// ============================================================
export async function handleDbHealth(req, res) {
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const tables = [
      'users',
      'referrals',
      'team_members',
      'commissions',
      'withdrawals',
      'public_payouts',
      'phone_ref_locks',
      'used_orders',
    ];
    const [existingRows, authColsRows, adminSession] = await Promise.all([
      sql.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
        [tables],
      ),
      sql.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users'
           AND column_name IN ('password_salt', 'password_hash', 'activated_at')`,
      ),
      requireAdminAuthAsync(req).catch(() => null),
    ]);
    const existingSet = new Set(existingRows.map((r) => String(r.table_name)));
    const initialized = tables.every((t) => existingSet.has(t));
    const colSet = new Set(authColsRows.map((r) => String(r.column_name)));
    const schemaReady =
      initialized &&
      colSet.has('password_salt') &&
      colSet.has('password_hash') &&
      colSet.has('activated_at');

    const payload = { ok: true, connected: true, initialized, schemaReady };
    if (adminSession) {
      const counts = {};
      for (const t of tables) {
        if (!existingSet.has(t)) {
          counts[t] = 0;
          continue;
        }
        const rows = await sql.query(`SELECT COUNT(*)::int AS cnt FROM ${t}`);
        counts[t] = Number(rows[0]?.cnt ?? 0);
      }
      payload.counts = counts;
    }
    res.status(200).json(payload);
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbModeGet(_req, res) {
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const rows = await sql.query(
      `SELECT value_json, updated_at FROM app_kv WHERE key = 'db_backend_mode' LIMIT 1`,
    );
    const rawMode = rows[0]?.value_json?.mode;
    const mode = rawMode === 'neon' ? 'neon' : 'firestore';
    res.status(200).json({
      ok: true,
      mode,
      updatedAt: rows[0]?.updated_at ? safeIso(rows[0].updated_at) : undefined,
    });
  } catch {
    res.status(200).json({ ok: true, mode: 'firestore' });
  }
}

export async function handleDbAdminSetMode(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ ok: false, error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const nextMode = body?.mode === 'neon' ? 'neon' : 'firestore';
    await sql.query(
      `INSERT INTO app_kv (key, value_json, updated_at)
       VALUES ('db_backend_mode', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET
         value_json = EXCLUDED.value_json,
         updated_at = NOW()`,
      [JSON.stringify({ mode: nextMode })],
    );
    res.status(200).json({ ok: true, mode: nextMode });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbPublicPayouts(_req, res) {
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const rows = await sql.query(
      `SELECT id, member_name, masked_phone, amount, created_at
       FROM public_payouts
       WHERE amount > 0
       ORDER BY created_at DESC
       LIMIT 20`,
    );
    res.status(200).json({
      ok: true,
      payouts: rows.map((r) => ({
        id: String(r.id),
        memberName: String(r.member_name),
        maskedPhone: String(r.masked_phone),
        amount: Number(r.amount),
        createdAt: safeIso(r.created_at),
      })),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbCheckReferral(req, res) {
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const code = normalizeUsername(url.searchParams.get('code') || '');
    if (!code) {
      res.status(200).json({ ok: true, exists: false });
      return;
    }
    const rows = await sql.query(
      `SELECT code, owner_username FROM referrals WHERE code = $1 LIMIT 1`,
      [code],
    );
    if (!rows[0]) {
      res.status(200).json({ ok: true, exists: false });
      return;
    }
    res.status(200).json({
      ok: true,
      exists: true,
      ownerUsername: String(rows[0].owner_username),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

// ============================================================
// AUTH ENDPOINTS
// ============================================================
export async function handleDbFirebaseExchange(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (!checkAuthRateLimit(req, 'fb_exchange', 30, 60_000)) {
    res.status(429).json({ error: 'Majaribio mengi sana. Subiri kidogo.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const idToken = typeof body?.idToken === 'string' ? body.idToken.trim() : '';
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: 'Token ya Firebase si sahihi au imeisha muda.' });
      return;
    }
    const rows = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [verified.uid]);
    if (!rows[0]) {
      res.status(404).json({ ok: false, error: 'Akaunti haikupatikana kwenye Neon bado.' });
      return;
    }
    const profile = sanitizeUserRow(rows[0]);
    const token = signMemberToken(profile.uid, profile.username);
    res.status(200).json({ ok: true, token, profile });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbRegister(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (!checkAuthRateLimit(req, 'register', 10, 60_000)) {
    res.status(429).json({ error: 'Majaribio mengi sana ya usajili. Subiri kidogo.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const username = normalizeUsername(body?.username);
    const fullName = String(body?.fullName || '').trim().slice(0, 80);
    const phone = normalizePhone(body?.phone);
    const emailRaw = String(body?.email || '').trim().toLowerCase().slice(0, 120);
    const email = emailRaw.includes('@') ? emailRaw : `${username}@adscentertz.site`;
    const password = String(body?.password || '');
    const packageId = normalizePkg(body?.packageId);
    const requestedSponsor = normalizeUsername(body?.invitedByCode || '');

    if (!username) {
      res.status(400).json({ ok: false, error: 'Username inapaswa kuwa herufi 3–24 bila nafasi.' });
      return;
    }
    if (fullName.length < 2) {
      res.status(400).json({ ok: false, error: 'Andika jina kamili sahihi.' });
      return;
    }
    if (!phone) {
      res.status(400).json({ ok: false, error: 'Weka namba sahihi ya simu ya Tanzania.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ ok: false, error: 'Nenosiri linapaswa kuwa na herufi 6 hadi 128.' });
      return;
    }

    // Check username uniqueness
    const dupUser = await sql.query(`SELECT uid FROM referrals WHERE code = $1 LIMIT 1`, [username]);
    if (dupUser[0]) {
      res.status(409).json({ ok: false, error: `Username "@${username}" tayari imechukuliwa.` });
      return;
    }

    // Check phone uniqueness via SHA-256 lock
    const lockId = hashPhoneRefLock(phone);
    const existingLock = await sql.query(
      `SELECT id, sponsor_code, owner_username FROM phone_ref_locks WHERE id = $1 LIMIT 1`,
      [lockId],
    );
    if (existingLock[0]?.owner_username) {
      res.status(409).json({
        ok: false,
        error: `Namba hii tayari imesajiliwa na akaunti "@${existingLock[0].owner_username}". Tafadhali ingia (Login).`,
        existingUsername: String(existingLock[0].owner_username),
      });
      return;
    }

    let invitedByCode = null;
    if (existingLock[0]?.sponsor_code && existingLock[0].sponsor_code !== '__none__') {
      invitedByCode = String(existingLock[0].sponsor_code);
    } else if (requestedSponsor && requestedSponsor !== username) {
      const spRows = await sql.query(`SELECT code FROM referrals WHERE code = $1 LIMIT 1`, [
        requestedSponsor,
      ]);
      if (spRows[0]) invitedByCode = String(spRows[0].code);
    }

    const uid = `neon_${crypto.randomBytes(12).toString('hex')}`;
    const { salt, hash } = hashMemberPassword(password);

    let userCreated = false;
    try {
      await sql.query(
        `INSERT INTO users (
           uid, username, email, full_name, phone, package_id, activation_status,
           invited_by_code, commission_earned, profit, balance, watched_ids,
           video_withdraw_allowed, password_salt, password_hash, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,'unpaid',$7,0,0,0,'{}',FALSE,$8,$9,NOW(),NOW())`,
        [uid, username, email, fullName, phone, packageId, invitedByCode, salt, hash],
      );
      userCreated = true;

      await sql.query(
        `INSERT INTO referrals (code, owner_uid, owner_username, parent_code, created_at)
         VALUES ($1,$2,$3,$4,NOW())`,
        [username, uid, username, invitedByCode],
      );

      const { u1, u2, u3 } = await resolveUplines(sql, invitedByCode, uid);
      await sql.query(
        `INSERT INTO team_members (
           uid, username, full_name, phone, email, package_id, activation_status,
           invited_by_code, upline1_uid, upline2_uid, upline3_uid, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,'unpaid',$7,$8,$9,$10,NOW(),NOW())`,
        [uid, username, fullName, phone, email, packageId, invitedByCode, u1, u2, u3],
      );

      await sql.query(
        `INSERT INTO phone_ref_locks (id, sponsor_code, owner_username, locked_at, updated_at)
         VALUES ($1,$2,$3,NOW(),NOW())
         ON CONFLICT (id) DO UPDATE SET
           owner_username = EXCLUDED.owner_username,
           updated_at = NOW()`,
        [lockId, invitedByCode || '__none__', username],
      );
    } catch (insertErr) {
      if (userCreated) {
        await sql.query(`DELETE FROM users WHERE uid = $1`, [uid]).catch(() => undefined);
      }
      throw insertErr;
    }

    const userRows = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [uid]);
    const profile = sanitizeUserRow(userRows[0]);
    const token = signMemberToken(profile.uid, profile.username);
    res.status(201).json({ ok: true, token, profile });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbLogin(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (!checkAuthRateLimit(req, 'login', 15, 60_000)) {
    res.status(429).json({ error: 'Majaribio mengi sana ya kuingia. Subiri dakika 1.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const identifier = String(body?.identifier || body?.username || '').trim();
    const password = String(body?.password || '');
    if (!identifier || !password || password.length > 128) {
      res.status(400).json({ ok: false, error: 'Weka username/namba na nenosiri sahihi.' });
      return;
    }

    const asUsername = normalizeUsername(identifier);
    const asPhone = normalizePhone(identifier);
    let rows = [];
    if (asUsername) {
      rows = await sql.query(`SELECT * FROM users WHERE username = $1 LIMIT 1`, [asUsername]);
    }
    if (!rows[0] && asPhone) {
      rows = await sql.query(`SELECT * FROM users WHERE phone = $1 LIMIT 1`, [asPhone]);
    }

    const user = rows[0];
    if (!user || !user.password_salt || !user.password_hash) {
      res.status(401).json({
        ok: false,
        error: 'Taarifa za kuingia au nenosiri si sahihi.',
      });
      return;
    }
    if (!verifyMemberPassword(password, user.password_salt, user.password_hash)) {
      res.status(401).json({ ok: false, error: 'Taarifa za kuingia au nenosiri si sahihi.' });
      return;
    }

    const profile = sanitizeUserRow(user);
    const token = signMemberToken(profile.uid, profile.username);
    res.status(200).json({ ok: true, token, profile });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

// ============================================================
// MEMBER ENDPOINTS (STRICT OWNERSHIP)
// ============================================================
export async function handleDbMemberProfile(req, res) {
  const session = await requireMemberAuthAsync(req);
  if (!session) {
    res.status(401).json({ ok: false, error: 'Tafadhali ingia kwanza.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;

  if (req.method === 'GET') {
    try {
      const userRows = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [session.uid]);
      if (!userRows[0]) {
        res.status(404).json({ ok: false, error: 'Akaunti haikupatikana.' });
        return;
      }
      const [commRows, wdRows, teamRows] = await Promise.all([
        sql.query(
          `SELECT * FROM commissions WHERE recipient_uid = $1 ORDER BY created_at DESC LIMIT 500`,
          [session.uid],
        ),
        sql.query(
          `SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`,
          [session.uid],
        ),
        sql.query(
          `SELECT uid, username, full_name, phone, email, package_id, activation_status,
                  invited_by_code, upline1_uid, upline2_uid, upline3_uid, created_at, updated_at
           FROM team_members
           WHERE upline1_uid = $1 OR upline2_uid = $1 OR upline3_uid = $1
           ORDER BY created_at DESC
           LIMIT 2000`,
          [session.uid],
        ),
      ]);

      const commSummary = {
        earned: Math.max(0, Number(userRows[0].commission_earned ?? 0)),
        approvedWd: wdRows
          .filter((w) => w.status === 'approved' && w.payout_source !== 'video_special')
          .reduce((sum, w) => sum + Math.max(0, Number(w.amount ?? 0)), 0),
        pendingWd: wdRows
          .filter((w) => w.status === 'pending' && w.payout_source !== 'video_special')
          .reduce((sum, w) => sum + Math.max(0, Number(w.amount ?? 0)), 0),
      };
      const referralBalance = Math.max(
        0,
        commSummary.earned - commSummary.approvedWd - commSummary.pendingWd,
      );
      const videoProfit = Math.max(
        0,
        Math.max(0, Number(userRows[0].profit ?? 0)) - commSummary.earned,
      );

      res.status(200).json({
        ok: true,
        profile: sanitizeUserRow(userRows[0]),
        wallet: {
          videoProfit,
          referralEarned: commSummary.earned,
          approvedReferralWithdrawals: commSummary.approvedWd,
          pendingReferralWithdrawals: commSummary.pendingWd,
          referralBalance,
        },
        commissions: commRows.map(sanitizeCommissionRow),
        withdrawals: wdRows.map(sanitizeWithdrawalRow),
        teamMembers: teamRows.map((t) => ({
          uid: String(t.uid),
          username: String(t.username),
          fullName: String(t.full_name),
          phone: String(t.phone),
          email: String(t.email),
          packageId: normalizePkg(t.package_id),
          activationStatus: String(t.activation_status),
          level:
            t.upline1_uid === session.uid ? 1 : t.upline2_uid === session.uid ? 2 : 3,
          invitedByCode: t.invited_by_code ? String(t.invited_by_code) : undefined,
          createdAt: safeIso(t.created_at),
          updatedAt: safeIso(t.updated_at),
        })),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: sanitizeErr(err) });
    }
    return;
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const userRows = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [session.uid]);
      const current = userRows[0];
      if (!current) {
        res.status(404).json({ ok: false, error: 'Akaunti haikupatikana.' });
        return;
      }
      const nextName =
        typeof body?.fullName === 'string' && body.fullName.trim().length >= 2
          ? body.fullName.trim().slice(0, 80)
          : current.full_name;
      const nextPhone =
        typeof body?.phone === 'string' && normalizePhone(body.phone)
          ? normalizePhone(body.phone)
          : current.phone;
      const nextPkg =
        current.activation_status !== 'active' && typeof body?.packageId === 'string'
          ? normalizePkg(body.packageId)
          : current.package_id;

      const updated = await sql.query(
        `UPDATE users
         SET full_name = $2, phone = $3, package_id = $4, updated_at = NOW()
         WHERE uid = $1
         RETURNING *`,
        [session.uid, nextName, nextPhone, nextPkg],
      );
      await sql.query(
        `UPDATE team_members
         SET full_name = $2, phone = $3, package_id = $4, updated_at = NOW()
         WHERE uid = $1`,
        [session.uid, nextName, nextPhone, nextPkg],
      );
      res.status(200).json({ ok: true, profile: sanitizeUserRow(updated[0]) });
    } catch (err) {
      res.status(500).json({ ok: false, error: sanitizeErr(err) });
    }
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}

export async function handleDbVideoReward(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const session = await requireMemberAuthAsync(req);
  if (!session) {
    res.status(401).json({ ok: false, error: 'Tafadhali ingia kwanza.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const videoId = Number(body?.videoId);
    const amount = Math.min(8000, Math.max(0, Math.round(Number(body?.amount ?? 0))));
    if (!Number.isInteger(videoId) || videoId <= 0 || amount <= 0) {
      res.status(400).json({ ok: false, error: 'Taarifa za video si sahihi.' });
      return;
    }

    const updated = await sql.query(
      `UPDATE users
       SET watched_ids = array_append(watched_ids, $2::int),
           profit = profit + $3,
           balance = LEAST(balance + $3, profit + $3),
           updated_at = NOW()
       WHERE uid = $1
         AND NOT ($2::int = ANY(watched_ids))
         AND COALESCE(array_length(watched_ids, 1), 0) < 100
       RETURNING *`,
      [session.uid, videoId, amount],
    );

    if (!updated[0]) {
      const cur = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [session.uid]);
      if (!cur[0]) {
        res.status(404).json({ ok: false, error: 'Akaunti haikupatikana.' });
        return;
      }
      res.status(200).json({ ok: true, alreadyWatched: true, profile: sanitizeUserRow(cur[0]) });
      return;
    }
    res.status(200).json({ ok: true, alreadyWatched: false, profile: sanitizeUserRow(updated[0]) });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbClaimCommission(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const session = await requireMemberAuthAsync(req);
  if (!session) {
    res.status(401).json({ ok: false, error: 'Tafadhali ingia kwanza.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const commissionId = String(body?.commissionId || '').trim().slice(0, 160);
    if (!commissionId) {
      res.status(400).json({ ok: false, error: 'commissionId inahitajika.' });
      return;
    }

    const claimed = await sql.query(
      `UPDATE commissions
       SET status = 'claimed', claimed_at = NOW()
       WHERE id = $1 AND recipient_uid = $2 AND status = 'earned'
       RETURNING *`,
      [commissionId, session.uid],
    );
    if (!claimed[0]) {
      res.status(409).json({ ok: false, error: 'Kamisheni hii haipatikani au tayari ilishachukuliwa.' });
      return;
    }

    const amount = Math.max(0, Number(claimed[0].amount ?? 0));
    let updated;
    try {
      updated = await sql.query(
        `UPDATE users
         SET commission_earned = commission_earned + $2,
             profit = profit + $2,
             balance = LEAST(balance + $2, profit + $2),
             last_claimed_commission_id = $3,
             updated_at = NOW()
         WHERE uid = $1
         RETURNING *`,
        [session.uid, amount, commissionId],
      );
      if (!updated[0]) throw new Error('Akaunti haikupatikana.');
    } catch (creditErr) {
      await sql
        .query(`UPDATE commissions SET status = 'earned', claimed_at = NULL WHERE id = $1`, [
          commissionId,
        ])
        .catch(() => undefined);
      throw creditErr;
    }
    res.status(200).json({
      ok: true,
      commission: sanitizeCommissionRow(claimed[0]),
      profile: sanitizeUserRow(updated[0]),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbMemberWithdraw(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const session = await requireMemberAuthAsync(req);
  if (!session) {
    res.status(401).json({ ok: false, error: 'Tafadhali ingia kwanza.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const netAmount = Math.round(Number(body?.netAmount ?? 0));
    if (!Number.isFinite(netAmount) || netAmount < 20000) {
      res.status(400).json({ ok: false, error: 'Kiwango cha chini cha kutoa ni TSh 20,000/=' });
      return;
    }
    const fee = expectedWithdrawFee(netAmount);
    const totalAmount = netAmount + fee;

    // Atomic strict ledger guard: ONLY remaining referral commission (minus approved & pending) can ever be withdrawn.
    // Video profit is mathematically unreachable by this query even under concurrent requests.
    const deducted = await sql.query(
      `UPDATE users u
       SET balance = u.balance - $2, updated_at = NOW()
       WHERE u.uid = $1
         AND u.activation_status = 'active'
         AND u.balance >= $2
         AND (
           u.commission_earned - COALESCE((
             SELECT SUM(w.amount)
             FROM withdrawals w
             WHERE w.user_id = u.uid
               AND w.payout_source = 'referral'
               AND w.status IN ('approved', 'pending')
           ), 0)
         ) >= $2
       RETURNING *`,
      [session.uid, totalAmount],
    );
    if (!deducted[0]) {
      res.status(400).json({
        ok: false,
        error:
          'Salio la referral linaloweza kutoka halitoshi (fedha za video hazitoki) au akaunti yako bado haija-activate.',
      });
      return;
    }

    const wdId = `wd_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    let inserted;
    try {
      inserted = await sql.query(
        `INSERT INTO withdrawals (
           id, user_id, amount, fee, net_amount, payout_source, phone, status, created_at
         ) VALUES ($1,$2,$3,$4,$5,'referral',$6,'pending',NOW())
         RETURNING *`,
        [wdId, session.uid, totalAmount, fee, netAmount, deducted[0].phone],
      );
    } catch (wdErr) {
      await sql
        .query(
          `UPDATE users SET balance = LEAST(balance + $2, profit), updated_at = NOW() WHERE uid = $1`,
          [session.uid, totalAmount],
        )
        .catch(() => undefined);
      throw wdErr;
    }
    res.status(201).json({
      ok: true,
      withdrawal: sanitizeWithdrawalRow(inserted[0]),
      profile: sanitizeUserRow(deducted[0]),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbMemberActivate(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const session = await requireMemberAuthAsync(req);
  if (!session) {
    res.status(401).json({ ok: false, error: 'Tafadhali ingia kwanza.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const orderId = String(body?.orderId || '').trim().slice(0, 64);
    const targetPkg = normalizePkg(body?.packageId);
    if (!/^(AC[0-9]{10,16}[A-F0-9]{4,8}|TILL_AUTO_[A-Z0-9]{5,54})$/i.test(orderId)) {
      res.status(400).json({ ok: false, error: 'Oda hii si ya malipo rasmi yaliyothibitishwa.' });
      return;
    }

    const userRows = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [session.uid]);
    const current = userRows[0];
    if (!current) {
      res.status(404).json({ ok: false, error: 'Akaunti haikupatikana.' });
      return;
    }
    if (
      current.activation_status === 'active' &&
      PACKAGE_RANKS[targetPkg] <= PACKAGE_RANKS[normalizePkg(current.package_id)]
    ) {
      res.status(400).json({ ok: false, error: 'Akaunti tayari iko active kwenye kifurushi hiki.' });
      return;
    }

    // Server-side payment verification for BOTH Selcom AC... and Lipa Namba TILL_AUTO_...
    if (orderId.startsWith('AC')) {
      const selcomCheck = await fetchSelcomOrderStatus(orderId);
      const statusText = String(selcomCheck?.paymentStatus || selcomCheck?.status || '').toUpperCase();
      if (!selcomCheck?.ok || !['COMPLETED', 'PAID', 'SUCCESS'].includes(statusText)) {
        res.status(402).json({ ok: false, error: 'Malipo ya Selcom bado hayajakamilika.' });
        return;
      }
      const paidAmount = Number(selcomCheck?.amount ?? 0);
      if (paidAmount > 0 && paidAmount < PACKAGE_PRICES[targetPkg]) {
        res.status(402).json({ ok: false, error: 'Kiasi kilicholipwa hakitoshi kwa kifurushi hiki.' });
        return;
      }
    } else {
      const tillRecords = await listTillSmsRecordsAsync();
      const matchedTill = tillRecords.find(
        (r) =>
          !r?.isSimulation &&
          r?.parsed?.isIncomingPayment === true &&
          r?.status === 'claimed' &&
          String(r?.claimedOrderId || '').toUpperCase() === orderId.toUpperCase() &&
          String(r?.claimedByUsername || '').toLowerCase() === String(current.username).toLowerCase(),
      );
      if (!matchedTill) {
        res.status(402).json({
          ok: false,
          error: 'Malipo ya Lipa Namba bado hayajathibitishwa kwa akaunti hii.',
        });
        return;
      }
      const tillAmount = Number(matchedTill?.parsed?.amount ?? 0);
      if (!Number.isFinite(tillAmount) || tillAmount < PACKAGE_PRICES[targetPkg]) {
        res.status(402).json({
          ok: false,
          error: 'Kiasi cha malipo ya Lipa Namba hakitoshi kwa kifurushi hiki.',
        });
        return;
      }
    }

    // Atomic single-use order lock (1 payment = 1 account forever)
    const lockRows = await sql.query(
      `INSERT INTO used_orders (id, owner_uid, package_id, used_at)
       VALUES ($1,$2,$3,NOW())
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [orderId, session.uid, targetPkg],
    );
    if (!lockRows[0]) {
      res.status(409).json({
        ok: false,
        error: 'Muamala au oda hii tayari ilishatumika kuwasha akaunti nyingine.',
      });
      return;
    }

    let updated;
    try {
      updated = await sql.query(
        `UPDATE users
         SET activation_status = 'active',
             package_id = $2,
             last_order_id = $3,
             activated_at = COALESCE(activated_at, NOW()),
             updated_at = NOW()
         WHERE uid = $1
         RETURNING *`,
        [session.uid, targetPkg, orderId],
      );
      await sql.query(
        `UPDATE team_members
         SET activation_status = 'active', package_id = $2, updated_at = NOW()
         WHERE uid = $1`,
        [session.uid, targetPkg],
      );
    } catch (actErr) {
      await sql
        .query(`DELETE FROM used_orders WHERE id = $1 AND owner_uid = $2`, [orderId, session.uid])
        .catch(() => undefined);
      throw actErr;
    }

    const createdCommissions = await issueUplineCommissions(sql, updated[0], targetPkg, orderId);
    res.status(200).json({
      ok: true,
      profile: sanitizeUserRow(updated[0]),
      commissionsCreated: createdCommissions,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

// ============================================================
// ADMIN ENDPOINTS (REQUIRES VERIFIED ADMIN TOKEN)
// ============================================================
export async function handleDbAdminOverview(req, res) {
  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ ok: false, error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const [usersRows, commRows, wdRows, pubRows] = await Promise.all([
      sql.query(`SELECT * FROM users ORDER BY created_at DESC LIMIT 5000`),
      sql.query(`SELECT * FROM commissions ORDER BY created_at DESC LIMIT 5000`),
      sql.query(`SELECT * FROM withdrawals ORDER BY created_at DESC LIMIT 3000`),
      sql.query(`SELECT * FROM public_payouts ORDER BY created_at DESC LIMIT 100`),
    ]);
    res.status(200).json({
      ok: true,
      members: usersRows.map(sanitizeUserRow),
      commissions: commRows.map(sanitizeCommissionRow),
      withdrawals: wdRows.map(sanitizeWithdrawalRow),
      publicPayouts: pubRows.map((r) => ({
        id: String(r.id),
        memberName: String(r.member_name),
        maskedPhone: String(r.masked_phone),
        amount: Number(r.amount),
        createdAt: safeIso(r.created_at),
      })),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbAdminActivate(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ ok: false, error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const uid = String(body?.uid || '').trim();
    const targetPkg = normalizePkg(body?.packageId);
    const overrideOrderId = String(body?.orderId || '').trim().slice(0, 64);

    const rows = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [uid]);
    const current = rows[0];
    if (!current) {
      res.status(404).json({ ok: false, error: 'Mwanachama hakupatikana.' });
      return;
    }

    const isAlreadyActive = current.activation_status === 'active';
    const isDowngrade =
      isAlreadyActive && PACKAGE_RANKS[targetPkg] < PACKAGE_RANKS[normalizePkg(current.package_id)];
    const orderId =
      overrideOrderId ||
      (isAlreadyActive && !isDowngrade
        ? `ADMIN_UPG_${Date.now().toString().slice(-8)}`
        : current.last_order_id || `ADMIN_${Date.now().toString().slice(-8)}`);

    if (!isDowngrade) {
      const existingOrder = await sql.query(
        `SELECT owner_uid FROM used_orders WHERE id = $1 LIMIT 1`,
        [orderId],
      );
      if (existingOrder[0] && String(existingOrder[0].owner_uid) !== uid) {
        res.status(409).json({
          ok: false,
          error: `Oda "${orderId}" tayari ilishatumika kuwasha akaunti nyingine!`,
        });
        return;
      }
      await sql.query(
        `INSERT INTO used_orders (id, owner_uid, package_id, used_at)
         VALUES ($1,$2,$3,NOW())
         ON CONFLICT (id) DO NOTHING`,
        [orderId, uid, targetPkg],
      );
    }

    const updated = await sql.query(
      `UPDATE users
       SET activation_status = 'active',
           package_id = $2,
           last_order_id = $3,
           activated_at = CASE WHEN $4::boolean THEN activated_at ELSE NOW() END,
           updated_at = NOW()
       WHERE uid = $1
       RETURNING *`,
      [uid, targetPkg, orderId, isAlreadyActive],
    );
    await sql.query(
      `UPDATE team_members
       SET activation_status = 'active', package_id = $2, updated_at = NOW()
       WHERE uid = $1`,
      [uid, targetPkg],
    );

    const createdCommissions = isDowngrade
      ? []
      : await issueUplineCommissions(sql, updated[0], targetPkg, orderId);

    res.status(200).json({
      ok: true,
      member: sanitizeUserRow(updated[0]),
      commissionsCreated: createdCommissions,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbAdminDeactivate(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ ok: false, error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const uid = String(body?.uid || '').trim();
    const clawback = await clawbackBuyerCommissions(sql, uid);
    const updated = await sql.query(
      `UPDATE users
       SET activation_status = 'unpaid', updated_at = NOW()
       WHERE uid = $1
       RETURNING *`,
      [uid],
    );
    if (!updated[0]) {
      res.status(404).json({ ok: false, error: 'Mwanachama hakupatikana.' });
      return;
    }
    await sql.query(
      `UPDATE team_members SET activation_status = 'unpaid', updated_at = NOW() WHERE uid = $1`,
      [uid],
    );
    res.status(200).json({
      ok: true,
      member: sanitizeUserRow(updated[0]),
      clawback,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbAdminClawback(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ ok: false, error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const uid = String(body?.uid || '').trim();
    const clawback = await clawbackBuyerCommissions(sql, uid);
    res.status(200).json({ ok: true, clawback });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbAdminDeleteMember(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ ok: false, error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const rootUid = String(body?.uid || '').trim();
    const includeSubtree = body?.includeSubtree === true;

    const rootRows = await sql.query(`SELECT uid, username FROM users WHERE uid = $1 LIMIT 1`, [
      rootUid,
    ]);
    if (!rootRows[0]) {
      res.status(404).json({ ok: false, error: 'Mwanachama hakupatikana.' });
      return;
    }

    const toDeleteUids = [String(rootRows[0].uid)];
    if (includeSubtree) {
      const queue = [String(rootRows[0].username)];
      const visitedCodes = new Set(queue);
      while (queue.length > 0 && toDeleteUids.length < 500) {
        const code = queue.shift();
        const children = await sql.query(
          `SELECT uid, username FROM users WHERE invited_by_code = $1`,
          [code],
        );
        for (const ch of children) {
          if (!toDeleteUids.includes(String(ch.uid))) {
            toDeleteUids.push(String(ch.uid));
          }
          if (!visitedCodes.has(String(ch.username))) {
            visitedCodes.add(String(ch.username));
            queue.push(String(ch.username));
          }
        }
      }
    }

    let totalClawbackCount = 0;
    let totalClawbackAmount = 0;
    for (const targetUid of toDeleteUids) {
      const cb = await clawbackBuyerCommissions(sql, targetUid);
      totalClawbackCount += cb.count;
      totalClawbackAmount += cb.totalClawedBack;
    }
    for (const targetUid of toDeleteUids) {
      await sql.query(`DELETE FROM used_orders WHERE owner_uid = $1`, [targetUid]);
      await sql.query(`DELETE FROM users WHERE uid = $1`, [targetUid]);
    }

    res.status(200).json({
      ok: true,
      deletedCount: toDeleteUids.length,
      deletedUids: toDeleteUids,
      clawback: { count: totalClawbackCount, totalClawedBack: totalClawbackAmount },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbAdminRepairBalance(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ ok: false, error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const uid = String(body?.uid || '').trim();
    const updated = await sql.query(
      `UPDATE users
       SET balance = LEAST(balance, profit), updated_at = NOW()
       WHERE uid = $1
       RETURNING *`,
      [uid],
    );
    if (!updated[0]) {
      res.status(404).json({ ok: false, error: 'Mwanachama hakupatikana.' });
      return;
    }
    res.status(200).json({ ok: true, member: sanitizeUserRow(updated[0]) });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbAdminWithdrawalDecision(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ ok: false, error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const withdrawalId = String(body?.withdrawalId || '').trim();
    const decision = body?.decision === 'cancelled' ? 'cancelled' : 'approved';

    let updated;
    if (decision === 'approved') {
      // Strictly re-verify remaining referral commission BEFORE approving so paid total can never exceed commission_earned
      updated = await sql.query(
        `UPDATE withdrawals w
         SET status = 'approved'
         WHERE w.id = $1
           AND w.status = 'pending'
           AND (
             w.payout_source = 'video_special'
             OR EXISTS (
               SELECT 1 FROM users u
               WHERE u.uid = w.user_id
                 AND (
                   u.commission_earned - COALESCE((
                     SELECT SUM(w2.amount)
                     FROM withdrawals w2
                     WHERE w2.user_id = w.user_id
                       AND w2.payout_source = 'referral'
                       AND w2.status = 'approved'
                   ), 0)
                 ) >= w.amount
             )
           )
         RETURNING *`,
        [withdrawalId],
      );
    } else {
      updated = await sql.query(
        `UPDATE withdrawals
         SET status = 'cancelled'
         WHERE id = $1 AND status = 'pending'
         RETURNING *`,
        [withdrawalId],
      );
    }
    const wd = updated[0];
    if (!wd) {
      res.status(409).json({
        ok: false,
        error:
          decision === 'approved'
            ? 'Ombi hili haliwezi kulipwa: haliko pending au linazidi salio la referral lililobaki.'
            : 'Ombi hili haliko pending tena au halikupatikana.',
      });
      return;
    }

    if (decision === 'cancelled') {
      await sql.query(
        `UPDATE users
         SET balance = LEAST(balance + $2, profit), updated_at = NOW()
         WHERE uid = $1`,
        [wd.user_id, Number(wd.amount)],
      );
    } else {
      const userRows = await sql.query(`SELECT full_name, phone FROM users WHERE uid = $1 LIMIT 1`, [
        wd.user_id,
      ]);
      const memberName = userRows[0]?.full_name || 'Mwanachama';
      const masked = maskPhone(userRows[0]?.phone || wd.phone);
      const pubAmount = Number(wd.net_amount ?? wd.amount ?? 0);
      if (pubAmount > 0) {
        await sql.query(
          `INSERT INTO public_payouts (id, member_name, masked_phone, amount, created_at)
           VALUES ($1,$2,$3,$4,NOW())
           ON CONFLICT (id) DO NOTHING`,
          [wd.id, memberName, masked, pubAmount],
        );
      }
    }

    res.status(200).json({ ok: true, withdrawal: sanitizeWithdrawalRow(wd) });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbAdminReassignSponsor(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ ok: false, error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const body = await readJsonBody(req);
    const uid = String(body?.uid || '').trim();
    const rawCode = body?.sponsorCode ? normalizeUsername(body.sponsorCode) : '';
    const sponsorCode = rawCode || null;

    const userRows = await sql.query(`SELECT uid, username FROM users WHERE uid = $1 LIMIT 1`, [uid]);
    const user = userRows[0];
    if (!user) {
      res.status(404).json({ ok: false, error: 'Mwanachama hakupatikana.' });
      return;
    }
    if (sponsorCode) {
      if (sponsorCode === String(user.username)) {
        res.status(400).json({ ok: false, error: 'Mwanachama hawezi kujialika mwenyewe.' });
        return;
      }
      const spRows = await sql.query(`SELECT code, parent_code FROM referrals WHERE code = $1 LIMIT 1`, [
        sponsorCode,
      ]);
      if (!spRows[0]) {
        res.status(404).json({ ok: false, error: `Mwalikaji "@${sponsorCode}" hakupatikana.` });
        return;
      }
      // Prevent circular referral chains
      let cursor = spRows[0].parent_code ? String(spRows[0].parent_code) : null;
      const seenChain = new Set([sponsorCode]);
      for (let hop = 0; hop < 25 && cursor; hop += 1) {
        if (cursor === String(user.username)) {
          res.status(400).json({
            ok: false,
            error: 'Haiwezekani: mwalikaji huyu tayari yuko chini ya mwanachama huyu (mzunguko).',
          });
          return;
        }
        if (seenChain.has(cursor)) break;
        seenChain.add(cursor);
        const nextRow = await sql.query(
          `SELECT parent_code FROM referrals WHERE code = $1 LIMIT 1`,
          [cursor],
        );
        cursor = nextRow[0]?.parent_code ? String(nextRow[0].parent_code) : null;
      }
    }

    const updated = await sql.query(
      `UPDATE users SET invited_by_code = $2, updated_at = NOW() WHERE uid = $1 RETURNING *`,
      [uid, sponsorCode],
    );
    await sql.query(
      `UPDATE referrals SET parent_code = $2 WHERE code = $1`,
      [user.username, sponsorCode],
    );
    const { u1, u2, u3 } = await resolveUplines(sql, sponsorCode, uid);
    await sql.query(
      `UPDATE team_members
       SET invited_by_code = $2, upline1_uid = $3, upline2_uid = $4, upline3_uid = $5, updated_at = NOW()
       WHERE uid = $1`,
      [uid, sponsorCode, u1, u2, u3],
    );

    res.status(200).json({ ok: true, member: sanitizeUserRow(updated[0]) });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}
