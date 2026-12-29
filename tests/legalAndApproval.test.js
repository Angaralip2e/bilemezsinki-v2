import test from 'node:test';
import assert from 'node:assert/strict';
import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';

async function withServer(fn) {
  const store = createSystemStore();
  const server = createAddonServer({ store });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('Faz 7 — Yasal HTML sayfalari (/yasal/*) guvenlik basliklari ve uyum terimleriyle doner', async () => {
  await withServer(async (base) => {
    const termsResp = await fetch(`${base}/yasal/kullanim-sartlari`);
    assert.equal(termsResp.status, 200);
    assert.match(termsResp.headers.get('content-type') || '', /text\/html/i);
    assert.equal(termsResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(termsResp.headers.get('x-frame-options'), 'DENY');
    const termsHtml = await termsResp.text();
    assert.match(termsHtml, /Ücretsiz/);
    assert.match(termsHtml, /Hold/);

    const privResp = await fetch(`${base}/yasal/gizlilik`);
    assert.equal(privResp.status, 200);
    assert.match(privResp.headers.get('content-type') || '', /text\/html/i);
    assert.equal(privResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(privResp.headers.get('x-frame-options'), 'DENY');
    const privHtml = await privResp.text();
    assert.match(privHtml, /KVKK/);
    assert.match(privHtml, /GDPR/);
    assert.match(privHtml, /APML/);

    const compResp = await fetch(`${base}/yasal/uyum`);
    assert.equal(compResp.status, 200);
    assert.match(compResp.headers.get('content-type') || '', /text\/html/i);
    assert.equal(compResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(compResp.headers.get('x-frame-options'), 'DENY');
    const compHtml = await compResp.text();
    assert.match(compHtml, /ZERO_THIRD_PARTY_LOGOS/);
    assert.match(compHtml, /Law on Digital Assets/);

    const badResp = await fetch(`${base}/yasal/gecersiz-sayfa`);
    assert.equal(badResp.status, 404);
    assert.equal(badResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(badResp.headers.get('x-frame-options'), 'DENY');
  });
});

test('Faz 7 — /api/legal liste ve detay JSON uclari calisir', async () => {
  await withServer(async (base) => {
    const listResp = await fetch(`${base}/api/legal`);
    assert.equal(listResp.status, 200);
    const listJson = await listResp.json();
    assert.equal(listJson.ok, true);
    assert.equal(Array.isArray(listJson.documents), true);
    assert.equal(listJson.documents.length, 3);
    assert.deepEqual(
      listJson.documents.map(d => d.slug).sort(),
      ['gizlilik', 'kullanim-sartlari', 'uyum']
    );

    const detailResp = await fetch(`${base}/api/legal/gizlilik`);
    assert.equal(detailResp.status, 200);
    const detailJson = await detailResp.json();
    assert.equal(detailJson.ok, true);
    assert.equal(detailJson.document.slug, 'gizlilik');
    assert.equal(Array.isArray(detailJson.document.sections), true);
    assert.ok(detailJson.document.sections.length >= 4);

    const missResp = await fetch(`${base}/api/legal/bilinmeyen`);
    assert.equal(missResp.status, 404);
  });
});

test('Faz 7 — robots.txt ve sitemap.xml SEO / reklam agi onay dosyalari gecerli doner', async () => {
  await withServer(async (base) => {
    const robotsResp = await fetch(`${base}/robots.txt`);
    assert.equal(robotsResp.status, 200);
    assert.match(robotsResp.headers.get('content-type') || '', /text\/plain/i);
    assert.equal(robotsResp.headers.get('x-content-type-options'), 'nosniff');
    const robotsTxt = await robotsResp.text();
    assert.match(robotsTxt, /Disallow:\s*\/api\/admin\//);
    assert.match(robotsTxt, /Sitemap:/);

    const sitemapResp = await fetch(`${base}/sitemap.xml`);
    assert.equal(sitemapResp.status, 200);
    assert.match(sitemapResp.headers.get('content-type') || '', /application\/xml/i);
    assert.equal(sitemapResp.headers.get('x-content-type-options'), 'nosniff');
    const sitemapXml = await sitemapResp.text();
    assert.match(sitemapXml, /<urlset/);
    assert.match(sitemapXml, /\/yasal\/kullanim-sartlari/);
    assert.match(sitemapXml, /\/yasal\/gizlilik/);
    assert.match(sitemapXml, /\/yasal\/uyum/);
  });
});
