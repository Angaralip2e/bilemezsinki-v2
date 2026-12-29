import fs from 'node:fs';
import { parseCsvRows } from '../src/services/bilemezsinkiBridgeService.js';

function getArg(args, name, fallback = '') {
  const idx = args.indexOf(name);
  return (idx >= 0 && args[idx + 1]) ? args[idx + 1] : fallback;
}

async function runCli() {
  const args = process.argv.slice(2);
  const filePath = getArg(args, '--file');
  const baseUrl = getArg(args, '--url', 'http://localhost:4040').replace(/\/+$/, '');
  const maxChPerUser = Number(getArg(args, '--max-ch', '5000')) || 5000;
  const chunkSize = Math.max(1, Math.min(1000, Number(getArg(args, '--chunk', '500')) || 500));
  const dryRun = args.includes('--dry-run');
  const adminKey = process.env.ADMIN_API_KEY || '';

  if (!filePath || !fs.existsSync(filePath)) {
    console.error('Kullanım: ADMIN_API_KEY=... node scripts/import-cli.js --file users.csv [--url http://localhost:4040] [--max-ch 5000] [--dry-run]');
    process.exitCode = 1;
    return;
  }
  if (!adminKey) {
    console.error('ADMIN_API_KEY ortam değişkeni tanımlı olmalıdır.');
    process.exitCode = 1;
    return;
  }

  const rawText = fs.readFileSync(filePath, 'utf8').trim();
  const rows = (rawText.startsWith('[') || rawText.startsWith('{'))
    ? (() => {
      const parsed = JSON.parse(rawText);
      return Array.isArray(parsed) ? parsed : (Array.isArray(parsed.rows) ? parsed.rows : [parsed]);
    })()
    : parseCsvRows(rawText);

  if (!rows.length) {
    console.error('Dosyada aktarılacak satır bulunamadı.');
    process.exitCode = 1;
    return;
  }

  let totalCreated = 0;
  let totalUpdated = 0;
  let totalInvalid = 0;
  let totalCh = 0;

  for (let i = 0; i < rows.length; i += chunkSize) {
    const batch = rows.slice(i, i + chunkSize);
    const resp = await fetch(`${baseUrl}/api/admin/bridge/import-users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Key': adminKey
      },
      body: JSON.stringify({ rows: batch, dryRun, maxChPerUser, sourceLabel: 'import-cli' })
    });
    const res = await resp.json().catch(() => ({ ok: false, reason: `HTTP ${resp.status}` }));
    if (!resp.ok || !res.ok) {
      console.error(`Parça ${Math.floor(i / chunkSize) + 1} başarısız: ${res.reason || resp.status}`);
      process.exitCode = 1;
      return;
    }
    totalCreated += res.createdCount || 0;
    totalUpdated += res.updatedCount || 0;
    totalInvalid += res.skippedInvalidCount || 0;
    totalCh += res.totalImportedCh || 0;
    console.log(`[Parça ${Math.floor(i / chunkSize) + 1}] ${batch.length} satır işlendi (${dryRun ? 'Dry-Run' : 'Yazıldı'})`);
  }

  console.log(`\nÖzet (${dryRun ? 'ÖNİZLEME / DRY-RUN' : 'AKTARIM TAMAMLANDI'}):`);
  console.log(`Toplam Satır: ${rows.length} | Yeni: ${totalCreated} | Güncellenen: ${totalUpdated} | Geçersiz: ${totalInvalid} | Toplam CH: ${totalCh} | Üretilen USD: $0.00`);
}

if (process.argv[1] && process.argv[1].endsWith('import-cli.js')) {
  runCli();
}
