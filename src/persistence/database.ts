import { Pool, types } from 'pg';
import type { DatabaseSettings } from '../config/configuration';

const INT8 = 20;
const DATE = 1082;
const NUMERIC = 1700;

export function parseSafeNumber(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || Math.abs(parsed) > Number.MAX_SAFE_INTEGER) {
    throw new Error('La base de datos devolvió un número fuera del rango seguro.');
  }
  return parsed;
}

export function createDatabasePool(settings: DatabaseSettings, onError: (error: Error) => void): Pool {
  types.setTypeParser(INT8, parseSafeNumber);
  types.setTypeParser(NUMERIC, parseSafeNumber);
  types.setTypeParser(DATE, (value) => value);
  const pool = new Pool({
    host: settings.host,
    port: settings.port,
    database: settings.name,
    user: settings.user,
    password: settings.password,
    options: `-c search_path=${settings.schema}`,
    application_name: 'payments',
    max: 10,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
    lock_timeout: 10_000,
  });
  pool.on('error', onError);
  return pool;
}
