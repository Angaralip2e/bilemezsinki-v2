# Bilemezsinki 2.0 — Adım Adım Canlıya Geçiş Rehberi

Bu rehber, projenin test ortamından çıkıp gerçek kullanıcıların gireceği canlı domaine (`bilemezsinki.com` veya yeni domain) taşınması için gereken **tüm pratik adımları** sade Türkçe ile özetler.

---

## 1. Sunucu (VPS) & Tek Komutla Çalıştırma

Önerilen minimum sunucu: **2 vCPU / 4 GB RAM / 40 GB SSD Ubuntu 24.04 VPS** (Hetzner, Contabo, DigitalOcean vb. — aylık ~\$6–\$10).

Sunucuda sırasıyla şu komutları çalıştırın:

```bash
git clone https://github.com/Angaralip2e/bilemezsinki-v2.git
cd bilemezsinki-v2
cp .env.example .env
nano .env   # Aşağıdaki şifreleri ve anahtarları doldurun
docker compose up -d --build
```

Çalıştığını doğrulamak için:
```bash
curl http://localhost:4040/api/health
```
`{"ok":true,"status":"healthy","schedulerActive":true,...}` dönüyorsa sunucu, PostgreSQL veritabanı ve **10 dakikalık otomatik blok dağıtım zamanlayıcısı** canlı olarak çalışıyor demektir.

---

## 2. Domain, Ücretsiz SSL ve Bot Koruması (Cloudflare)

1. Domain DNS yönetimini **Cloudflare**'e alın (ücretsiz plan yeterlidir).
2. `A` kaydı oluşturup sunucu IP adresinizi yazın (**Proxy: Turuncu Bulut** açık olsun).
3. Cloudflare panelinde **SSL/TLS → Flexible veya Full (Strict)** açın (otomatik HTTPS).
4. **Security → Bots → Bot Fight Mode** özelliğini açın (sahte bot trafiğine karşı ilk kalkan).
5. Sunucuda `nginx` veya `Caddy` ile `443 (HTTPS) → http://127.0.0.1:4040` yönlendirmesi yapın.

---

## 3. Gerçek Para Kazandıran 4 Dış Anahtar (`.env` Dosyası)

Site şu an kendi içinde eksiksiz çalışır; **gerçek dolar akışı** başlaması için anlaşma yaptığınız ağlardan alacağınız anahtarları `.env` dosyasına girmeniz yeterlidir:

| Kanal | Ne İşe Yarar? | Önerilen Sağlayıcılar | `.env` Satırı |
| :--- | :--- | :--- | :--- |
| **1. Patron Kasası Kilidi** | Admin Kasa, net kâr, göç aracı ve güvenlik kayıtlarını oyunculardan gizler | Kendiniz güçlü bir şifre belirlersiniz | `ADMIN_API_KEY=...` |
| **2. Offerwall & Anket** | Oyun görevi / anket tamamlandıkça kasaya gerçek \$ girer (**%60 net kâr**, %10 rezerv, %22.5 KP havuzu, %7.5 CH & Partner fonu; 14–30 gün Hold) | **BitLabs, CPX Research, Torox** | `OFFERWALL_SECRET`, `BITLABS_SECRET`, `CPX_SECRET`, `TOROX_SECRET` |
| **3. Ödüllü Video Reklam** | Günlük 15 video & 5 çark izlendikçe reklam geliri yazar (**%65 net kâr**, %10 rezerv, %17.5 KP havuzu, %7.5 CH & Partner fonu) | **Google AdSense / AdMob / Unity / Appodeal** | `REWARDED_VIDEO_TAG_ID=...`, `AD_SSV_SECRET=...` |
| **4. Spor Fikstür & E-Pin** | Telifsiz canlı maç skorları (`ZERO_THIRD_PARTY_LOGOS`) ve 4× fon kilitli E-Pin teslimatı | **API-Football / özel metin JSON akışı** + resmi E-Pin tedarikçisi | `SPORTS_API_KEY=...`, `SPORTS_FEED_URL=...`, `EPIN_PROVIDER_API_KEY=...` |

> **Önemli:** Üçüncü parti kulüp ve lig logoları **asla eklenmemelidir** (`ZERO_THIRD_PARTY_LOGOS` kuralı). Canlı spor adaptörü `logo/crest/flag/image` alanlarını otomatik temizler ve yalnızca metin bazlı fikstür verisi döndürür.

---

## 3B. Faz 1–3 Canlı Bağlantı Uç Noktaları

- **PostgreSQL Otomatik Senkronizasyon:** `DATABASE_URL` tanımlı ve `pg` paketi kuruluysa (`npm install pg`) sunucu açılışında şemayı otomatik uygular (`db/schema.sql`), son snapshot durumunu geri yükler ve her yazma işleminde kuyruklu olarak kaydeder.
- **Bilemezsinki.com Göç & SSO Köprüsü:**
  - `GET /sso/bilemezsinki` *(tek tıkla tarayıcı geçişi; `302` → `/#sso_token=...`, `Cache-Control: no-store`)*
  - `POST /api/admin/bridge/import-users` *(CSV veya JSON, `dryRun: true` ile önizleme, `maxChPerUser` tavan korumalı, 5 MB limit, karşılıksız USD üretmez)*
  - `POST /api/admin/bridge/import-coupons` *(idempotent geçmiş kupon aktarımı, 5 MB limit)*
  - `GET /api/admin/bridge/status` *(aktarılan üye/kupon sayıları ve hazır uç noktalar)*
  - `POST /api/auth/sso/bilemezsinki` *(HMAC-SHA256 imzalı tek tıkla API geçişi; `bs_<extId>` kimliğiyle aktarılan CH/GP birebir birleşir)*
  - `POST /api/webhook/coupon-settled` *(ana siteden sonuçlanan kupon webhook'u)*
  - Hazır PHP / Node.js / SQL kiti: `integrations/bilemezsinki-kit/`
- **Operasyon CLI Araçları:**
  - `npm run preflight` *(canlı `.env` güvenlik kontrolü; `--strict` ile eksik kritik ayarda hata kodu döner)*
  - `npm run backup` *(snapshot + `SHA-256` özet + 10Y audit zinciri doğrulamalı yedek)*
  - `ADMIN_API_KEY=... npm run import:users -- --file users.csv --url https://siteniz.com --dry-run` *(büyük CSV/JSON dosyalarını 500'lük parçalarla aktarır)*
- **Offerwall Sağlayıcı S2S GET Postback URL'leri:**
  - Genel POST (HMAC-SHA256): `https://siteniz.com/api/postback/offerwall`
  - **BitLabs** GET (HMAC-SHA1): `https://siteniz.com/api/postback/bitlabs`
  - **CPX Research** GET (`MD5(trans_id-secret)`): `https://siteniz.com/api/postback/cpx`
  - **Torox** GET (`MD5(oid-user_id-secret)`): `https://siteniz.com/api/postback/torox`
- **Cloudflare Turnstile & Anti-Hile:** `.env` içinde `TURNSTILE_SITE_KEY` ve `TURNSTILE_SECRET_KEY` doldurulduğunda kayıt/ödül ekranlarında Turnstile otomatik açılır (`GET /api/config/public` yalnızca gizli olmayan istemci anahtarını paylaşır). `REQUIRE_AUTH=true` ve `STRICT_SECURITY=true` ile üretim korumaları aktiftir.

---

## 4. Sırbistan Şirket & Yasal Kontrol Listesi

- **İlk Aşama (`KP_MODE=virtual`):**
  - Kullanıcıdan para yatırımı **yoktur** (%100 ücretsiz katılım).
  - Kazançlar yalnızca **Sanal KP** ve **CH** üzerinden dijital kod (`/shop` E-Pin stok kasası, **4× gelir kilidi** ve **%7.5 CH fonu kilidi**) olarak verilir.
- **İkinci Aşama (Sırbistan `d.o.o.` Şirketi & Onay Sonrası):**
  - Avukat onayı tamamlandıktan sonra `.env` içinde `KP_MODE=onchain` aktif edilir.
  - Çekim öncesi **+18 KYC**, **Trust Score (>=40)** ve **APML çoklu hesap/AML kontrolü** sunucuda zaten zorunlu kilitli olarak hazırdır.
  - PostgreSQL içindeki `audit_log_10y` ve `system_snapshots` tablolarının haftalık otomatik yedeğini buluta (S3/Backblaze) alın.
