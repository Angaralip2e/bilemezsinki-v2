-- Bilemezsinki 2.0 — MySQL / MariaDB Goc Disa Aktarim Sablonu
-- DIKKAT: Sifre (password / hash) ve gizli token kolonlari BILEREK haric tutulmustur!
-- Tablo ve kolon adlarini mevcut bilemezsinki.com semasina gore duzenleyin.

-- 1) KULLANICI DISA AKTARIMI (CSV veya JSON -> POST /api/admin/bridge/import-users)
SELECT
  u.id                AS id,
  u.username          AS username,
  u.email             AS email,
  COALESCE(u.ch, 0)   AS ch,
  COALESCE(u.points, 0) AS gp,
  GREATEST(1, COALESCE(u.streak_days, 1)) AS streak,
  CASE WHEN u.is_pro = 1 THEN 1 ELSE 0 END AS is_pro
FROM users u
WHERE u.is_banned = 0
ORDER BY u.id ASC;

-- 2) SONUCLANMIS KUPON DISA AKTARIMI (JSON -> POST /api/admin/bridge/import-coupons)
SELECT
  c.id                    AS id,
  c.user_id               AS user_id,
  UPPER(c.status)         AS status,
  COALESCE(c.total_odds, 1.50) AS totalOdds,
  COALESCE(c.gained_power, 0)  AS gainedPower,
  c.settled_at            AS settledAt,
  c.created_at            AS createdAt
FROM coupons c
WHERE c.status IN ('WON', 'LOST', 'SHIELDED', 'PENDING')
ORDER BY c.id ASC
LIMIT 50000;
