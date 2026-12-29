import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(__dirname, '../../db/schema.sql');

/**
 * PostgreSQL baglanti adaptoru (DATABASE_URL tanimliysa canli PostgreSQL'e baglanir,
 * tanimli degilse sifir kurulumla bellek ici atomik store modunda calisir).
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
