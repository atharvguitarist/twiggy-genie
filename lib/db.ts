import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA } from './schema';

/** The little we need from a database, so Postgres (production) and PGlite (local, tests) are interchangeable. */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

async function connectPostgres(url: string): Promise<Db> {
  const { default: pg } = await import('pg');
  // Neon's snippet says sslmode=require. Ask for full certificate checks, which is what pg already does and will stop assuming.
  const pool = new pg.Pool({ connectionString: url.replace(/sslmode=(require|prefer|verify-ca)\b/, 'sslmode=verify-full'), max: 5, idleTimeoutMillis: 10_000 });
  pool.on('error', (e) => console.error('idle postgres client error', e.message));
  return {
    query: async (sql, params) => (await pool.query(sql, params as never[])).rows as never,
    exec: async (sql) => void (await pool.query(sql)),
    tx: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await fn({ query: async (sql, params) => (await client.query(sql, params as never[])).rows as never });
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function connectEmbedded(dir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = dir ? new PGlite(dir) : new PGlite();
  await lite.waitReady;
  return {
    query: async (sql, params) => (await lite.query(sql, params)).rows as never,
    exec: async (sql) => void (await lite.exec(sql)),
    tx: (fn) =>
      lite.transaction((t) => fn({ query: async (sql, params) => (await t.query(sql, params)).rows as never })) as never,
    close: () => lite.close(),
  };
}

const readData = (file: string) => readFileSync(join(process.cwd(), 'data', file), 'utf8');

/** Create tables and load the catalogue. Safe to run repeatedly: ids are kept, rows are upserted. */
export async function setupDatabase(db: Db) {
  await db.exec(SCHEMA);
  await db.query(
    `insert into restaurants select * from jsonb_to_recordset($1::jsonb) as r(
       id text, name text, city text, cuisine text, description text, lat double precision, lng double precision,
       rating real, open_hours text, is_open boolean, price_band integer)
     on conflict (id) do update set name=excluded.name, description=excluded.description, rating=excluded.rating,
       open_hours=excluded.open_hours, is_open=excluded.is_open`,
    [readData('restaurants.json')],
  );
  await db.query(
    `insert into dishes select id, restaurant_id, name, veg_type, jain_friendly, spice_level,
       array(select jsonb_array_elements_text(allergens)), price, prep_minutes, rating
     from jsonb_to_recordset($1::jsonb) as d(
       id text, restaurant_id text, name text, veg_type text, jain_friendly boolean, spice_level integer,
       allergens jsonb, price integer, prep_minutes integer, rating real)
     on conflict (id) do update set name=excluded.name, veg_type=excluded.veg_type, jain_friendly=excluded.jain_friendly,
       spice_level=excluded.spice_level, allergens=excluded.allergens, price=excluded.price,
       prep_minutes=excluded.prep_minutes, rating=excluded.rating`,
    [readData('dishes.json')],
  );
}

const holder = globalThis as unknown as { __twiggyDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  holder.__twiggyDb ??= (async () => {
    const url = process.env.DATABASE_URL;
    if (url) return connectPostgres(url);
    if (process.env.VERCEL) throw new Error('DATABASE_URL is not set');
    const db = await connectEmbedded(process.env.EMBEDDED_DB_DIR);
    await setupDatabase(db);
    return db;
  })().catch((e) => {
    holder.__twiggyDb = undefined;
    throw e;
  });
  return holder.__twiggyDb;
}
