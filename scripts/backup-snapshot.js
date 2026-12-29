import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { verifyAuditChain } from '../src/services/auditAndComplianceService.js';

export function createVerifiedBackup({
  snapshotPath = process.env.SNAPSHOT_FILE || path.resolve(process.cwd(), 'data/store-snapshot.json'),
  backupDir = path.resolve(process.cwd(), 'backups')
} = {}) {
  if (!snapshotPath || !fs.existsSync(snapshotPath)) {
    return { ok: false, reason: `Snapshot dosyası bulunamadı: ${snapshotPath}` };
  }

  const rawBuf = fs.readFileSync(snapshotPath);
  let parsed;
  try {
    parsed = JSON.parse(rawBuf.toString('utf8'));
  } catch {
    return { ok: false, reason: 'Snapshot JSON dosyası okunamadı veya bozuk.' };
  }

  const auditCheck = verifyAuditChain({ auditChain: Array.isArray(parsed.auditChain) ? parsed.auditChain : [] });
  const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');

  fs.mkdirSync(backupDir, { recursive: true });
  const isoSafe = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(backupDir, `v2-backup-${isoSafe}.json`);
  const checksumFile = path.join(backupDir, `v2-backup-${isoSafe}.sha256`);

  fs.writeFileSync(backupFile, rawBuf);
  fs.writeFileSync(checksumFile, `${sha256}  ${path.basename(backupFile)}\n`, 'utf8');

  return {
    ok: true,
    backupFile,
    checksumFile,
    sha256,
    auditValid: auditCheck.valid,
    auditCount: auditCheck.entries ?? (parsed.auditChain || []).length,
    userCount: Array.isArray(parsed.users) ? parsed.users.length : 0
  };
}

if (process.argv[1] && process.argv[1].endsWith('backup-snapshot.js')) {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf('--file');
  const dirIdx = args.indexOf('--out-dir');
  const res = createVerifiedBackup({
    snapshotPath: fileIdx >= 0 ? args[fileIdx + 1] : undefined,
    backupDir: dirIdx >= 0 ? args[dirIdx + 1] : undefined
  });
  if (!res.ok) {
    console.error(`Yedekleme başarısız: ${res.reason}`);
    process.exitCode = 1;
  } else {
    console.log(`Yedek oluşturuldu: ${res.backupFile}`);
    console.log(`SHA-256: ${res.sha256}`);
    console.log(`10Y Audit Zinciri: ${res.auditValid ? 'GEÇERLİ' : 'BOZUK'} (${res.auditCount} kayıt) | Üye: ${res.userCount}`);
  }
}
