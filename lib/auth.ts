import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { getDb } from './db';
import { DomainError } from './errors';
import { CITIES, findCity } from './geo';
import { checkRate, recordRate } from './rate';
import { DIETS, normaliseAllergens, type Diet } from './policy';

const scrypt = promisify(scryptCb) as (pw: string, salt: string, len: number) => Promise<Buffer>;

export interface User {
  id: string; email: string | null; name: string; kind: string; city: string; locality: string; address_line: string;
  lat: number; lng: number; diet: Diet; allergens: string[]; default_budget: number | null;
}
const USER_COLUMNS = 'id, email, name, kind, city, locality, address_line, lat, lng, diet, allergens, default_budget';
export const addressOf = (u: User) => [u.address_line, u.locality, u.city].filter(Boolean).join(', ');

export interface ProfileInput {
  name?: string; city?: string; locality?: string; address_line?: string; diet?: string;
  allergens?: string[]; budget?: number | null;
}

/** Validate a profile once, here, so no caller can store a diet or allergen the policy cannot read. */
function resolveProfile(p: ProfileInput) {
  const city = findCity(p.city ?? 'Bengaluru');
  if (!city) throw new DomainError('BAD_CITY', `Twiggy delivers in ${Object.keys(CITIES).join(', ')}.`);
  const diet = String(p.diet ?? '').toLowerCase().replace(/[-_ ]/g, '') as Diet;
  if (!DIETS.includes(diet)) throw new DomainError('BAD_DIET', `diet must be one of ${DIETS.join(', ')}.`);
  if (p.allergens !== undefined && !(Array.isArray(p.allergens) && p.allergens.every((a) => typeof a === 'string')))
    throw new DomainError('BAD_ALLERGENS', 'allergens must be a list of words.');
  const budget = p.budget == null ? null : Math.round(Number(p.budget));
  if (budget !== null && !(budget > 0 && budget < 1_000_000)) throw new DomainError('BAD_BUDGET', 'budget must be a positive number of rupees.');
  const locality = p.locality && CITIES[city][p.locality] ? p.locality : Object.keys(CITIES[city])[0];
  return {
    name: (p.name ?? 'Guest').trim().slice(0, 60) || 'Guest', city, locality,
    address_line: (p.address_line ?? '').trim().slice(0, 160), ...CITIES[city][locality],
    diet, allergens: normaliseAllergens((p.allergens ?? []).slice(0, 20)), budget,
  };
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}
async function passwordMatches(password: string, stored: string) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await scrypt(password, salt, 64), Buffer.from(hash, 'hex'));
}

export async function createUser(profile: ProfileInput, opts: { email?: string; password?: string; kind?: string } = {}): Promise<User> {
  const p = resolveProfile(profile);
  const db = await getDb();
  const rows = await db.query<User>(
    `insert into users (id, email, password_hash, name, kind, city, locality, address_line, lat, lng, diet, allergens, default_budget)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict (email) do nothing returning ${USER_COLUMNS}`,
    [randomUUID(), opts.email ?? null, opts.password ? await hashPassword(opts.password) : null, p.name, opts.kind ?? 'member',
      p.city, p.locality, p.address_line, p.lat, p.lng, p.diet, p.allergens, p.budget],
  );
  if (!rows[0]) throw new DomainError('EMAIL_TAKEN', 'That email already has an account. Log in instead.', 409);
  return rows[0];
}

export async function updateProfile(user: User, patch: ProfileInput): Promise<User> {
  const p = resolveProfile({
    name: user.name, city: user.city, locality: user.locality, address_line: user.address_line, diet: user.diet,
    allergens: user.allergens, budget: user.default_budget, ...patch,
  });
  const db = await getDb();
  const [row] = await db.query<User>(
    `update users set name=$2, city=$3, locality=$4, address_line=$5, lat=$6, lng=$7, diet=$8, allergens=$9, default_budget=$10
     where id=$1 returning ${USER_COLUMNS}`,
    [user.id, p.name, p.city, p.locality, p.address_line, p.lat, p.lng, p.diet, p.allergens, p.budget],
  );
  return row;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export async function signUp(email: string, password: string, profile: ProfileInput) {
  const clean = String(email ?? '').trim().toLowerCase();
  if (!EMAIL.test(clean)) throw new DomainError('BAD_EMAIL', 'Enter a valid email address.');
  if (typeof password !== 'string' || password.length < 8 || password.length > 200)
    throw new DomainError('WEAK_PASSWORD', 'Use a password of at least 8 characters.');
  return createUser(profile, { email: clean, password });
}

export async function logIn(email: string, password: string): Promise<User> {
  const db = await getDb();
  const key = String(email ?? '').trim().toLowerCase().slice(0, 200);
  await checkRate(`login:${key}`, 10, 900);
  const [row] = await db.query<User & { password_hash: string | null }>(
    `select ${USER_COLUMNS}, password_hash from users where email=$1`, [key]);
  // Hash even when there is no such user, so timing does not reveal which emails exist.
  const ok = await passwordMatches(String(password ?? ''), row?.password_hash ?? `00:${'0'.repeat(128)}`);
  if (!row || !ok) {
    await recordRate(`login:${key}`);
    throw new DomainError('BAD_LOGIN', 'Email or password is wrong.', 401);
  }
  const { password_hash: _, ...user } = row;
  return user;
}

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const LIFETIME_DAYS = { session: 30, mcp: 90, eval: 60 } as const;

/** The token is shown once; only its hash is stored. */
export async function issueToken(userId: string, kind: keyof typeof LIFETIME_DAYS): Promise<string> {
  const token = `twg_${kind}_${randomBytes(32).toString('base64url')}`;
  const db = await getDb();
  await db.query(`insert into auth_tokens (token_hash, user_id, kind, expires_at) values ($1,$2,$3, now() + make_interval(days => $4::int))`,
    [digest(token), userId, kind, LIFETIME_DAYS[kind]]);
  return token;
}
export async function userFromToken(token: string | undefined | null): Promise<User | null> {
  if (!token) return null;
  const db = await getDb();
  const cols = USER_COLUMNS.split(', ').map((c) => `u.${c}`).join(', ');
  const [row] = await db.query<User>(
    `select ${cols} from auth_tokens t join users u on u.id = t.user_id where t.token_hash=$1 and t.expires_at > now()`, [digest(token)]);
  return row ?? null;
}
export async function revokeToken(token: string) {
  await (await getDb()).query('delete from auth_tokens where token_hash=$1', [digest(token)]);
}
export const bearer = (req: Request) => req.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
