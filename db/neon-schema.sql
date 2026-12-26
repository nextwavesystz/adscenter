-- AdsCenter PostgreSQL Schema for Neon (Vercel-ready)
-- Mirrors every entity in firebase-blueprint.json with strict constraints & fast indexes.
-- Paste and run this once inside Neon Console -> SQL Editor.

BEGIN;

CREATE TABLE IF NOT EXISTS users (
  uid                         TEXT PRIMARY KEY,
  username                    TEXT NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,24}$'),
  email                       TEXT CHECK (email IS NULL OR (char_length(email) BETWEEN 5 AND 120)),
  full_name                   TEXT NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 80),
  phone                       TEXT NOT NULL CHECK (phone ~ '^255[67][0-9]{8}$'),
  package_id                  TEXT NOT NULL CHECK (package_id IN ('starter', 'pro', 'vip')),
  activation_status           TEXT NOT NULL DEFAULT 'unpaid' CHECK (activation_status IN ('unpaid', 'pending_payment', 'active')),
  last_order_id               TEXT,
  invited_by_code             TEXT CHECK (invited_by_code IS NULL OR invited_by_code ~ '^[a-z0-9_]{3,24}$'),
  commission_earned           NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (commission_earned >= 0),
  last_claimed_commission_id  TEXT,
  profit                      NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (profit >= 0),
  balance                     NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  watched_ids                 INTEGER[] NOT NULL DEFAULT '{}',
  video_withdraw_allowed      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_activation_status ON users (activation_status);
CREATE INDEX IF NOT EXISTS idx_users_created_at ON users (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone);
CREATE INDEX IF NOT EXISTS idx_users_invited_by_code ON users (invited_by_code) WHERE invited_by_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS referrals (
  code            TEXT PRIMARY KEY CHECK (code ~ '^[a-z0-9_]{3,24}$'),
  owner_uid       TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  owner_username  TEXT NOT NULL CHECK (owner_username ~ '^[a-z0-9_]{3,24}$'),
  parent_code     TEXT CHECK (parent_code IS NULL OR (parent_code ~ '^[a-z0-9_]{3,24}$' AND parent_code <> code)),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_referrals_owner_uid ON referrals (owner_uid);
CREATE INDEX IF NOT EXISTS idx_referrals_parent_code ON referrals (parent_code) WHERE parent_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS team_members (
  uid                TEXT PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
  username           TEXT NOT NULL CHECK (username ~ '^[a-z0-9_]{3,24}$'),
  full_name          TEXT NOT NULL,
  phone              TEXT NOT NULL CHECK (phone ~ '^255[67][0-9]{8}$'),
  email              TEXT NOT NULL,
  package_id         TEXT NOT NULL CHECK (package_id IN ('starter', 'pro', 'vip')),
  activation_status  TEXT NOT NULL CHECK (activation_status IN ('unpaid', 'pending_payment', 'active')),
  invited_by_code    TEXT,
  upline1_uid        TEXT,
  upline2_uid        TEXT,
  upline3_uid        TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_team_members_upline1 ON team_members (upline1_uid) WHERE upline1_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_team_members_upline2 ON team_members (upline2_uid) WHERE upline2_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_team_members_upline3 ON team_members (upline3_uid) WHERE upline3_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_team_members_status ON team_members (activation_status);

CREATE TABLE IF NOT EXISTS commissions (
  id              TEXT PRIMARY KEY,
  recipient_uid   TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  buyer_uid       TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  buyer_username  TEXT NOT NULL CHECK (buyer_username ~ '^[a-z0-9_]{3,24}$'),
  package_id      TEXT NOT NULL CHECK (package_id IN ('starter', 'pro', 'vip')),
  level           SMALLINT NOT NULL CHECK (level IN (1, 2, 3)),
  amount          NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  order_id        TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'earned' CHECK (status IN ('earned', 'claimed')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  claimed_at      TIMESTAMPTZ,
  CONSTRAINT chk_comm_distinct_users CHECK (recipient_uid <> buyer_uid)
);

CREATE INDEX IF NOT EXISTS idx_commissions_recipient ON commissions (recipient_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_commissions_buyer ON commissions (buyer_uid);
CREATE INDEX IF NOT EXISTS idx_commissions_created_at ON commissions (created_at DESC);

CREATE TABLE IF NOT EXISTS withdrawals (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  amount         NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  fee            NUMERIC(14, 2) CHECK (fee IS NULL OR fee >= 0),
  net_amount     NUMERIC(14, 2) CHECK (net_amount IS NULL OR net_amount > 0),
  payout_source  TEXT NOT NULL DEFAULT 'referral' CHECK (payout_source IN ('referral', 'video_special')),
  phone          TEXT NOT NULL CHECK (phone ~ '^255[67][0-9]{8}$'),
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'cancelled')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public_payouts (
  id            TEXT PRIMARY KEY,
  member_name   TEXT NOT NULL CHECK (char_length(member_name) BETWEEN 2 AND 80),
  masked_phone  TEXT NOT NULL,
  amount        NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_public_payouts_created_at ON public_payouts (created_at DESC);

CREATE TABLE IF NOT EXISTS phone_ref_locks (
  id            TEXT PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
  sponsor_code  TEXT NOT NULL CHECK (sponsor_code = '__none__' OR sponsor_code ~ '^[a-z0-9_]{3,24}$'),
  locked_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Optional persistent KV table (keeps Till 61251618 SMS & Admin auth state in Neon if desired)
CREATE TABLE IF NOT EXISTS app_kv (
  key         TEXT PRIMARY KEY,
  value_json  JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMIT;
