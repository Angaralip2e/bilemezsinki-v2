# Bilemezsinki 2.0 — Kasa Korumalı Tahmin & CH/KP Ödül Altyapısı

Sırbistan Dijital Varlıklar Yasası (*Zakon o digitalnoj imovini*) ve 10 yıllık AML/CFT kayıt saklama kurallarına uyumlu, **%50–%55+ kasa net kâr marjlı**, ligsiz tek küresel sıralamalı ve **CH + KP (sanal çevrim)** çift birimli tam sistem.

## Hızlı Başlatma

### 1. Yerel Çalıştırma (Sıfır Bağımlılık)
```bash
npm test
npm start
# Web arayüzü ve API: http://localhost:4040
```

### 2. Docker + PostgreSQL 16 ile Canlı Kurulum
```bash
cp .env.example .env
docker compose up -d --build
```
- PostgreSQL 16 açılırken `db/schema.sql` (10 yıllık değiştirilemez `audit_log_10y` + trigger dahil) otomatik yüklenir.
- `KP_MODE=virtual` ayarıyla `KP` çevrimi şimdilik %100 sanal çalışır; Sırbistan şirket onayı sonrası gerçek token/kripto çevrimine açılabilir.

## Ana API Uç Noktaları
- `GET /` — Zenginleştirilmiş Bilemezsinki 2.0 Web Arayüzü
- `GET /widget.js` — Mevcut siteye tek satır embed betiği
- `GET /api/health` & `GET /api/state` — Sağlık, sıralama, turlar ve kasa özeti
- `GET /api/market/prices` — Canlı Binance BTC/ETH/SOL/TON fiyatları
- `POST /api/rounds/play` — 7/24 Kripto tahmini (+2x Turbo)
- `POST /api/copy-coupon` — PRO Tahminci Kopya Kupon
- `POST /api/webhook/coupon-settled` — HMAC-SHA256 imzalı kupon webhook’u (+Kupon Kalkanı)
- `POST /api/postback/offerwall` — HMAC-SHA256 imzalı Offerwall/Anket S2S Postback (+Chargeback)
- `POST /api/growth/convert-kp` — Sanal `KP → CH` çevrimi
- `POST /api/growth/spin-wheel` & `POST /api/growth/streak-freeze` — Günlük Çark & Seri Kurtarma
- `POST /api/growth/referral` & `GET /api/growth/clans` — %25 Partner Referans & Klan Savaşı
- `GET /api/shop/catalog` & `POST /api/shop/redeem` — 2× Kâr Kilitli Ödül Mağazası
- `POST /api/kyc/verify` & `GET /api/admin/apml-report` — +18 KYC ve Sırbistan APML/10Y Audit Raporu
