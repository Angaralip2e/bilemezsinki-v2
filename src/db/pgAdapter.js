import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(__dirname, '../../db/schema.sql');

/**
 * PostgreSQL baglanti adaptoru
 * - DATABASE_URL tanimliysa ve `pg` paketi kuruluysa canli PostgreSQL'e baglanir.
 * - Tanimli degilse sifir kurulumla bellek ici atomik store + JSON snapshot modunda calisir.
 */
export function getDatabaseConfig() {
  const url = process.env.DATABASE_URL || '';
  return {
    mode: url ? 'postgresql' : 'memory_atomic',
    hasDatabaseUrl: Boolean(url),
    schemaExists: fs.existsSync(SCHEMA_PATH),
    schemaPath: SCHEMA_PATH
  };
}

export function loadSchemaSql() {
  return fs.readFileSync(SCHEMA_PATH, 'utf8');
}

export async function connectPgPool(databaseUrl = process.env.DATABASE_URL || '') {
  if (!databaseUrl) {
    return { connected: false, reason: 'DATABASE_URL tanımlı değil.' };
  }
  try {
    const pgMod = await import('pg');
    const Pool = pgMod.Pool || pgMod.default?.Pool;
    if (!Pool) {
      return { connected: false, reason: 'pg modülünde Pool bulunamadı.' };
    }
    const pool = new Pool({ connectionString: databaseUrl });
    return { connected: true, pool };
  } catch (err) {
    return { connected: false, reason: `pg sürücüsü henüz kurulmamış (${err.code || err.message}). Canlıda: npm install pg` };
  }
}

export function createPgSnapshotAdapter({ databaseUrl = process.env.DATABASE_URL || '', client = null, snapshotKey = 'primary' } = {}) {
  if (!client) {
    throw new Error('PostgreSQL snapshot adaptörü için bağlı bir client/pool gereklidir.');
  }
  return {
    databaseUrl,
    snapshotKey,
    async ensureSchema() {
      const sql = loadSchemaSql();
      await client.query(sql);
      return { ok: true };
    },
    async saveSnapshot(serializableObj) {
      const payload = JSON.stringify(serializableObj);
      await client.query(
        `INSERT INTO system_snapshots (snapshot_key, payload_json, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (snapshot_key)
         DO UPDATE SET payload_json = EXCLUDED.payload_json, updated_at = NOW()`,
        [snapshotKey, payload]
      );
      return { ok: true, snapshotKey };
    },
    async loadSnapshot() {
      const res = await client.query(
        `SELECT payload_json FROM system_snapshots WHERE snapshot_key = $1`,
        [snapshotKey]
      );
      if (!res || !Array.isArray(res.rows) || !res.rows.length) return null;
      const raw = res.rows[0].payload_json;
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    }
  };
}
