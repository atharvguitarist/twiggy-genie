import { createUser, type ProfileInput } from '../lib/auth';
import type { Dish } from '../lib/catalog';
import { getDb } from '../lib/db';

export const person = (p: Partial<ProfileInput> = {}) => createUser({ diet: 'nonveg', city: 'Bengaluru', allergens: [], ...p });
/** First dish that satisfies a SQL condition, from an open Bengaluru restaurant unless told otherwise. */
export async function dishWhere(where: string, city = 'Bengaluru', open = true): Promise<Dish> {
  const [d] = await (await getDb()).query<Dish>(`select d.* from dishes d join restaurants r on r.id=d.restaurant_id where r.city=$1 and r.is_open=$2 and ${where} order by d.id limit 1`, [city, open]);
  if (!d) throw new Error(`no dish where ${where}`);
  return d;
}
export const code = (p: Promise<unknown>) => p.then(() => 'OK', (e) => e.code ?? e.message);
