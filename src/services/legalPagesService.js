const UPDATED_AT = '2026-12-29';

export const LEGAL_DOCUMENTS = {
  'kullanim-sartlari': {
    slug: 'kullanim-sartlari',
    title: 'Kullanım Şartları',
    enTitle: 'Terms of Use',
    badge: 'Free-to-Play · Sıfır Depozito',
    updatedAt: UPDATED_AT,
    summary: 'Bilemezsinki 2.0 %100 ücretsiz tahmin ve ödül platformudur; kullanıcıdan para yatırma veya ücretli VIP güç satışı kabul edilmez.',
    sections: [
      {
        heading: '1. %100 Ücretsiz (Free-to-Play) Katılım Modeli',
        body: 'Bilemezsinki 2.0 üzerinde kripto ve spor tahminleri, günlük çark, görevler ve turnuvalar tamamen ücretsizdir. Kullanıcıdan hiçbir şekilde para yatırma, depozito, bahis bakiyesi veya ücretli VIP güç çarpanı talep edilmez.'
      },
      {
        heading: '2. CH ve Sanal KP Birimlerinin Niteliği',
        body: 'CH (Cep Harçlığı) yalnızca platform içi kozmetik, mini çekiliş ve uygun E-Pin mağaza ödüllerinde kullanılan uygulama içi birimdir. KP (Kazanç/Kripto Puanı) mevcut aşamada "virtual" (sanal) moddadır; zincir üstü ödeme yalnızca Sırbistan şirket lisansı ve +18 KYC süreçleri tamamlandıktan sonra etkinleştirilebilir.'
      },
      {
        heading: '3. Offerwall / CPA Güvenlik Beklemesi (Hold) ve Geri Çekim (Clawback)',
        body: 'Reklam veren ve Offerwall / Direct CPA partner görevlerinden kazanılan yüksek tutarlı ödüller, dolandırıcılık ve iptal riskine karşı 14–30 gün güvenlik beklemesine (Hold) alınır. Partner tarafından iptal edilen veya chargeback bildirilen dönüşümlerde ilgili ödül otomatik geri çekilir (clawback).'
      },
      {
        heading: '4. Hile, Çoklu Hesap ve Suistimal Yasağı',
        body: 'Bot kullanımı, çoklu hesap açma, VPN/proxy ile bölge manipülasyonu, emülatör veya sahte yönlendirme (referral) tespit edilmesi halinde ilgili hesaplar geçici veya kalıcı olarak askıya alınır ve bekleyen ödüller iptal edilir. Gelecekteki lisanslı çekimler +18 kimlik doğrulamasına (KYC) tabidir.'
      }
    ]
  },
  gizlilik: {
    slug: 'gizlilik',
    title: 'Gizlilik Politikası (KVKK & GDPR)',
    enTitle: 'Privacy Policy (KVKK & GDPR)',
    badge: 'KVKK · GDPR · APML',
    updatedAt: UPDATED_AT,
    summary: 'Kişisel veriler yalnızca hizmetin güvenliği, hile önleme ve yasal denetim yükümlülükleri kapsamında asgari düzeyde işlenir; üçüncü taraflara satılmaz.',
    sections: [
      {
        heading: '1. İşlenen Asgari Veriler',
        body: 'Hizmetin yürütülmesi için kullanıcı adı, e-posta adresi (verildiğinde), imzalı oturum jetonu, Cloudflare Turnstile doğrulama sonucu, yalnızca anti-hile ve çoklu hesap tespiti amacıyla cihaz parmak izi/IP özeti ile Offerwall ve Direct CPA S2S işlem kimlikleri işlenir.'
      },
      {
        heading: '2. Veri İşleme Amaçları ve Güvenlik',
        body: 'Veriler; oturum güvenliği, bot ve sahte trafik engelleme, ödül doğruluğunun S2S imza ile kanıtlanması ve kullanıcı hesap haklarının korunması amacıyla işlenir. İstek hız limitleri ve güvenlik başlıkları (X-Content-Type-Options, X-Frame-Options) tüm uç noktalarda uygulanır.'
      },
      {
        heading: '3. 10 Yıllık Denetim Zinciri Saklama (APML Uyumu)',
        body: 'Sırbistan kara para aklamanın önlenmesi (APML) çerçevesine uyum amacıyla finansal ödül, dağıtım bloğu ve çekim kayıtları değiştirilemez denetim zincirinde 10 yıl süreyle saklanır. Ham E-Pin kodları denetim günlüklerine yazılmaz.'
      },
      {
        heading: '4. Kullanıcı Hakları ve İletişim',
        body: 'KVKK ve GDPR kapsamında kullanıcılar verilerine erişme, düzeltme, silme (yasal saklama yükümlülüğü dışındaki veriler için) ve işleme itiraz etme hakkına sahiptir. Tüm başvurular için iletişim: destek@bilemezsinki.com.'
      }
    ]
  },
  uyum: {
    slug: 'uyum',
    title: 'Sırbistan Uyum, Adil Oyun & Telif Garantisi',
    enTitle: 'Serbia Compliance, Fair Play & Copyright',
    badge: 'ZERO_THIRD_PARTY_LOGOS',
    updatedAt: UPDATED_AT,
    summary: 'Bilemezsinki 2.0, Sırbistan dijital varlık ve şans oyunları mevzuatına uyumlu sıfır depozito ilkesiyle ve üçüncü taraf logosu içermeyen özgün görsellerle çalışır.',
    sections: [
      {
        heading: '1. Sırbistan Mevzuatı Çerçevesi',
        body: 'Platform tasarımı Sırbistan Law on Digital Assets ve Law on Games of Chance ilkeleri gözetilerek yapılandırılmıştır. Kullanıcıdan para toplanmadığı ve kaybedilebilir bahis parası bulunmadığı için klasik şans oyunu yerine reklam destekli ücretsiz tahmin ve ödül modeli uygulanır.'
      },
      {
        heading: '2. ZERO_THIRD_PARTY_LOGOS Telif Garantisi',
        body: 'Bilemezsinki 2.0 içerisinde üçüncü taraf spor kulübü, lig, federasyon, oyun yayıncısı veya ticari marka logoları izinsiz kullanılmaz. Tüm kapak görselleri, ikonlar ve vektör varlıklar platforma özel özgün tasarımlardır.'
      },
      {
        heading: '3. Kasa Zırhı ve Ödeme Gücü İlkesi',
        body: 'Tüm CH ve KP havuzları yalnızca doğrulanmış dış reklam, Offerwall, Direct CPA ve B2B sponsorluk gelirlerinden ayrılan ayrık bütçelerle finanse edilir. E-Pin mağaza teslimatlarında 4× brüt gelir kilidi, canlı %7.5 CH fonu kontrolü ve canlı kasa stok kilidi uygulanır.'
      },
      {
        heading: '4. Adil Oyun ve Şeffaf Blok Dağıtımı',
        body: 'Küresel havuz her 10 dakikada bir otomatik blok zamanlayıcısıyla tüm uygun katılımcılar arasında şeffaf güç payına göre dağıtılır. Şüpheli veya manipülatif etkinlikler güven skoru denetiminden geçirilerek dürüst oyuncular korunur.'
      }
    ]
  }
};

export function listLegalDocuments() {
  return Object.values(LEGAL_DOCUMENTS).map(doc => ({
    slug: doc.slug,
    title: doc.title,
    enTitle: doc.enTitle,
    badge: doc.badge,
    updatedAt: doc.updatedAt,
    summary: doc.summary
  }));
}

export function getLegalDocument(slug) {
  const clean = String(slug || '').trim().toLowerCase();
  if (!clean || !Object.prototype.hasOwnProperty.call(LEGAL_DOCUMENTS, clean)) {
    return null;
  }
  return LEGAL_DOCUMENTS[clean];
}

function escapeHtmlSafe(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderLegalPageHtml(doc) {
  const tabsHtml = Object.values(LEGAL_DOCUMENTS).map(item => {
    const active = item.slug === doc.slug;
    return `<a class="tab${active ? ' active' : ''}" href="/yasal/${encodeURIComponent(item.slug)}">${escapeHtmlSafe(item.title)}</a>`;
  }).join('');

  const sectionsHtml = (doc.sections || []).map(sec => `
    <section class="sec">
      <h2>${escapeHtmlSafe(sec.heading)}</h2>
      <p>${escapeHtmlSafe(sec.body)}</p>
    </section>
  `).join('');

  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlSafe(doc.title)} | Bilemezsinki 2.0</title>
  <meta name="description" content="${escapeHtmlSafe(doc.summary)}" />
  <style>
    body{margin:0;background:#0a0d12;color:#f1f5f9;font-family:Inter,system-ui,-apple-system,sans-serif;padding:24px;line-height:1.6;}
    .wrap{max-width:880px;margin:0 auto;}
    .topbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;}
    .back{color:#5eead4;text-decoration:none;font-size:13px;font-weight:600;}
    .back:hover{text-decoration:underline;}
    .tabs{display:flex;flex-wrap:wrap;gap:8px;}
    .tab{padding:7px 12px;border-radius:10px;border:1px solid #263042;background:#11161f;color:#cbd5e1;text-decoration:none;font-size:12px;font-weight:600;}
    .tab.active{background:rgba(13,148,136,0.18);border-color:rgba(45,212,191,0.45);color:#5eead4;}
    .card{background:#11161f;border:1px solid #263042;border-radius:18px;padding:26px;}
    .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid rgba(45,212,191,.35);background:rgba(13,148,136,.15);color:#5eead4;margin-bottom:10px;}
    h1{margin:4px 0 8px;font-size:24px;color:#f8fafc;}
    .lead{margin:0 0 18px;color:#94a3b8;font-size:14px;}
    .meta{font-size:12px;color:#64748b;margin-bottom:18px;}
    .sec{background:#0d121a;border:1px solid #1e293b;border-radius:12px;padding:16px;margin-bottom:12px;}
    .sec h2{margin:0 0 6px;font-size:15px;color:#e2e8f0;}
    .sec p{margin:0;color:#cbd5e1;font-size:13.5px;}
    .foot{text-align:center;color:#64748b;font-size:12px;margin-top:18px;}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="topbar">
      <a class="back" href="/">← Bilemezsinki 2.0 Ana Sayfa</a>
      <nav class="tabs" aria-label="Yasal Belgeler">${tabsHtml}</nav>
    </div>
    <main class="card">
      <span class="badge">${escapeHtmlSafe(doc.badge)}</span>
      <h1>${escapeHtmlSafe(doc.title)}</h1>
      <p class="lead">${escapeHtmlSafe(doc.summary)}</p>
      <div class="meta">${escapeHtmlSafe(doc.enTitle)} · Son Güncelleme: ${escapeHtmlSafe(doc.updatedAt)} · İletişim: destek@bilemezsinki.com</div>
      ${sectionsHtml}
    </main>
    <footer class="foot">Bilemezsinki 2.0 · %100 Ücretsiz · Yatırımsız · ZERO_THIRD_PARTY_LOGOS</footer>
  </div>
</body>
</html>`;
}
