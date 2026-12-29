# bilemezsinki.com → Bilemezsinki 2.0 (5 Dakikalık Entegrasyon Kiti)

Bu klasördeki dosyalar mevcut `bilemezsinki.com` sunucunuzun yeni 2.0 sistemine **sıfır kesinti** ve **şifre taşımadan** bağlanması içindir.

## 1. Kullanıcıları Aktarma (Tek Seferlik — Kasa Zırhlı)
1. [`export-mysql-template.sql`](./export-mysql-template.sql) içindeki 1. sorguyu kendi veritabanınızda çalıştırın (`password` kolonu asla alınmaz) ve `users.csv` olarak kaydedin.
2. Önce deneme (**Dry-Run** — hiçbir veriyi değiştirmez):
   ```bash
   ADMIN_API_KEY="GIZLI_ADMIN_SIFRENIZ" npm run import:users -- --file users.csv --url https://yeni-alan-adiniz.com --dry-run
   ```
3. Önizleme doğruysa `--dry-run` bayrağını kaldırarak aktarın:
   ```bash
   ADMIN_API_KEY="GIZLI_ADMIN_SIFRENIZ" npm run import:users -- --file users.csv --url https://yeni-alan-adiniz.com
   ```
   > **Not:** Aktarım sırasında asla karşılıksız USD / KP üretilmez; kişi başı CH tavanı (`--max-ch 5000`) otomatik uygulanır.

## 2. Tek-Tık Tarayıcı SSO (Üyeler Tekrar Şifre Girmeden Geçsin)
- PHP kullanıyorsanız [`bilemezsinki-sso-webhook.php`](./bilemezsinki-sso-webhook.php) dosyasını ekleyin ve üye panelinde bir **"2.0 Ödül Alanına Geç"** butonu için `bs_create_sso_url(...)` çıktısını kullanın.
- Node.js kullanıyorsanız [`bilemezsinki-sso-webhook.mjs`](./bilemezsinki-sso-webhook.mjs) içindeki `createBilemezsinkiSsoUrl(...)` fonksiyonunu çağırın.
- Kullanıcı bu linke tıkladığında sunucu imzayı `±300 sn` anti-replay kontrolüyle doğrular ve `302` ile `/#sso_token=...` üzerinden doğrudan **aktarılan `bs_<id>` hesabına** giriş yaptırır. Tarayıcı tokenı `localStorage`'a kaydedip adres çubuğundan hash parçasını anında temizler.

## 3. Kupon Sonuçlandırma Webhook'u
- Ana sitede bir kupon sonuçlandığında `bs_send_coupon_settled_webhook(...)` (PHP) veya `sendCouponSettledWebhook(...)` (Node.js) fonksiyonunu çağırın.
- İstek `X-Bilemezsinki-Signature` (HMAC-SHA256) ile imzalı olarak `POST /api/webhook/coupon-settled` ucuna gider.
