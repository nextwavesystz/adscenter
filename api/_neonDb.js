import { neon } from '@neondatabase/serverless';

const ALLOWED_TABLES = [
  'users',
  'referrals',
  'team_members',
  'commissions',
  'withdrawals',
  'public_payouts',
  'phone_ref_locks',
  'app_kv',
];

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    uid TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,24}$'),
    email TEXT CHECK (email IS NULL OR (char_length(email) BETWEEN 5 AND 120)),
    full_name TEXT NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 80),
    phone TEXT NOT NULL CHECK (phone ~ '^255[67][0-9]{8}$'),
    package_id TEXT NOT NULL CHECK (package_id IN ('starter', 'pro', 'vip')),
    activation_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (activation_status IN ('unpaid', 'pending_payment', 'active')),
    last_order_id TEXT,
    invited_by_code TEXT CHECK (invited_by_code IS NULL OR invited_by_code ~ '^[a-z0-9_]{3,24}$'),
    commission_earned NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (commission_earned >= 0),
    last_claimed_commission_id TEXT,
    profit NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (profit >= 0),
    balance NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
    watched_ids INTEGER[] NOT NULL DEFAULT '{}',
    video_withdraw_allowed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_users_activation_status ON users (activation_status)`,
  `CREATE INDEX IF NOT EXISTS idx_users_created_at ON users (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone)`,
  `CREATE INDEX IF NOT EXISTS idx_users_invited_by_code ON users (invited_by_code) WHERE invited_by_code IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS referrals (
    code TEXT PRIMARY KEY CHECK (code ~ '^[a-z0-9_]{3,24}$'),
    owner_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    owner_username TEXT NOT NULL CHECK (owner_username ~ '^[a-z0-9_]{3,24}$'),
    parent_code TEXT CHECK (parent_code IS NULL OR (parent_code ~ '^[a-z0-9_]{3,24}$' AND parent_code <> code)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_referrals_owner_uid ON referrals (owner_uid)`,
  `CREATE INDEX IF NOT EXISTS idx_referrals_parent_code ON referrals (parent_code) WHERE parent_code IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS team_members (
    uid TEXT PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
    username TEXT NOT NULL CHECK (username ~ '^[a-z0-9_]{3,24}$'),
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL CHECK (phone ~ '^255[67][0-9]{8}$'),
    email TEXT NOT NULL,
    package_id TEXT NOT NULL CHECK (package_id IN ('starter', 'pro', 'vip')),
    activation_status TEXT NOT NULL CHECK (activation_status IN ('unpaid', 'pending_payment', 'active')),
    invited_by_code TEXT,
    upline1_uid TEXT,
    upline2_uid TEXT,
    upline3_uid TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_team_members_upline1 ON team_members (upline1_uid) WHERE upline1_uid IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_team_members_upline2 ON team_members (upline2_uid) WHERE upline2_uid IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_team_members_upline3 ON team_members (upline3_uid) WHERE upline3_uid IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_team_members_status ON team_members (activation_status)`,
  `CREATE TABLE IF NOT EXISTS commissions (
    id TEXT PRIMARY KEY,
    recipient_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    buyer_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    buyer_username TEXT NOT NULL CHECK (buyer_username ~ '^[a-z0-9_]{3,24}$'),
    package_id TEXT NOT NULL CHECK (package_id IN ('starter', 'pro', 'vip')),
    level SMALLINT NOT NULL CHECK (level IN (1, 2, 3)),
    amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    order_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'earned' CHECK (status IN ('earned', 'claimed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    claimed_at TIMESTAMPTZ,
    CONSTRAINT chk_comm_distinct_users CHECK (recipient_uid <> buyer_uid)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_commissions_recipient ON commissions (recipient_uid, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_commissions_buyer ON commissions (buyer_uid)`,
  `CREATE INDEX IF NOT EXISTS idx_commissions_created_at ON commissions (created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS withdrawals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    fee NUMERIC(14, 2) CHECK (fee IS NULL OR fee >= 0),
    net_amount NUMERIC(14, 2) CHECK (net_amount IS NULL OR net_amount > 0),
    payout_source TEXT NOT NULL DEFAULT 'referral' CHECK (payout_source IN ('referral', 'video_special')),
    phone TEXT NOT NULL CHECK (phone ~ '^255[67][0-9]{8}$'),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals (user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals (status, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS public_payouts (
    id TEXT PRIMARY KEY,
    member_name TEXT NOT NULL CHECK (char_length(member_name) BETWEEN 2 AND 80),
    masked_phone TEXT NOT NULL,
    amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_public_payouts_created_at ON public_payouts (created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS phone_ref_locks (
    id TEXT PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
    sponsor_code TEXT NOT NULL CHECK (sponsor_code = '__none__' OR sponsor_code ~ '^[a-z0-9_]{3,24}$'),
    locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS app_kv (
    key TEXT PRIMARY KEY,
    value_json JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
];

function getDatabaseUrl() {
  const url = process.env.DATABASE_URL?.trim() || '';
  if (!url) return '';
  if (!/^postgres(ql)?:\/\//i.test(url)) return '';
  return url;
}

export function isNeonConfigured() {
  return Boolean(getDatabaseUrl());
}

function getSqlClient() {
  const url = getDatabaseUrl();
  if (!url) {
    throw new Error('DATABASE_URL haijawekwa kwenye server/Vercel.');
  }
  return neon(url);
}

function sanitizeDbError(err) {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://***')
    .slice(0, 220);
}

function safeStr(val, maxLen = 160) {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function safeIso(val) {
  if (typeof val === 'string' && val.trim()) {
    const ms = Date.parse(val);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return new Date(val).toISOString();
  }
  return new Date().toISOString();
}

function safeNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function normalizePhone(val) {
  const digits = String(val ?? '').replace(/\D/g, '');
  if (/^255[67]\d{8}$/.test(digits)) return digits;
  if (/^0[67]\d{8}$/.test(digits)) return `255${digits.slice(1)}`;
  if (/^[67]\d{8}$/.test(digits)) return `255${digits}`;
  return '';
}

function normalizePkg(val) {
  return val === 'vip' ? 'vip' : val === 'pro' ? 'pro' : 'starter';
}

function normalizeStatus(val) {
  return val === 'active' ? 'active' : val === 'pending_payment' ? 'pending_payment' : 'unpaid';
}

function normalizeUsername(val) {
  const clean = safeStr(val, 24).toLowerCase().replace(/[^a-z0-9_]/g, '');
  return /^[a-z0-9_]{3,24}$/.test(clean) ? clean : '';
}

export async function initNeonSchemaAsync() {
  if (!isNeonConfigured()) {
    return { ok: false, configured: false, error: 'DATABASE_URL haijawekwa kwenye Vercel/Server.' };
  }
  const sql = getSqlClient();
  try {
    for (const stmt of SCHEMA_STATEMENTS) {
      await sql.query(stmt);
    }
    const status = await getNeonStatusAsync();
    return { ok: true, ...status };
  } catch (err) {
    return { ok: false, configured: true, error: sanitizeDbError(err) };
  }
}

export async function getNeonStatusAsync() {
  if (!isNeonConfigured()) {
    return {
      configured: false,
      connected: false,
      initialized: false,
      tables: [],
      counts: {},
    };
  }
  const sql = getSqlClient();
  try {
    const existingRows = await sql.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [ALLOWED_TABLES],
    );
    const existingTables = existingRows.map((r) => String(r.table_name));
    const counts = {};
    for (const table of existingTables) {
      if (!ALLOWED_TABLES.includes(table)) continue;
      const res = await sql.query(`SELECT COUNT(*)::int AS cnt FROM ${table}`);
      counts[table] = Number(res[0]?.cnt ?? 0);
    }
    return {
      configured: true,
      connected: true,
      initialized: ALLOWED_TABLES.every((t) => existingTables.includes(t)),
      tables: existingTables,
      counts,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      initialized: false,
      tables: [],
      counts: {},
      error: sanitizeDbError(err),
    };
  }
}

async function upsertSingleRow(sql, table, row) {
  if (!row || typeof row !== 'object') return false;

  if (table === 'users') {
    const uid = safeStr(row.uid, 128);
    const username = normalizeUsername(row.username);
    const phone = normalizePhone(row.phone);
    const fullName = safeStr(row.fullName, 80);
    if (!uid || !username || !phone || fullName.length < 2) return false;
    const rawEmail = safeStr(row.email, 120);
    const email = rawEmail.length >= 5 && rawEmail.includes('@') ? rawEmail : null;
    const rawInviter = normalizeUsername(row.invitedByCode);
    const invitedByCode = rawInviter && rawInviter !== username ? rawInviter : null;
    const watchedIds = Array.isArray(row.watchedIds)
      ? row.watchedIds.filter((v) => Number.isInteger(v)).slice(0, 100)
      : [];
    const lastOrderId = safeStr(row.lastOrderId, 64) || null;
    const lastClaimedId = safeStr(row.lastClaimedCommissionId, 160) || null;

    await sql.query(
      `INSERT INTO users (
        uid, username, email, full_name, phone, package_id, activation_status,
        last_order_id, invited_by_code, commission_earned, last_claimed_commission_id,
        profit, balance, watched_ids, video_withdraw_allowed, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::int[],$15,$16::timestamptz,$17::timestamptz)
      ON CONFLICT (uid) DO UPDATE SET
        email = EXCLUDED.email,
        full_name = EXCLUDED.full_name,
        phone = EXCLUDED.phone,
        package_id = EXCLUDED.package_id,
        activation_status = EXCLUDED.activation_status,
        last_order_id = EXCLUDED.last_order_id,
        invited_by_code = EXCLUDED.invited_by_code,
        commission_earned = EXCLUDED.commission_earned,
        last_claimed_commission_id = EXCLUDED.last_claimed_commission_id,
        profit = EXCLUDED.profit,
        balance = EXCLUDED.balance,
        watched_ids = EXCLUDED.watched_ids,
        video_withdraw_allowed = EXCLUDED.video_withdraw_allowed,
        updated_at = EXCLUDED.updated_at`,
      [
        uid,
        username,
        email,
        fullName,
        phone,
        normalizePkg(row.packageId),
        normalizeStatus(row.activationStatus),
        lastOrderId,
        invitedByCode,
        safeNum(row.commissionEarned, 0),
        lastClaimedId,
        safeNum(row.profit, 0),
        safeNum(row.balance, 0),
        watchedIds,
        row.videoWithdrawAllowed === true,
        safeIso(row.createdAt),
        safeIso(row.updatedAt ?? row.createdAt),
      ],
    );
    return true;
  }

  if (table === 'referrals') {
    const code = normalizeUsername(row.code);
    const ownerUid = safeStr(row.ownerUid, 128);
    const ownerUsername = normalizeUsername(row.ownerUsername) || code;
    if (!code || !ownerUid || !ownerUsername) return false;
    const rawParent = normalizeUsername(row.parentCode);
    const parentCode = rawParent && rawParent !== code ? rawParent : null;

    const res = await sql.query(
      `INSERT INTO referrals (code, owner_uid, owner_username, parent_code, created_at)
       SELECT $1, $2, $3, $4, $5::timestamptz
       WHERE EXISTS (SELECT 1 FROM users WHERE uid = $2)
       ON CONFLICT (code) DO UPDATE SET
         owner_uid = EXCLUDED.owner_uid,
         owner_username = EXCLUDED.owner_username,
         parent_code = EXCLUDED.parent_code
       RETURNING code`,
      [code, ownerUid, ownerUsername, parentCode, safeIso(row.createdAt)],
    );
    return res.length > 0;
  }

  if (table === 'team_members') {
    const uid = safeStr(row.uid, 128);
    const username = normalizeUsername(row.username);
    const phone = normalizePhone(row.phone);
    const fullName = safeStr(row.fullName, 80);
    if (!uid || !username || !phone || !fullName) return false;
    const email = safeStr(row.email, 120) || `${username}@adscentertz.site`;
    const invitedByCode = normalizeUsername(row.invitedByCode) || null;
    const u1 = safeStr(row.upline1Uid, 128) || null;
    const u2 = safeStr(row.upline2Uid, 128) || null;
    const u3 = safeStr(row.upline3Uid, 128) || null;

    const res = await sql.query(
      `INSERT INTO team_members (
        uid, username, full_name, phone, email, package_id, activation_status,
        invited_by_code, upline1_uid, upline2_uid, upline3_uid, created_at, updated_at
      )
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::timestamptz,$13::timestamptz
      WHERE EXISTS (SELECT 1 FROM users WHERE uid = $1)
      ON CONFLICT (uid) DO UPDATE SET
        full_name = EXCLUDED.full_name,
        phone = EXCLUDED.phone,
        email = EXCLUDED.email,
        package_id = EXCLUDED.package_id,
        activation_status = EXCLUDED.activation_status,
        invited_by_code = EXCLUDED.invited_by_code,
        upline1_uid = EXCLUDED.upline1_uid,
        upline2_uid = EXCLUDED.upline2_uid,
        upline3_uid = EXCLUDED.upline3_uid,
        updated_at = EXCLUDED.updated_at
      RETURNING uid`,
      [
        uid,
        username,
        fullName,
        phone,
        email,
        normalizePkg(row.packageId),
        normalizeStatus(row.activationStatus),
        invitedByCode,
        u1,
        u2,
        u3,
        safeIso(row.createdAt),
        safeIso(row.updatedAt ?? row.createdAt),
      ],
    );
    return res.length > 0;
  }

  if (table === 'commissions') {
    const id = safeStr(row.id, 160);
    const recipientUid = safeStr(row.recipientUid, 128);
    const buyerUid = safeStr(row.buyerUid, 128);
    const buyerUsername = normalizeUsername(row.buyerUsername);
    const amount = safeNum(row.amount, 0);
    const level = row.level === 2 ? 2 : row.level === 3 ? 3 : 1;
    if (!id || !recipientUid || !buyerUid || recipientUid === buyerUid || !buyerUsername || amount <= 0) {
      return false;
    }
    const orderId = safeStr(row.orderId, 64) || 'LEGACY';
    const status = row.status === 'claimed' ? 'claimed' : 'earned';
    const claimedAt = row.claimedAt ? safeIso(row.claimedAt) : null;

    const res = await sql.query(
      `INSERT INTO commissions (
        id, recipient_uid, buyer_uid, buyer_username, package_id, level, amount, order_id, status, created_at, claimed_at
      )
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz,$11::timestamptz
      WHERE EXISTS (SELECT 1 FROM users WHERE uid = $2) AND EXISTS (SELECT 1 FROM users WHERE uid = $3)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        claimed_at = EXCLUDED.claimed_at
      RETURNING id`,
      [
        id,
        recipientUid,
        buyerUid,
        buyerUsername,
        normalizePkg(row.packageId),
        level,
        amount,
        orderId,
        status,
        safeIso(row.createdAt),
        claimedAt,
      ],
    );
    return res.length > 0;
  }

  if (table === 'withdrawals') {
    const id = safeStr(row.id, 64);
    const userId = safeStr(row.userId, 128);
    const phone = normalizePhone(row.phone);
    const amount = safeNum(row.amount, 0);
    if (!id || !userId || !phone || amount <= 0) return false;
    const fee = row.fee === null || row.fee === undefined ? null : safeNum(row.fee, 0);
    const netAmount = row.netAmount === null || row.netAmount === undefined ? null : safeNum(row.netAmount, 0);
    const payoutSource = row.payoutSource === 'video_special' ? 'video_special' : 'referral';
    const status =
      row.status === 'approved'
        ? 'approved'
        : row.status === 'cancelled'
          ? 'cancelled'
          : 'pending';

    const res = await sql.query(
      `INSERT INTO withdrawals (
        id, user_id, amount, fee, net_amount, payout_source, phone, status, created_at
      )
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz
      WHERE EXISTS (SELECT 1 FROM users WHERE uid = $2)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status
      RETURNING id`,
      [
        id,
        userId,
        amount,
        fee,
        netAmount && netAmount > 0 ? netAmount : null,
        payoutSource,
        phone,
        status,
        safeIso(row.createdAt),
      ],
    );
    return res.length > 0;
  }

  if (table === 'public_payouts') {
    const id = safeStr(row.id, 64);
    const memberName = safeStr(row.memberName, 80);
    const maskedPhone = safeStr(row.maskedPhone, 24);
    const amount = safeNum(row.amount, 0);
    if (!id || memberName.length < 2 || !maskedPhone || amount <= 0) return false;

    await sql.query(
      `INSERT INTO public_payouts (id, member_name, masked_phone, amount, created_at)
       VALUES ($1,$2,$3,$4,$5::timestamptz)
       ON CONFLICT (id) DO UPDATE SET
         member_name = EXCLUDED.member_name,
         masked_phone = EXCLUDED.masked_phone,
         amount = EXCLUDED.amount`,
      [id, memberName, maskedPhone, amount, safeIso(row.createdAt)],
    );
    return true;
  }

  if (table === 'phone_ref_locks') {
    const id = safeStr(row.id, 64).toLowerCase();
    const sponsorCodeRaw = safeStr(row.sponsorCode, 24).toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(id)) return false;
    if (sponsorCodeRaw !== '__none__' && !/^[a-z0-9_]{3,24}$/.test(sponsorCodeRaw)) return false;

    await sql.query(
      `INSERT INTO phone_ref_locks (id, sponsor_code, locked_at, updated_at)
       VALUES ($1,$2,$3::timestamptz,$4::timestamptz)
       ON CONFLICT (id) DO UPDATE SET
         sponsor_code = EXCLUDED.sponsor_code,
         updated_at = EXCLUDED.updated_at`,
      [id, sponsorCodeRaw, safeIso(row.lockedAt), safeIso(row.updatedAt ?? row.lockedAt)],
    );
    return true;
  }

  return false;
}

export async function importNeonBatchAsync(table, rows) {
  if (!isNeonConfigured()) {
    return { ok: false, configured: false, error: 'DATABASE_URL haijawekwa kwenye Vercel/Server.' };
  }
  if (!ALLOWED_TABLES.includes(table) || table === 'app_kv') {
    return { ok: false, configured: true, error: 'Jedwali (table) haliruhusiwi.' };
  }
  if (!Array.isArray(rows) || rows.length > 250) {
    return { ok: false, configured: true, error: 'Idadi ya safu kwa kila kundi inapaswa kuwa 1 hadi 250.' };
  }

  const sql = getSqlClient();
  let inserted = 0;
  let skipped = 0;
  let sampleError = null;

  const CONCURRENCY = 8;
  for (let i = 0; i < rows.length; i += CONCURRENCY) {
    const chunk = rows.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(chunk.map((row) => upsertSingleRow(sql, table, row)));
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) {
        inserted += 1;
      } else {
        skipped += 1;
        if (r.status === 'rejected' && !sampleError) {
          sampleError = sanitizeDbError(r.reason);
        }
      }
    }
  }

  return {
    ok: true,
    table,
    inserted,
    skipped,
    ...(sampleError ? { sampleError } : {}),
  };
}
