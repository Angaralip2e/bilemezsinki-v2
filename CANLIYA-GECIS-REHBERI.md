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
| **1. Patron Kasası Kilidi** | Admin Kasa, net kâr ve sponsor başvurularını normal oyunculardan gizler | Kendiniz güçlü bir şifre belirlersiniz | `ADMIN_API_KEY=...` |
| **2. Offerwall & Anket** | Oyun görevi / anket tamamlandıkça kasaya gerçek \$ girer (%50 net kâr) | **BitLabs, CPX Research, Torox, AyeT-Studios** | `OFFERWALL_SECRET=...` *(S2S Postback URL: `https://siteniz.com/api/postback/offerwall`)* |
| **3. Ödüllü Video Reklam** | Günlük 15 video & 5 çark izlendikçe reklam geliri yazar (%50 net kâr) | **Google AdSense / AdMob / Unity / Appodeal** | `REWARDED_VIDEO_TAG_ID=...` |
| **4. Spor Fikstür & E-Pin** | Telifsiz canlı maç skorları ve Valorant VP / Steam kodu teslimatı | **API-Football / Sportmonks** + resmi E-Pin tedarikçisi | `SPORTS_API_KEY=...` ve `EPIN_PROVIDER_API_KEY=...` |

> **Önemli:** Üçüncü parti kulüp ve lig logoları **asla eklenmemelidir** (`ZERO_THIRD_PARTY_LOGOS` kuralı). Yalnızca metin bazlı maç/fikstür verisi kullanılır.

---

## 4. Sırbistan Şirket & Yasal Kontrol Listesi

- **İlk Aşama (`KP_MODE=virtual`):**
  - Kullanıcıdan para yatırımı **yoktur** (%100 ücretsiz katılım).
  - Kazançlar yalnızca **Sanal KP** ve **CH** üzerinden dijital kod (`/shop` E-Pin) olarak verilir.
- **İkinci Aşama (Sırbistan `d.o.o.` Şirketi & Onay Sonrası):**
  - Avukat onayı tamamlandıktan sonra `.env` içinde `KP_MODE=onchain` aktif edilir.
  - Çekim öncesi **+18 KYC** ve **APML çoklu hesap/AML kontrolü** sunucuda zaten zorunlu kilitli olarak hazırdır.
  - PostgreSQL içindeki `audit_log_10y` tablosunun (silinemez 10 yıllık yasal kayıt defteri) haftalık otomatik yedeğini buluta (S3/Backblaze) alın.
