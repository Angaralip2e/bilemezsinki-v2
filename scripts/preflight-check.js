import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_PLACEHOLDERS = [
  'buraya_uzun_gizli_admin_sifresi_yazin',
  'buraya_cok_uzun_rastgele_jwt_anahtari_yazin',
  'bilemezsinki_ana_site_sso_gizli_anahtari',
  'admin_kasa_gizli_sifre_degistir',
  'degistir_guclu_sifre',
  'degistir_uzun_jwt_anahtari',
  'degistir_sso_anahtari',
  'bilemezsinki_dev_jwt_secret',
  'dev_bilemezsinki_secret',
  'dev_offerwall_secret',
  'admin123'
];

export function parseEnvFile(content) {
  const out = {};
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function isPlaceholder(val) {
  const v = String(val || '').trim();
  if (!v) return true;
  return DEFAULT_PLACEHOLDERS.some(p => v === p || v.toLowerCase().includes('degistir'));
}

export function runPreflightChecks(env = process.env, { hasPgDriver = false } = {}) {
  const critical = [];
  const warnings = [];
  const passed = [];

  const adminKey = String(env.ADMIN_API_KEY || '');
  if (isPlaceholder(adminKey) || adminKey.length < 16) {
    critical.push('ADMIN_API_KEY eksik, varsayılan veya 16 karakterden kısa.');
  } else {
    passed.push('ADMIN_API_KEY uzunluk ve benzersizlik kontrolü geçti.');
  }

  const jwtSecret = String(env.JWT_SECRET || '');
  if (isPlaceholder(jwtSecret) || jwtSecret.length < 24) {
    critical.push('JWT_SECRET eksik, varsayılan veya 24 karakterden kısa.');
  } else {
    passed.push('JWT_SECRET uzunluk ve benzersizlik kontrolü geçti.');
  }

  const ssoSecret = String(env.SSO_SECRET || '');
  if (isPlaceholder(ssoSecret) || ssoSecret.length < 16) {
    critical.push('SSO_SECRET eksik, varsayılan veya 16 karakterden kısa.');
  } else {
    passed.push('SSO_SECRET uzunluk ve benzersizlik kontrolü geçti.');
  }

  if (String(env.REQUIRE_AUTH || '') !== 'true') {
    critical.push('REQUIRE_AUTH=true olmalı (canlıda zorunlu oturum kilidi).');
  } else {
    passed.push('REQUIRE_AUTH=true aktif.');
  }

  if (String(env.STRICT_SECURITY || '') !== 'true') {
    critical.push('STRICT_SECURITY=true olmalı (canlıda anti-hile ve sunucu kilidi).');
  } else {
    passed.push('STRICT_SECURITY=true aktif.');
  }

  const cors = String(env.CORS_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const hasHttpsOrigin = cors.some(o => o.startsWith('https://'));
  if (!cors.length || cors.includes('*') || !hasHttpsOrigin) {
    critical.push('CORS_ALLOWED_ORIGINS "*" olamaz ve en az bir https:// alan adı içermelidir.');
  } else {
    passed.push(`CORS_ALLOWED_ORIGINS ${cors.length} güvenli alan adıyla tanımlı.`);
  }

  const kpMode = String(env.KP_MODE || 'virtual').trim();
  if (kpMode !== 'virtual' && kpMode !== 'onchain') {
    critical.push('KP_MODE yalnızca "virtual" veya "onchain" olabilir.');
  } else {
    passed.push(`KP_MODE=${kpMode} geçerli.`);
  }

  if (!env.TURNSTILE_SECRET_KEY || !env.TURNSTILE_SITE_KEY) {
    warnings.push('Cloudflare Turnstile (TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY) henüz tam tanımlı değil.');
  } else {
    passed.push('Cloudflare Turnstile istemci + sunucu anahtarları tanımlı.');
  }

  if (!env.AD_SSV_SECRET) {
    warnings.push('AD_SSV_SECRET boş; ödüllü video reklam SSV replay kilidi henüz pasif.');
  } else {
    passed.push('AD_SSV_SECRET tanımlı.');
  }

  const hasOfferwall = Boolean(env.OFFERWALL_SECRET || env.BITLABS_SECRET || env.CPX_SECRET || env.TOROX_SECRET);
  if (!hasOfferwall) {
    warnings.push('Hiçbir Offerwall gizli anahtarı (OFFERWALL/BITLABS/CPX/TOROX) tanımlı değil.');
  } else {
    passed.push('Offerwall S2S doğrulama anahtarlarından en az biri tanımlı.');
  }

  if (!env.DATABASE_URL) {
    warnings.push('DATABASE_URL boş; sistem atomik JSON snapshot modunda çalışacak.');
  } else if (!hasPgDriver) {
    warnings.push('DATABASE_URL tanımlı fakat `pg` sürücüsü kurulu değil (`npm install pg`).');
  } else {
    passed.push('PostgreSQL bağlantı adresi ve `pg` sürücüsü hazır.');
  }

  return {
    ready: critical.length === 0,
    critical,
    warnings,
    passed
  };
}

async function main() {
  const envPath = path.resolve(process.cwd(), '.env');
  const merged = { ...process.env };
  if (fs.existsSync(envPath)) {
    const fileVars = parseEnvFile(fs.readFileSync(envPath, 'utf8'));
    for (const [k, v] of Object.entries(fileVars)) {
      if (merged[k] === undefined || merged[k] === '') merged[k] = v;
    }
  }

  let hasPgDriver = false;
  try {
    await import('pg');
    hasPgDriver = true;
  } catch {}

  const result = runPreflightChecks(merged, { hasPgDriver });
  const strict = process.argv.includes('--strict');

  console.log('=== Bilemezsinki 2.0 Canlıya Geçiş Ön Kontrol (Preflight) ===');
  console.log(`Durum: ${result.ready ? 'CANLIYA HAZIR' : 'EKSİK KRİTİK AYAR VAR'}`);
  if (result.passed.length) {
    console.log('\n[OK]');
    result.passed.forEach(x => console.log(`  + ${x}`));
  }
  if (result.warnings.length) {
    console.log('\n[UYARI]');
    result.warnings.forEach(x => console.log(`  ! ${x}`));
  }
  if (result.critical.length) {
    console.log('\n[KRİTİK]');
    result.critical.forEach(x => console.log(`  x ${x}`));
  }
  if (strict && !result.ready) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && process.argv[1].endsWith('preflight-check.js')) {
  main();
}
