-- Bilemezsinki 2.0 — Sirbistan Dijital Varliklar Yasasi (Zakon o digitalnoj imovini)
-- ve AML/CFT 10 Yillik Kayit Saklama Uyumlu PostgreSQL Semasi

CREATE TABLE IF NOT EXISTS users (
  id                TEXT PRIMARY KEY,
  username          TEXT NOT NULL,
  is_pro_predictor  BOOLEAN NOT NULL DEFAULT FALSE,
  streak_days       INTEGER NOT NULL DEFAULT 1,
  base_power        INTEGER NOT NULL DEFAULT 100,
  overclock_pct     INTEGER NOT NULL DEFAULT 0,
  ch_points         INTEGER NOT NULL DEFAULT 0,
  usdt_available    NUMERIC(14, 6) NOT NULL DEFAULT 0,
  usdt_pending      NUMERIC(14, 6) NOT NULL DEFAULT 0,
  last_active_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- +18 Yas ve KYC Dogrulama (Sirbistan AML/CFT uyumu)
CREATE TABLE IF NOT EXISTS kyc_profiles (
  user_id           TEXT PRIMARY KEY REFERENCES users(id),
  birth_date        DATE NOT NULL,
  country_code      CHAR(2) NOT NULL,
  kyc_status        TEXT NOT NULL CHECK (kyc_status IN ('UNVERIFIED', 'PENDING', 'VERIFIED', 'REJECTED')),
  provider_ref      TEXT,
  verified_at       TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotency (Cift webhook / cift postback / cift blok engeli)
CREATE TABLE IF NOT EXISTS processed_events (
  event_id          TEXT PRIMARY KEY,
  event_type        TEXT NOT NULL,
  processed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ayristirilmis Gelir & Kasa Defteri (Segregated Accounting)
CREATE TABLE IF NOT EXISTS revenue_ledger (
  id                BIGSERIAL PRIMARY KEY,
  event_id          TEXT UNIQUE NOT NULL REFERENCES processed_events(event_id),
  channel           TEXT NOT NULL CHECK (channel IN ('offerwall', 'rewarded_video', 'b2b_sponsor')),
  gross_usd         NUMERIC(14, 6) NOT NULL CHECK (gross_usd > 0),
  player_pool_usd   NUMERIC(14, 6) NOT NULL,
  reserve_usd       NUMERIC(14, 6) NOT NULL,
  house_profit_usd  NUMERIC(14, 6) NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Cift Kayitli USDT Defteri
CREATE TABLE IF NOT EXISTS usdt_ledger (
  id                BIGSERIAL PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  delta_available   NUMERIC(14, 6) NOT NULL DEFAULT 0,
  delta_pending     NUMERIC(14, 6) NOT NULL DEFAULT 0,
  reason            TEXT NOT NULL,
  ref_id            TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ligsiz Tek Kuresel Blok Dagitimi
CREATE TABLE IF NOT EXISTS global_blocks (
  block_number        BIGINT PRIMARY KEY,
  distributed_usd     NUMERIC(14, 6) NOT NULL,
  total_network_power BIGINT NOT NULL,
  recipient_count     INTEGER NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Odul Magazasi (VP/Steam/Cekilis) & Lisansli Payout Cikis Kayitlari
CREATE TABLE IF NOT EXISTS redemptions (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id),
  reward_id           TEXT NOT NULL,
  payment_mode        TEXT NOT NULL,
  supplier_cost_usd   NUMERIC(14, 6) NOT NULL,
  delivery_channel    TEXT NOT NULL,
  destination         TEXT NOT NULL,
  status              TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- APML (Sirbistan Kara Para Aklama Onleme) Supheli Islem Bayraklari
CREATE TABLE IF NOT EXISTS aml_flags (
  id                BIGSERIAL PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  risk_score        INTEGER NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  reason            TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'REVIEWED', 'REPORTED_APML', 'CLEARED')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10 YILLIK DEGISTIRILEMEZ AUDIT LOG (Hash-Chained Append-Only)
CREATE TABLE IF NOT EXISTS audit_log_10y (
  seq_id            BIGSERIAL PRIMARY KEY,
  event_type        TEXT NOT NULL,
  actor_id          TEXT,
  payload_json      JSONB NOT NULL,
  prev_hash         TEXT NOT NULL,
  entry_hash        TEXT NOT NULL,
  retain_until      TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '10 years'),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10 yillik audit tablosunda UPDATE ve DELETE yasagi
CREATE OR REPLACE FUNCTION prevent_audit_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_log_10y kayitlari 10 yil boyunca degistirilemez veya silinemez (Sirbistan AML/CFT).';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_no_update ON audit_log_10y;
CREATE TRIGGER trg_audit_no_update
  BEFORE UPDATE OR DELETE ON audit_log_10y
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

-- Faz 2: Gercek Kullanici Kimlik Bilgileri (scrypt hashli)
CREATE TABLE IF NOT EXISTS auth_credentials (
  email             TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  password_hash     TEXT NOT NULL,
  provider          TEXT NOT NULL DEFAULT 'local',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Faz 1: Offerwall 14-30 Gun Guvenlik Beklemesi (Hold / Escrow)
CREATE TABLE IF NOT EXISTS escrow_holds (
  id                TEXT PRIMARY KEY,
  transaction_id    TEXT NOT NULL,
  user_id           TEXT NOT NULL REFERENCES users(id),
  provider          TEXT NOT NULL,
  gross_usd         NUMERIC(14, 6) NOT NULL,
  amount_usd        NUMERIC(14, 6) NOT NULL,
  hold_days         INTEGER NOT NULL,
  status            TEXT NOT NULL,
  release_at        TIMESTAMPTZ NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Faz 1: E-Pin Kod Stok Kasasi (tedarikci PINleri sifrelenmis saklanir)
CREATE TABLE IF NOT EXISTS epin_vault (
  id                  TEXT PRIMARY KEY,
  reward_id           TEXT NOT NULL,
  code_encrypted      TEXT NOT NULL,
  batch_note          TEXT,
  status              TEXT NOT NULL DEFAULT 'AVAILABLE',
  assigned_to_user_id TEXT,
  assigned_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Faz 2: Anti-Hile ve Guvenlik Olaylari
CREATE TABLE IF NOT EXISTS security_events (
  id                 BIGSERIAL PRIMARY KEY,
  event_type         TEXT NOT NULL,
  user_id            TEXT,
  ip_address         TEXT,
  device_fingerprint TEXT,
  reason             TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Faz 2: Atomik Sistem Snapshot (PostgreSQL adaptor kaydi)
CREATE TABLE IF NOT EXISTS system_snapshots (
  snapshot_key      TEXT PRIMARY KEY,
  payload_json      JSONB NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
