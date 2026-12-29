import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSystemStore } from '../src/db/store.js';
import { saveStoreSnapshot } from '../src/db/persistence.js';
import { appendAuditLog } from '../src/services/auditAndComplianceService.js';
import { createAddonServer } from '../src/server.js';
import { createBilemezsinkiSsoUrl } from '../integrations/bilemezsinki-kit/bilemezsinki-sso-webhook.mjs';
import { runPreflightChecks } from '../scripts/preflight-check.js';
import { createVerifiedBackup } from '../scripts/backup-snapshot.js';

test('Faz 4 — HTTP guvenlik basliklari, 413 govde siniri ve admin brute-force kaydi calisir', async () => {
  const store = createSystemStore();
  const server = createAddonServer({
    store,
    adminApiKey: 'super_secure_admin_key_1234',
    strictSecurity: true
  });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const htmlResp = await fetch(`${base}/`);
    assert.equal(htmlResp.status, 200);
    assert.equal(htmlResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(htmlResp.headers.get('x-frame-options'), 'DENY');
    assert.equal(htmlResp.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

    const healthResp = await fetch(`${base}/api/health`);
    assert.equal(healthResp.status, 200);
    assert.equal(healthResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthResp.headers.get('x-frame-options'), 'DENY');

    const hugeBody = JSON.stringify({ pad: 'a'.repeat(300 * 1024) });
    const bigResp = await fetch(`${base}/api/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: hugeBody
    });
    assert.equal(bigResp.status, 413);

    const badAdmin = await fetch(`${base}/api/admin/security`, {
      headers: { 'X-Admin-Key': 'wrong_key' }
    });
    assert.equal(badAdmin.status, 401);
    const hasFailedEvent = (store.security?.blockedEvents || []).some(e => e.eventType === 'ADMIN_AUTH_FAILED');
    assert.equal(hasFailedEvent, true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Faz 4 — Tek-tik tarayici SSO handoff (GET /sso/bilemezsinki) ve Node entegrasyon kiti uyumu', async () => {
  const store = createSystemStore();
  const ssoSecret = 'sso_handoff_secret_key_999';
  const jwtSecret = 'jwt_handoff_secret_key_999';
  const server = createAddonServer({ store, ssoSecret, jwtSecret });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const validUrl = createBilemezsinkiSsoUrl({
      v2BaseUrl: base,
      ssoSecret,
      externalUserId: '501',
      username: 'TekTikUye',
      email: 'tektik@bilemezsinki.com',
      nextPath: '/'
    });

    const resp = await fetch(validUrl, { redirect: 'manual' });
    assert.equal(resp.status, 302);
    assert.equal(resp.headers.get('cache-control'), 'no-store');
    assert.equal(resp.headers.get('x-frame-options'), 'DENY');
    const loc = resp.headers.get('location') || '';
    assert.ok(loc.startsWith('/#sso_token=v1.'));

    const token = decodeURIComponent(loc.split('#sso_token=')[1]);
    const meResp = await fetch(`${base}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(meResp.status, 200);
    const meJson = await meResp.json();
    assert.equal(meJson.ok, true);
    assert.equal(meJson.user.id, 'bs_501');
    assert.equal(meJson.user.username, 'TekTikUye');

    const forgedUrl = validUrl.replace(/sig=[^&]+/, 'sig=deadbeef');
    const badResp = await fetch(forgedUrl, { redirect: 'manual' });
    assert.equal(badResp.status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Faz 4 — Preflight kontrolu ve SHA-256 + 10Y audit dogrulamali snapshot yedegi', () => {
  const weak = runPreflightChecks({
    ADMIN_API_KEY: 'admin123',
    JWT_SECRET: 'short',
    SSO_SECRET: '',
    REQUIRE_AUTH: 'false',
    STRICT_SECURITY: 'false',
    CORS_ALLOWED_ORIGINS: '*',
    KP_MODE: 'virtual'
  }, { hasPgDriver: false });
  assert.equal(weak.ready, false);
  assert.ok(weak.critical.length >= 6);

  const strong = runPreflightChecks({
    ADMIN_API_KEY: 'Adm_98a7bc65de43f21098',
    JWT_SECRET: 'Jwt_9876543210abcdef1234567890abcdef',
    SSO_SECRET: 'Sso_1234567890abcdef1234',
    REQUIRE_AUTH: 'true',
    STRICT_SECURITY: 'true',
    CORS_ALLOWED_ORIGINS: 'https://bilemezsinki.com,https://angaralip2e.github.io',
    KP_MODE: 'virtual',
    TURNSTILE_SITE_KEY: 'site_key',
    TURNSTILE_SECRET_KEY: 'secret_key',
    AD_SSV_SECRET: 'ssv_secret',
    BITLABS_SECRET: 'bl_secret'
  }, { hasPgDriver: true });
  assert.equal(strong.ready, true);
  assert.equal(strong.critical.length, 0);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-backup-test-'));
  try {
    const store = createSystemStore();
    appendAuditLog(store, { eventType: 'TEST_EVENT', actorId: 'u_demo', payload: { ok: true } });
    const snapPath = path.join(tmpDir, 'store-snapshot.json');
    const outDir = path.join(tmpDir, 'backups');
    saveStoreSnapshot(store, snapPath);

    const res = createVerifiedBackup({ snapshotPath: snapPath, backupDir: outDir });
    assert.equal(res.ok, true);
    assert.equal(res.auditValid, true);
    assert.equal(res.auditCount, 1);
    assert.equal(fs.existsSync(res.backupFile), true);
    assert.equal(fs.existsSync(res.checksumFile), true);

    const actualSha = crypto.createHash('sha256').update(fs.readFileSync(res.backupFile)).digest('hex');
    assert.equal(actualSha, res.sha256);
    assert.ok(fs.readFileSync(res.checksumFile, 'utf8').startsWith(res.sha256));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
