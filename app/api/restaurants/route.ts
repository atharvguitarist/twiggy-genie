import { searchRestaurants, type SearchInput } from '@/lib/catalog';
import { DomainError } from '@/lib/errors';
import { authed } from '@/lib/http';

const NUMERIC = ['max_price', 'min_rating', 'max_eta_minutes', 'min_spice', 'max_spice', 'limit'] as const;
const SORTS = ['best', 'price', 'rating', 'eta'];

/** GET /api/restaurants?cuisine=Chinese&veg_only=true&max_price=300&min_rating=4&max_eta_minutes=30 */
export const GET = authed(async (user, req) => {
  const q = new URL(req.url).searchParams;
  const input: SearchInput = {
    query: q.get('query') ?? undefined, cuisine: q.get('cuisine') ?? undefined, city: q.get('city') ?? undefined,
    veg_only: q.get('veg_only') === 'true', include_closed: q.get('include_closed') === 'true',
    sort: SORTS.includes(q.get('sort') ?? '') ? (q.get('sort') as SearchInput['sort']) : undefined,
  };
  for (const key of NUMERIC) {
    if (!q.has(key)) continue;
    const n = Number(q.get(key));
    if (!Number.isFinite(n) || n < 0) throw new DomainError('BAD_FILTER', `${key} must be a number.`);
    input[key] = n;
  }
  return searchRestaurants(user, input);
});
