import crypto from 'crypto';
import { getSqlClient, isNeonConfigured } from './_neonDb.js';
import { requireAdminAuthAsync } from './_adminAuth.js';
import {
  fetchSelcomOrderStatus,
  getSelcomCredentials,
  readJsonBody,
  updateSelcomOrderStatusAsync,
} from './_selcom.js';
import { getEffectiveParsed, isPushChannelSmsText, listTillSmsRecordsAsync } from './_tillSms.js';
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
      // Strict anti-double-pay & upgrade-delta rule: total commissions for (recipient, buyer, level)
      // can NEVER exceed the target package schedule amount (nothing more, nothing less).
      const prevRows = await sql.query(
        `SELECT COALESCE(SUM(amount), 0)::bigint AS already_issued
         FROM commissions
         WHERE recipient_uid = $1 AND buyer_uid = $2 AND level = $3`,
        [recipientUid, buyer.uid, level],
      );
      const alreadyIssued = Math.max(0, Number(prevRows[0]?.already_issued ?? 0));
      const deltaAmount = Math.max(0, Number(amounts[idx]) - alreadyIssued);
      if (deltaAmount > 0) {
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
            deltaAmount,
            orderId,
          ],
        );
        if (inserted[0]) created.push(sanitizeCommissionRow(inserted[0]));
      }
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
let lastConfirmedDbMode = null;

function setNoStoreHeaders(res) {
  try {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  } catch {
    // Ignore header errors on mocked responses
  }
}

function parseKvMode(valueJson) {
  if (!valueJson) return null;
  if (typeof valueJson === 'object' && valueJson !== null) {
    if (valueJson.mode === 'neon') return 'neon';
    if (valueJson.mode === 'firestore') return 'firestore';
    return null;
  }
  if (typeof valueJson === 'string') {
    try {
      const parsed = JSON.parse(valueJson);
      if (parsed?.mode === 'neon') return 'neon';
      if (parsed?.mode === 'firestore') return 'firestore';
    } catch {
      return null;
    }
  }
  return null;
}

async function ensureAppKvTable(sql) {
  await sql.query(
    `CREATE TABLE IF NOT EXISTS app_kv (
      key TEXT PRIMARY KEY,
      value_json JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  );
}

async function readLockedDbModeFromDb(sql) {
  const attempt = async () => {
    const rows = await sql.query(
      `SELECT value_json, updated_at FROM app_kv WHERE key = 'db_backend_mode' LIMIT 1`,
    );
    if (!rows || rows.length === 0) {
      return { found: false, mode: 'firestore', updatedAt: undefined };
    }
    const parsedMode = parseKvMode(rows[0]?.value_json);
    const mode = parsedMode ?? 'firestore';
    const updatedAt = rows[0]?.updated_at ? safeIso(rows[0].updated_at) : undefined;
    lastConfirmedDbMode = { mode, updatedAt };
    return { found: true, mode, updatedAt };
  };

  try {
    return await attempt();
  } catch (err) {
    // Retry once after a short delay to absorb Neon serverless cold starts
    await new Promise((r) => setTimeout(r, 250));
    try {
      return await attempt();
    } catch (retryErr) {
      const code = retryErr && typeof retryErr === 'object' ? retryErr.code : '';
      if (code === '42P01') {
        // app_kv table doesn't exist yet
        return { found: false, mode: 'firestore', updatedAt: undefined };
      }
      throw retryErr || err;
    }
  }
}

export async function handleDbHealth(req, res) {
  setNoStoreHeaders(res);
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
    const [existingRows, authColsRows, adminSession, modeState] = await Promise.all([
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
      readLockedDbModeFromDb(sql).catch(() => null),
    ]);
    const existingSet = new Set(existingRows.map((r) => String(r.table_name)));
    const initialized = tables.every((t) => existingSet.has(t));
    const colSet = new Set(authColsRows.map((r) => String(r.column_name)));
    const schemaReady =
      initialized &&
      colSet.has('password_salt') &&
      colSet.has('password_hash') &&
      colSet.has('activated_at');

    const payload = {
      ok: true,
      connected: true,
      initialized,
      schemaReady,
      modeKnown: Boolean(modeState),
      mode: modeState ? modeState.mode : lastConfirmedDbMode?.mode,
      modeUpdatedAt: modeState ? modeState.updatedAt : lastConfirmedDbMode?.updatedAt,
    };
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
  setNoStoreHeaders(res);
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const state = await readLockedDbModeFromDb(sql);
    res.status(200).json({
      ok: true,
      mode: state.mode,
      locked: state.found,
      updatedAt: state.updatedAt,
    });
  } catch (err) {
    if (lastConfirmedDbMode) {
      res.status(200).json({
        ok: true,
        mode: lastConfirmedDbMode.mode,
        locked: true,
        cached: true,
        updatedAt: lastConfirmedDbMode.updatedAt,
      });
      return;
    }
    res.status(503).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function handleDbAdminSetMode(req, res) {
  setNoStoreHeaders(res);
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
    const rawNext = body?.mode;
    if (rawNext !== 'neon' && rawNext !== 'firestore') {
      res.status(400).json({ ok: false, error: 'Chagua mode sahihi: neon au firestore.' });
      return;
    }
    const nextMode = rawNext;
    await ensureAppKvTable(sql);
    if (nextMode === 'neon') {
      const [colRows, userCountRows] = await Promise.all([
        sql.query(
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'users'
             AND column_name IN ('password_salt', 'password_hash', 'activated_at')`,
        ),
        sql.query(`SELECT COUNT(*)::int AS cnt FROM users`),
      ]);
      const colSet = new Set(colRows.map((r) => String(r.column_name)));
      const schemaOk =
        colSet.has('password_salt') && colSet.has('password_hash') && colSet.has('activated_at');
      const userCount = Number(userCountRows[0]?.cnt ?? 0);
      if (!schemaOk) {
        res.status(409).json({
          ok: false,
          error: 'Bonyeza "1. Unda Meza (Auto)" kwanza kabla ya kuwasha Neon Live.',
        });
        return;
      }
      if (userCount <= 0) {
        res.status(409).json({
          ok: false,
          error: 'Hakuna wanachama kwenye Neon bado. Hamisha data kwanza.',
        });
        return;
      }
    }
    const rows = await sql.query(
      `INSERT INTO app_kv (key, value_json, updated_at)
       VALUES ('db_backend_mode', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET
         value_json = EXCLUDED.value_json,
         updated_at = NOW()
       RETURNING value_json, updated_at`,
      [
        JSON.stringify({
          mode: nextMode,
          locked: true,
          updatedBy: String(adminSession?.sub || 'admin'),
        }),
      ],
    );
    const confirmedMode = parseKvMode(rows[0]?.value_json) ?? nextMode;
    const updatedAt = rows[0]?.updated_at ? safeIso(rows[0].updated_at) : new Date().toISOString();
    lastConfirmedDbMode = { mode: confirmedMode, updatedAt };
    res.status(200).json({ ok: true, mode: confirmedMode, locked: true, updatedAt });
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
      let userRows = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [session.uid]);
      if (!userRows[0]) {
        res.status(404).json({ ok: false, error: 'Akaunti haikupatikana.' });
        return;
      }

      // Auto-reconcile if member paid an AC... USSD Push order and closed the tab before activation completed
      if (userRows[0].activation_status !== 'active') {
        const creds = getSelcomCredentials();
        if (creds) {
          const candidateRows = await sql
            .query(
              `SELECT order_id, payment_status
               FROM selcom_orders
               WHERE order_id LIKE 'AC%'
                 AND (uid = $1 OR LOWER(COALESCE(username, '')) = LOWER($2))
               ORDER BY
                 CASE
                   WHEN UPPER(payment_status) IN ('COMPLETED','PAID','SUCCESS') THEN 0
                   WHEN UPPER(payment_status) = 'PENDING' THEN 1
                   ELSE 2
                 END,
                 updated_at DESC
               LIMIT 3`,
              [session.uid, String(userRows[0].username || '')],
            )
            .catch(() => []);
          const lastOrd = String(userRows[0].last_order_id || '').trim().toUpperCase();
          const idsToCheck = Array.from(
            new Set([
              ...candidateRows.map((r) => String(r.order_id || '').trim().toUpperCase()),
              ...(/^AC[0-9]{10,16}[A-F0-9]{4,8}$/.test(lastOrd) ? [lastOrd] : []),
            ]),
          ).slice(0, 3);
          for (const checkId of idsToCheck) {
            try {
              const sc = await fetchSelcomOrderStatus(creds, checkId);
              const scSt = String(sc?.paymentStatus || '').toUpperCase();
              if (sc?.ok) {
                await updateSelcomOrderStatusAsync({
                  orderId: checkId,
                  paymentStatus: sc.paymentStatus,
                  reference: sc.reference,
                  transId: sc.transId,
                  channel: sc.channel,
                  amount: sc.amount,
                });
              }
              if (sc?.ok && ['COMPLETED', 'PAID', 'SUCCESS'].includes(scSt)) {
                const act = await autoActivateSelcomOrderInNeonAsync({
                  orderId: checkId,
                  paidAmount: sc.amount ?? null,
                  reference: sc.reference,
                  transId: sc.transId,
                  channel: sc.channel,
                });
                if (act?.activated) {
                  userRows = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [session.uid]);
                  break;
                }
              }
            } catch {
              // Non-fatal background check
            }
          }
        }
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
      const nextOrderId =
        typeof body?.lastOrderId === 'string' && body.lastOrderId.trim()
          ? body.lastOrderId.trim().slice(0, 64)
          : current.last_order_id;
      const nextActivationStatus =
        current.activation_status !== 'active' && body?.activationStatus === 'pending_payment'
          ? 'pending_payment'
          : current.activation_status;

      const updated = await sql.query(
        `UPDATE users
         SET full_name = $2, phone = $3, package_id = $4,
             last_order_id = $5, activation_status = $6, updated_at = NOW()
         WHERE uid = $1
         RETURNING *`,
        [session.uid, nextName, nextPhone, nextPkg, nextOrderId, nextActivationStatus],
      );
      await sql.query(
        `UPDATE team_members
         SET full_name = $2, phone = $3, package_id = $4, activation_status = $5, updated_at = NOW()
         WHERE uid = $1`,
        [session.uid, nextName, nextPhone, nextPkg, nextActivationStatus],
      );
      res.status(200).json({ ok: true, profile: sanitizeUserRow(updated[0]) });
    } catch (err) {
      res.status(500).json({ ok: false, error: sanitizeErr(err) });
    }
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}

export async function handleDbMemberBootstrap(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const session = await requireMemberAuthAsync(req);
  if (!session?.uid) {
    res.status(401).json({ ok: false, error: 'Tafadhali ingia kwanza.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const existingSelf = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [session.uid]);
    if (existingSelf[0]) {
      res.status(200).json({ ok: true, profile: sanitizeUserRow(existingSelf[0]), alreadyExists: true });
      return;
    }

    const body = await readJsonBody(req);
    const username = normalizeUsername(body?.username);
    const fullName = String(body?.fullName || '').trim().slice(0, 80);
    const phone = normalizePhone(body?.phone);
    const emailRaw = String(body?.email || '').trim().toLowerCase().slice(0, 120);
    const email = emailRaw.includes('@') ? emailRaw : `${username}@adscentertz.site`;
    const packageId = normalizePkg(body?.packageId);
    const requestedSponsor = normalizeUsername(body?.invitedByCode || '');
    const watchedIds = Array.isArray(body?.watchedIds)
      ? Array.from(new Set(body.watchedIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))).slice(0, 100)
      : [];
    const maxSeed = watchedIds.length * 8000;
    const rawProfit = Number(body?.profit ?? 0);
    const seedProfit = Number.isFinite(rawProfit) ? Math.min(maxSeed, Math.max(0, Math.round(rawProfit))) : 0;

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

    const dupUser = await sql.query(`SELECT owner_uid FROM referrals WHERE code = $1 LIMIT 1`, [username]);
    if (dupUser[0] && String(dupUser[0].owner_uid) !== session.uid) {
      res.status(409).json({
        ok: false,
        kind: 'username',
        existingUsername: username,
        error: `Username "@${username}" tayari imechukuliwa.`,
      });
      return;
    }

    const lockId = hashPhoneRefLock(phone);
    const existingLock = await sql.query(
      `SELECT id, sponsor_code, owner_username FROM phone_ref_locks WHERE id = $1 LIMIT 1`,
      [lockId],
    );
    if (existingLock[0]?.owner_username && String(existingLock[0].owner_username) !== username) {
      res.status(409).json({
        ok: false,
        kind: 'phone',
        existingUsername: String(existingLock[0].owner_username),
        error: `Namba hii tayari imesajiliwa na akaunti "@${existingLock[0].owner_username}". Tafadhali ingia (Login).`,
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

    let userCreated = false;
    try {
      await sql.query(
        `INSERT INTO users (
           uid, username, email, full_name, phone, package_id, activation_status,
           invited_by_code, commission_earned, profit, balance, watched_ids,
           video_withdraw_allowed, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,'unpaid',$7,0,$8,$8,$9::int[],FALSE,NOW(),NOW())`,
        [session.uid, username, email, fullName, phone, packageId, invitedByCode, seedProfit, watchedIds],
      );
      userCreated = true;
      await sql.query(
        `INSERT INTO referrals (code, owner_uid, owner_username, parent_code, created_at)
         VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT (code) DO NOTHING`,
        [username, session.uid, username, invitedByCode],
      );
      const { u1, u2, u3 } = await resolveUplines(sql, invitedByCode, session.uid);
      await sql.query(
        `INSERT INTO team_members (
           uid, username, full_name, phone, email, package_id, activation_status,
           invited_by_code, upline1_uid, upline2_uid, upline3_uid, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,'unpaid',$7,$8,$9,$10,NOW(),NOW())
         ON CONFLICT (uid) DO NOTHING`,
        [session.uid, username, fullName, phone, email, packageId, invitedByCode, u1, u2, u3],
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
        await sql.query(`DELETE FROM users WHERE uid = $1`, [session.uid]).catch(() => undefined);
      }
      throw insertErr;
    }

    const createdRows = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [session.uid]);
    res.status(201).json({ ok: true, profile: sanitizeUserRow(createdRows[0]) });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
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

    // Single Serializable atomic CTE: impossible to double-claim or claim without crediting user
    const txResults = await sql.transaction(
      (txn) => [
        txn.query(
          `WITH claimed AS (
             UPDATE commissions
             SET status = 'claimed', claimed_at = NOW()
             WHERE id = $1 AND recipient_uid = $2 AND status = 'earned'
             RETURNING *
           ),
           credited AS (
             UPDATE users u
             SET commission_earned = u.commission_earned + c.amount,
                 profit = u.profit + c.amount,
                 balance = LEAST(u.balance + c.amount, u.profit + c.amount),
                 last_claimed_commission_id = c.id,
                 updated_at = NOW()
             FROM claimed c
             WHERE u.uid = c.recipient_uid
             RETURNING u.*
           )
           SELECT
             (SELECT row_to_json(claimed) FROM claimed) AS commission_row,
             (SELECT row_to_json(credited) FROM credited) AS user_row`,
          [commissionId, session.uid],
        ),
      ],
      { isolationLevel: 'Serializable' },
    );

    const outcome = txResults?.[0]?.[0];
    if (!outcome?.commission_row || !outcome?.user_row) {
      res.status(409).json({ ok: false, error: 'Kamisheni hii haipatikani au tayari ilishachukuliwa.' });
      return;
    }
    res.status(200).json({
      ok: true,
      commission: sanitizeCommissionRow(outcome.commission_row),
      profile: sanitizeUserRow(outcome.user_row),
    });
  } catch (err) {
    if (String(err?.code || '') === '40001') {
      res.status(409).json({ ok: false, error: 'Ombi jingine linachakatwa. Tafadhali jaribu tena.' });
      return;
    }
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

    // Bank-grade Serializable atomic transaction:
    // Checks commission_earned - SUM(approved + pending referral withdrawals) >= totalAmount,
    // inserts withdrawal row, and updates balance inside ONE ACID transaction.
    // Video profit is mathematically unreachable; concurrent double-spends are impossible.
    const wdId = `wd_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const txResults = await sql.transaction(
      (txn) => [
        txn.query(
          `WITH locked_user AS (
             SELECT uid, phone, activation_status, balance, profit, commission_earned
             FROM users
             WHERE uid = $1
             FOR UPDATE
           ),
           wd_totals AS (
             SELECT COALESCE(SUM(w.amount), 0) AS reserved
             FROM withdrawals w
             WHERE w.user_id = $1
               AND COALESCE(w.payout_source, 'referral') <> 'video_special'
               AND w.status IN ('approved', 'pending')
           ),
           team_totals AS (
             SELECT COALESCE(SUM(
               CASE
                 WHEN tm.upline1_uid = $1 THEN
                   CASE tm.package_id WHEN 'vip' THEN 35000 WHEN 'pro' THEN 19000 ELSE 12000 END
                 WHEN tm.upline2_uid = $1 THEN
                   CASE tm.package_id WHEN 'vip' THEN 5000 WHEN 'pro' THEN 4000 ELSE 3000 END
                 WHEN tm.upline3_uid = $1 THEN
                   CASE tm.package_id WHEN 'vip' THEN 4000 WHEN 'pro' THEN 3000 ELSE 2000 END
                 ELSE 0
               END
             ), 0)::bigint AS verified_team_total
             FROM team_members tm
             WHERE tm.activation_status = 'active'
               AND (tm.upline1_uid = $1 OR tm.upline2_uid = $1 OR tm.upline3_uid = $1)
           ),
           eligible AS (
             SELECT u.uid, u.phone
             FROM locked_user u
             CROSS JOIN wd_totals wt
             CROSS JOIN team_totals tt
             WHERE u.activation_status = 'active'
               AND u.balance >= $3
               AND (LEAST(u.commission_earned, tt.verified_team_total) - wt.reserved) >= $3
           ),
           ins AS (
             INSERT INTO withdrawals (
               id, user_id, amount, fee, net_amount, payout_source, phone, status, created_at
             )
             SELECT $2, e.uid, $3, $4, $5, 'referral', e.phone, 'pending', NOW()
             FROM eligible e
             RETURNING *
           ),
           upd AS (
             UPDATE users u
             SET balance = u.balance - $3, updated_at = NOW()
             FROM ins
             WHERE u.uid = ins.user_id
             RETURNING u.*
           )
           SELECT
             (SELECT row_to_json(ins) FROM ins) AS withdrawal_row,
             (SELECT row_to_json(upd) FROM upd) AS user_row`,
          [session.uid, wdId, totalAmount, fee, netAmount],
        ),
      ],
      { isolationLevel: 'Serializable' },
    );

    const outcome = txResults?.[0]?.[0];
    if (!outcome?.withdrawal_row || !outcome?.user_row) {
      res.status(400).json({
        ok: false,
        error:
          'Salio la referral linaloweza kutoka halitoshi (fedha za video hazitoki) au akaunti yako bado haija-activate.',
      });
      return;
    }

    res.status(201).json({
      ok: true,
      withdrawal: sanitizeWithdrawalRow(outcome.withdrawal_row),
      profile: sanitizeUserRow(outcome.user_row),
    });
  } catch (err) {
    if (String(err?.code || '') === '40001') {
      res.status(409).json({
        ok: false,
        error: 'Ombi jingine la kutoa pesa linachakatwa sasa hivi. Subiri sekunde chache ujaribu tena.',
      });
      return;
    }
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
      if (String(current.last_order_id || '').toUpperCase() === orderId.toUpperCase()) {
        res.status(200).json({ ok: true, profile: sanitizeUserRow(current), alreadyActivated: true });
        return;
      }
      res.status(400).json({ ok: false, error: 'Akaunti tayari iko active kwenye kifurushi hiki.' });
      return;
    }

    // Server-side payment verification for BOTH Selcom AC... and Lipa Namba TILL_AUTO_...
    if (orderId.startsWith('AC')) {
      const creds = getSelcomCredentials();
      if (!creds) {
        res.status(503).json({ ok: false, error: 'Mfumo wa malipo ya moja kwa moja haujasanidiwa kwenye seva.' });
        return;
      }
      const selcomCheck = await fetchSelcomOrderStatus(creds, orderId);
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
      const matchedTill = tillRecords.find((r) => {
        if (r?.isSimulation || r?.status !== 'claimed') return false;
        if (String(r?.claimedOrderId || '').toUpperCase() !== orderId.toUpperCase()) return false;
        if (String(r?.claimedByUsername || '').toLowerCase() !== String(current.username).toLowerCase()) {
          return false;
        }
        return true;
      });
      if (!matchedTill) {
        res.status(402).json({
          ok: false,
          error: 'Malipo ya Lipa Namba bado hayajathibitishwa kwa akaunti hii.',
        });
        return;
      }
      const effectiveParsed = getEffectiveParsed(matchedTill);
      if (
        isPushChannelSmsText(matchedTill?.rawMessage) ||
        effectiveParsed?.channel === 'selcom_push_auto'
      ) {
        res.status(403).json({
          ok: false,
          error: 'Muamala huu ni wa USSD PIN Push (DREAMNET STORE 1 · Till 61234721) na hauwezi kutumika tena kwenye Lipa Namba 61251618.',
        });
        return;
      }
      if (effectiveParsed?.isIncomingPayment !== true) {
        res.status(402).json({
          ok: false,
          error: 'SMS hii haikuthibitishwa kama malipo halali ya Lipa Namba 61251618.',
        });
        return;
      }
      const tillAmount = Number(effectiveParsed?.amount ?? 0);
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
    const insertedLock = Boolean(lockRows[0]);
    if (!insertedLock) {
      // Allow idempotent completion if THIS EXACT user owns the order lock (e.g. previous update dropped)
      const existingOwner = await sql.query(
        `SELECT owner_uid, package_id FROM used_orders WHERE id = $1 LIMIT 1`,
        [orderId],
      );
      const isSameOwner = String(existingOwner[0]?.owner_uid || '') === String(session.uid);
      if (!isSameOwner) {
        res.status(409).json({
          ok: false,
          error: 'Muamala au oda hii tayari ilishatumika kuwasha akaunti nyingine.',
        });
        return;
      }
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
      if (insertedLock) {
        await sql
          .query(`DELETE FROM used_orders WHERE id = $1 AND owner_uid = $2`, [orderId, session.uid])
          .catch(() => undefined);
      }
      throw actErr;
    }

    const createdCommissions = await issueUplineCommissions(sql, updated[0], targetPkg, orderId);
    if (orderId.startsWith('AC')) {
      await updateSelcomOrderStatusAsync({
        orderId,
        paymentStatus: 'COMPLETED',
        activatedByUsername: String(updated[0]?.username || current.username),
      });
    }
    res.status(200).json({
      ok: true,
      profile: sanitizeUserRow(updated[0]),
      commissionsCreated: createdCommissions,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}

export async function autoActivateSelcomOrderInNeonAsync({
  orderId,
  paidAmount = null,
  reference = null,
  transId = null,
  channel = null,
}) {
  const cleanOrderId = String(orderId || '').trim().toUpperCase().slice(0, 64);
  if (!isNeonConfigured() || !/^AC[0-9]{10,16}[A-F0-9]{4,8}$/.test(cleanOrderId)) {
    return { ok: false, activated: false, reason: 'invalid_or_unavailable' };
  }

  try {
    const sql = getSqlClient();
    const orderRows = await sql
      .query(
        `SELECT order_id, uid, username, package_id, amount
         FROM selcom_orders
         WHERE UPPER(order_id) = $1
         LIMIT 1`,
        [cleanOrderId],
      )
      .catch(() => []);
    const ord = orderRows[0] || null;

    let userRow = null;
    if (ord?.uid) {
      const r = await sql.query(`SELECT * FROM users WHERE uid = $1 LIMIT 1`, [String(ord.uid)]);
      userRow = r[0] || null;
    }
    if (!userRow && ord?.username) {
      const r = await sql.query(`SELECT * FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1`, [
        String(ord.username),
      ]);
      userRow = r[0] || null;
    }
    if (!userRow) {
      const r = await sql.query(
        `SELECT * FROM users WHERE UPPER(COALESCE(last_order_id, '')) = $1 LIMIT 1`,
        [cleanOrderId],
      );
      userRow = r[0] || null;
    }

    if (!userRow) {
      return { ok: false, activated: false, reason: 'user_not_found' };
    }

    const effectivePaid = Number(paidAmount ?? ord?.amount ?? 0);
    const targetPkg = normalizePkg(ord?.package_id || userRow.package_id);
    if (effectivePaid > 0 && effectivePaid < PACKAGE_PRICES[targetPkg]) {
      return { ok: false, activated: false, reason: 'amount_insufficient' };
    }

    // If user is already active on targetPkg or higher, ensure selcom_orders records owner and exit idempotently
    if (
      userRow.activation_status === 'active' &&
      PACKAGE_RANKS[targetPkg] <= PACKAGE_RANKS[normalizePkg(userRow.package_id)]
    ) {
      await updateSelcomOrderStatusAsync({
        orderId: cleanOrderId,
        paymentStatus: 'COMPLETED',
        reference,
        transId,
        channel,
        amount: effectivePaid > 0 ? effectivePaid : null,
        activatedByUsername: String(userRow.username),
      });
      return {
        ok: true,
        activated: true,
        alreadyActivated: true,
        username: String(userRow.username),
      };
    }

    // Strict atomic single-use lock (1 payment = 1 account forever)
    const lockRows = await sql.query(
      `INSERT INTO used_orders (id, owner_uid, package_id, used_at)
       VALUES ($1,$2,$3,NOW())
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [cleanOrderId, userRow.uid, targetPkg],
    );
    const insertedLock = Boolean(lockRows[0]);
    if (!insertedLock) {
      const ownerRows = await sql.query(
        `SELECT owner_uid FROM used_orders WHERE id = $1 LIMIT 1`,
        [cleanOrderId],
      );
      if (String(ownerRows[0]?.owner_uid || '') !== String(userRow.uid)) {
        return { ok: false, activated: false, reason: 'already_used_other_account' };
      }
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
        [userRow.uid, targetPkg, cleanOrderId],
      );
      await sql.query(
        `UPDATE team_members
         SET activation_status = 'active', package_id = $2, updated_at = NOW()
         WHERE uid = $1`,
        [userRow.uid, targetPkg],
      );
    } catch (actErr) {
      if (insertedLock) {
        await sql
          .query(`DELETE FROM used_orders WHERE id = $1 AND owner_uid = $2`, [
            cleanOrderId,
            userRow.uid,
          ])
          .catch(() => undefined);
      }
      throw actErr;
    }

    await issueUplineCommissions(sql, updated[0], targetPkg, cleanOrderId);
    await updateSelcomOrderStatusAsync({
      orderId: cleanOrderId,
      paymentStatus: 'COMPLETED',
      reference,
      transId,
      channel,
      amount: effectivePaid > 0 ? effectivePaid : null,
      activatedByUsername: String(updated[0]?.username || userRow.username),
    });

    return {
      ok: true,
      activated: true,
      alreadyActivated: false,
      username: String(updated[0]?.username || userRow.username),
    };
  } catch {
    return { ok: false, activated: false, reason: 'server_error' };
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

    if (overrideOrderId && /^AC[0-9]{10,16}[A-F0-9]{4,8}$/i.test(overrideOrderId)) {
      const creds = getSelcomCredentials();
      if (!creds) {
        res.status(503).json({ ok: false, error: 'Imeshindwa kuthibitisha oda ya automatic kwa sasa.' });
        return;
      }
      const check = await fetchSelcomOrderStatus(creds, overrideOrderId.toUpperCase());
      const st = String(check?.paymentStatus || '').toUpperCase();
      if (!check?.ok || !['COMPLETED', 'PAID', 'SUCCESS'].includes(st)) {
        res.status(402).json({
          ok: false,
          error: `Oda "${overrideOrderId}" haijathibitishwa kama IMELIPWA kwenye mtandao (${st || 'PENDING'}). Haiwezi kuwashwa kwa mkono.`,
        });
        return;
      }
      const paidAmt = Number(check?.amount ?? 0);
      if (paidAmt > 0 && paidAmt < PACKAGE_PRICES[targetPkg]) {
        res.status(402).json({
          ok: false,
          error: `Kiasi kilicholipwa (${paidAmt}) hakitoshi kifurushi cha ${targetPkg.toUpperCase()}.`,
        });
        return;
      }
    }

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

    if (String(orderId).toUpperCase().startsWith('AC')) {
      await updateSelcomOrderStatusAsync({
        orderId: String(orderId).toUpperCase(),
        paymentStatus: 'COMPLETED',
        activatedByUsername: String(updated[0]?.username || current.username),
      });
    }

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

export async function handleDbAdminReconcileCommission(req, res) {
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
    const source = body?.source === 'ledger' ? 'ledger' : 'team';
    if (!uid) {
      res.status(400).json({ ok: false, error: 'uid ya mwanachama inahitajika.' });
      return;
    }

    const txResults = await sql.transaction(
      (txn) => [
        txn.query(
          `WITH target_user AS (
             SELECT uid, username, commission_earned, profit, balance
             FROM users
             WHERE uid = $1
             FOR UPDATE
           ),
           team_agg AS (
             SELECT COALESCE(SUM(
               CASE
                 WHEN tm.upline1_uid = $1 THEN
                   CASE tm.package_id WHEN 'vip' THEN 35000 WHEN 'pro' THEN 19000 ELSE 12000 END
                 WHEN tm.upline2_uid = $1 THEN
                   CASE tm.package_id WHEN 'vip' THEN 5000 WHEN 'pro' THEN 4000 ELSE 3000 END
                 WHEN tm.upline3_uid = $1 THEN
                   CASE tm.package_id WHEN 'vip' THEN 4000 WHEN 'pro' THEN 3000 ELSE 2000 END
                 ELSE 0
               END
             ), 0)::bigint AS team_total
             FROM team_members tm
             WHERE tm.activation_status = 'active'
               AND (tm.upline1_uid = $1 OR tm.upline2_uid = $1 OR tm.upline3_uid = $1)
           ),
           ledger_agg AS (
             SELECT COALESCE(SUM(amount), 0)::bigint AS ledger_total
             FROM commissions
             WHERE recipient_uid = $1 AND status = 'claimed'
           ),
           wd_agg AS (
             SELECT COALESCE(SUM(amount), 0)::bigint AS reserved_wd
             FROM withdrawals
             WHERE user_id = $1
               AND COALESCE(payout_source, 'referral') <> 'video_special'
               AND status IN ('approved', 'pending')
           ),
           calc AS (
             SELECT
               u.uid,
               u.commission_earned AS before_comm,
               u.profit AS before_profit,
               u.balance AS before_balance,
               t.team_total,
               l.ledger_total,
               w.reserved_wd,
               CASE WHEN $2 = 'ledger' THEN l.ledger_total ELSE t.team_total END AS target_total
             FROM target_user u
             CROSS JOIN team_agg t
             CROSS JOIN ledger_agg l
             CROSS JOIN wd_agg w
           ),
           upd AS (
             UPDATE users u
             SET commission_earned = c.target_total,
                 profit = GREATEST(c.target_total, c.before_profit + (c.target_total - c.before_comm)),
                 balance = LEAST(
                   GREATEST(0, c.before_balance + (c.target_total - c.before_comm)),
                   GREATEST(c.target_total, c.before_profit + (c.target_total - c.before_comm))
                 ),
                 updated_at = NOW()
             FROM calc c
             WHERE u.uid = c.uid
               AND c.target_total >= c.reserved_wd
             RETURNING u.*
           )
           SELECT
             (SELECT row_to_json(calc) FROM calc) AS calc_row,
             (SELECT row_to_json(upd) FROM upd) AS user_row`,
          [uid, source],
        ),
      ],
      { isolationLevel: 'Serializable' },
    );

    const outcome = txResults?.[0]?.[0];
    const calc = outcome?.calc_row;
    if (!calc) {
      res.status(404).json({ ok: false, error: 'Mwanachama hakupatikana.' });
      return;
    }
    if (!outcome?.user_row) {
      res.status(409).json({
        ok: false,
        error: `Imeshindwa kusawazisha: Jumla halisi (${Number(calc.target_total).toLocaleString('en-US')}) ni ndogo kuliko pesa ambazo tayari zimetolewa/pending (${Number(calc.reserved_wd).toLocaleString('en-US')}). Kagua maombi ya kutoa kwanza.`,
      });
      return;
    }

    res.status(200).json({
      ok: true,
      member: sanitizeUserRow(outcome.user_row),
      reconciliation: {
        source,
        beforeCommission: Number(calc.before_comm ?? 0),
        afterCommission: Number(calc.target_total ?? 0),
        delta: Number(calc.target_total ?? 0) - Number(calc.before_comm ?? 0),
        teamExpectedTotal: Number(calc.team_total ?? 0),
        ledgerClaimedTotal: Number(calc.ledger_total ?? 0),
        reservedWithdrawals: Number(calc.reserved_wd ?? 0),
      },
    });
  } catch (err) {
    if (String(err?.code || '') === '40001') {
      res.status(409).json({ ok: false, error: 'Muamala mwingine unaendelea. Tafadhali jaribu tena.' });
      return;
    }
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

    let wd = null;
    if (decision === 'approved') {
      // Serializable atomic approval: strictly re-verifies remaining commission before flipping status + recording payout
      const txResults = await sql.transaction(
        (txn) => [
          txn.query(
            `WITH target_wd AS (
               SELECT w.id, w.user_id, w.amount, w.net_amount, w.payout_source, w.phone
               FROM withdrawals w
               WHERE w.id = $1 AND w.status = 'pending'
               FOR UPDATE
             ),
             locked_user AS (
               SELECT u.uid, u.full_name, u.phone, u.commission_earned
               FROM users u
               JOIN target_wd tw ON tw.user_id = u.uid
               FOR UPDATE
             ),
             approved_totals AS (
               SELECT COALESCE(SUM(w2.amount), 0) AS approved_sum
               FROM withdrawals w2
               JOIN target_wd tw ON tw.user_id = w2.user_id
               WHERE COALESCE(w2.payout_source, 'referral') <> 'video_special'
                 AND w2.status = 'approved'
             ),
             team_totals AS (
               SELECT COALESCE(SUM(
                 CASE
                   WHEN tm.upline1_uid = tw.user_id THEN
                     CASE tm.package_id WHEN 'vip' THEN 35000 WHEN 'pro' THEN 19000 ELSE 12000 END
                   WHEN tm.upline2_uid = tw.user_id THEN
                     CASE tm.package_id WHEN 'vip' THEN 5000 WHEN 'pro' THEN 4000 ELSE 3000 END
                   WHEN tm.upline3_uid = tw.user_id THEN
                     CASE tm.package_id WHEN 'vip' THEN 4000 WHEN 'pro' THEN 3000 ELSE 2000 END
                   ELSE 0
                 END
               ), 0)::bigint AS verified_team_total
               FROM target_wd tw
               LEFT JOIN team_members tm
                 ON tm.activation_status = 'active'
                AND (tm.upline1_uid = tw.user_id OR tm.upline2_uid = tw.user_id OR tm.upline3_uid = tw.user_id)
             ),
             upd AS (
               UPDATE withdrawals w
               SET status = 'approved'
               FROM target_wd tw
               JOIN locked_user lu ON lu.uid = tw.user_id
               CROSS JOIN approved_totals atot
               CROSS JOIN team_totals tt
               WHERE w.id = tw.id
                 AND (
                   tw.payout_source = 'video_special'
                   OR (LEAST(lu.commission_earned, tt.verified_team_total) - atot.approved_sum) >= tw.amount
                 )
               RETURNING w.*
             )
             SELECT
               (SELECT row_to_json(upd) FROM upd) AS wd_row,
               (SELECT full_name FROM locked_user LIMIT 1) AS full_name,
               (SELECT phone FROM locked_user LIMIT 1) AS user_phone`,
            [withdrawalId],
          ),
        ],
        { isolationLevel: 'Serializable' },
      );
      const outcome = txResults?.[0]?.[0];
      wd = outcome?.wd_row || null;
      if (wd) {
        const pubAmount = Number(wd.net_amount ?? wd.amount ?? 0);
        if (pubAmount > 0) {
          await sql
            .query(
              `INSERT INTO public_payouts (id, member_name, masked_phone, amount, created_at)
               VALUES ($1,$2,$3,$4,NOW())
               ON CONFLICT (id) DO NOTHING`,
              [
                wd.id,
                outcome.full_name || 'Mwanachama',
                maskPhone(outcome.user_phone || wd.phone),
                pubAmount,
              ],
            )
            .catch(() => undefined);
        }
      }
    } else {
      // Serializable atomic cancel + refund (clamped so balance can never exceed profit)
      const txResults = await sql.transaction(
        (txn) => [
          txn.query(
            `WITH upd AS (
               UPDATE withdrawals
               SET status = 'cancelled'
               WHERE id = $1 AND status = 'pending'
               RETURNING *
             ),
             refunded AS (
               UPDATE users u
               SET balance = LEAST(u.balance + upd.amount, u.profit),
                   updated_at = NOW()
               FROM upd
               WHERE u.uid = upd.user_id
               RETURNING u.uid
             )
             SELECT (SELECT row_to_json(upd) FROM upd) AS wd_row`,
            [withdrawalId],
          ),
        ],
        { isolationLevel: 'Serializable' },
      );
      wd = txResults?.[0]?.[0]?.wd_row || null;
    }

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

    res.status(200).json({ ok: true, withdrawal: sanitizeWithdrawalRow(wd) });
  } catch (err) {
    if (String(err?.code || '') === '40001') {
      res.status(409).json({ ok: false, error: 'Ombi hili linachakatwa sasa hivi. Jaribu tena.' });
      return;
    }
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

export async function handleDbAdminAudit(req, res) {
  const adminSession = await requireAdminAuthAsync(req);
  if (!adminSession) {
    res.status(401).json({ ok: false, error: 'Ruhusa ya Admin inahitajika.' });
    return;
  }
  const sql = ensureDb(res);
  if (!sql) return;
  try {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const searchRaw = String(reqUrl.searchParams.get('q') || '').trim();
    const searchClean = searchRaw.slice(0, 64);

    const [summaryRows, overRows, balRows, dupOrderRows] = await Promise.all([
      sql.query(
        `WITH wd_agg AS (
           SELECT
             user_id,
             COALESCE(SUM(CASE WHEN payout_source <> 'video_special' AND status = 'approved' THEN amount ELSE 0 END), 0) AS approved_ref,
             COALESCE(SUM(CASE WHEN payout_source <> 'video_special' AND status = 'pending' THEN amount ELSE 0 END), 0) AS pending_ref
           FROM withdrawals
           GROUP BY user_id
         )
         SELECT
           (SELECT COUNT(*)::int FROM users) AS total_users,
           (SELECT COUNT(*)::int FROM users WHERE activation_status = 'active') AS active_users,
           (SELECT COUNT(*)::int FROM commissions) AS commissions_rows,
           (SELECT COUNT(*)::int FROM withdrawals) AS withdrawals_rows,
           COALESCE(SUM(u.commission_earned), 0) AS total_commission_earned,
           COALESCE(SUM(COALESCE(w.approved_ref, 0)), 0) AS total_approved_ref,
           COALESCE(SUM(COALESCE(w.pending_ref, 0)), 0) AS total_pending_ref,
           COALESCE(SUM(GREATEST(0, u.commission_earned - COALESCE(w.approved_ref, 0) - COALESCE(w.pending_ref, 0))), 0) AS total_referral_remaining,
           COUNT(*) FILTER (WHERE (COALESCE(w.approved_ref, 0) + COALESCE(w.pending_ref, 0)) > u.commission_earned)::int AS over_withdrawn_count,
           COUNT(*) FILTER (WHERE u.balance > u.profit)::int AS balance_exceeds_profit_count
         FROM users u
         LEFT JOIN wd_agg w ON w.user_id = u.uid`,
      ),
      sql.query(
        `WITH wd_agg AS (
           SELECT
             user_id,
             COALESCE(SUM(CASE WHEN payout_source <> 'video_special' AND status = 'approved' THEN amount ELSE 0 END), 0) AS approved_ref,
             COALESCE(SUM(CASE WHEN payout_source <> 'video_special' AND status = 'pending' THEN amount ELSE 0 END), 0) AS pending_ref
           FROM withdrawals
           GROUP BY user_id
         )
         SELECT u.uid, u.username, u.full_name, u.phone, u.commission_earned,
                COALESCE(w.approved_ref, 0) AS approved_ref,
                COALESCE(w.pending_ref, 0) AS pending_ref,
                ((COALESCE(w.approved_ref, 0) + COALESCE(w.pending_ref, 0)) - u.commission_earned) AS deficit
         FROM users u
         JOIN wd_agg w ON w.user_id = u.uid
         WHERE (COALESCE(w.approved_ref, 0) + COALESCE(w.pending_ref, 0)) > u.commission_earned
         ORDER BY deficit DESC
         LIMIT 50`,
      ),
      sql.query(
        `SELECT uid, username, full_name, phone, balance, profit, (balance - profit) AS excess
         FROM users
         WHERE balance > profit
         ORDER BY excess DESC
         LIMIT 50`,
      ),
      sql.query(
        `SELECT last_order_id AS order_id, COUNT(*)::int AS cnt, array_agg(username ORDER BY username) AS usernames
         FROM users
         WHERE activation_status = 'active'
           AND last_order_id IS NOT NULL
           AND char_length(last_order_id) >= 4
           AND last_order_id NOT LIKE 'ADMIN_%'
           AND last_order_id <> 'LEGACY'
         GROUP BY last_order_id
         HAVING COUNT(*) > 1
         ORDER BY cnt DESC
         LIMIT 30`,
      ),
    ]);

    let matches = [];
    if (searchClean.length >= 2) {
      const pattern = `%${searchClean.replace(/[%_\\]/g, '\\$&')}%`;
      const isPhoneLikeSearch = /^[+\d\s()-]+$/.test(searchClean);
      const phoneDigits = isPhoneLikeSearch ? searchClean.replace(/\D/g, '') : '';
      const phonePattern = phoneDigits.length >= 4 ? `%${phoneDigits.slice(-9)}%` : pattern;
      const userMatches = await sql.query(
        `SELECT uid, username, full_name, phone, package_id, activation_status, last_order_id,
                commission_earned, profit, balance, activated_at, created_at
         FROM users
         WHERE full_name ILIKE $1 ESCAPE '\\'
            OR username ILIKE $1 ESCAPE '\\'
            OR phone LIKE $2
         ORDER BY commission_earned DESC, created_at DESC
         LIMIT 15`,
        [pattern, phonePattern],
      );
      if (userMatches.length > 0) {
        const uids = userMatches.map((u) => String(u.uid));
        const wdRows = await sql.query(
          `SELECT * FROM withdrawals
           WHERE user_id = ANY($1::text[])
           ORDER BY created_at DESC`,
          [uids],
        );
        const byUid = new Map();
        for (const w of wdRows) {
          const k = String(w.user_id);
          const list = byUid.get(k) || [];
          list.push(sanitizeWithdrawalRow(w));
          byUid.set(k, list);
        }
        matches = userMatches.map((u) => {
          const wds = byUid.get(String(u.uid)) || [];
          const refApproved = wds.filter((w) => w.payoutSource !== 'video_special' && w.status === 'approved');
          const refPending = wds.filter((w) => w.payoutSource !== 'video_special' && w.status === 'pending');
          const approvedGross = refApproved.reduce((s, w) => s + w.amount, 0);
          const approvedNet = refApproved.reduce((s, w) => s + (w.netAmount ?? w.amount), 0);
          const approvedFee = refApproved.reduce((s, w) => s + (w.fee ?? Math.max(0, w.amount - (w.netAmount ?? w.amount))), 0);
          const pendingGross = refPending.reduce((s, w) => s + w.amount, 0);
          const earned = Math.max(0, Number(u.commission_earned ?? 0));
          const profit = Math.max(0, Number(u.profit ?? 0));
          const balance = Math.max(0, Number(u.balance ?? 0));
          return {
            uid: String(u.uid),
            username: String(u.username),
            fullName: String(u.full_name),
            phone: String(u.phone),
            packageId: normalizePkg(u.package_id),
            activationStatus: String(u.activation_status || 'unpaid'),
            lastOrderId: u.last_order_id ? String(u.last_order_id) : undefined,
            commissionEarned: earned,
            approvedCount: refApproved.length,
            approvedGross,
            approvedNet,
            approvedFee,
            pendingCount: refPending.length,
            pendingGross,
            referralBalance: Math.max(0, earned - approvedGross - pendingGross),
            rawReferralDelta: earned - approvedGross - pendingGross,
            videoProfit: Math.max(0, profit - earned),
            profit,
            balance,
            isOverWithdrawn: approvedGross + pendingGross > earned,
            hasBalanceAnomaly: balance > profit,
            withdrawals: wds,
          };
        });
      }
    }

    const s = summaryRows[0] || {};
    res.status(200).json({
      ok: true,
      auditedAt: new Date().toISOString(),
      summary: {
        totalUsers: Number(s.total_users ?? 0),
        activeUsers: Number(s.active_users ?? 0),
        commissionsRows: Number(s.commissions_rows ?? 0),
        withdrawalsRows: Number(s.withdrawals_rows ?? 0),
        totalCommissionEarned: Number(s.total_commission_earned ?? 0),
        totalApprovedReferral: Number(s.total_approved_ref ?? 0),
        totalPendingReferral: Number(s.total_pending_ref ?? 0),
        totalReferralRemaining: Number(s.total_referral_remaining ?? 0),
        overWithdrawnCount: Number(s.over_withdrawn_count ?? 0),
        balanceExceedsProfitCount: Number(s.balance_exceeds_profit_count ?? 0),
        duplicateOrdersCount: dupOrderRows.length,
      },
      overWithdrawn: overRows.map((r) => ({
        uid: String(r.uid),
        username: String(r.username),
        fullName: String(r.full_name),
        phone: String(r.phone),
        commissionEarned: Number(r.commission_earned ?? 0),
        approvedReferral: Number(r.approved_ref ?? 0),
        pendingReferral: Number(r.pending_ref ?? 0),
        deficit: Number(r.deficit ?? 0),
      })),
      balanceAnomalies: balRows.map((r) => ({
        uid: String(r.uid),
        username: String(r.username),
        fullName: String(r.full_name),
        phone: String(r.phone),
        balance: Number(r.balance ?? 0),
        profit: Number(r.profit ?? 0),
        excess: Number(r.excess ?? 0),
      })),
      duplicateOrders: dupOrderRows.map((r) => ({
        orderId: String(r.order_id),
        count: Number(r.cnt ?? 0),
        usernames: Array.isArray(r.usernames) ? r.usernames.map(String) : [],
      })),
      matches,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: sanitizeErr(err) });
  }
}
