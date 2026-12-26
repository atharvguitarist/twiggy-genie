import { getDb } from './db';
import { DomainError } from './errors';

export async function checkRate(key: string, max: number, seconds: number) {
  const [{ n }] = await (await getDb()).query<{ n: number }>(
    'select count(*)::int as n from rate_events where key=$1 and at > now() - make_interval(secs => $2::int)', [key, seconds]);
  if (n >= max) throw new DomainError('TOO_MANY_REQUESTS', `Too many tries. Wait ${seconds > 90 ? `${Math.round(seconds / 60)} minutes` : 'a minute'} and try again.`, 429);
}
export async function recordRate(key: string) {
  const db = await getDb();
  await db.query('insert into rate_events (key) values ($1)', [key]);
  if (Math.random() < 0.02) await db.query(`delete from rate_events where at < now() - interval '1 day'`);
}
export async function limit(key: string, max: number, seconds: number) {
  await checkRate(key, max, seconds);
  await recordRate(key);
}
