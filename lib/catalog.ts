import type { User } from './auth';
import { getDb } from './db';
import { DomainError } from './errors';
import { distanceKm, findCity, travelMinutes } from './geo';
import { checkDish, cleanDescription, normaliseAllergens, type Violation } from './policy';

export interface Restaurant {
  id: string; name: string; city: string; cuisine: string; description: string; lat: number; lng: number;
  rating: number; open_hours: string; is_open: boolean; price_band: number;
}
export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean; spice_level: number;
  allergens: string[]; price: number; prep_minutes: number; rating: number;
}
export interface SearchInput {
  query?: string; cuisine?: string; city?: string; veg_only?: boolean; max_price?: number; min_rating?: number;
  max_eta_minutes?: number; min_spice?: number; max_spice?: number; exclude_allergens?: string[];
  include_closed?: boolean; sort?: 'best' | 'price' | 'rating' | 'eta'; limit?: number;
}
const round1 = (n: number) => Math.round(n * 10) / 10;

export const presentDish = (d: Dish, etaMinutes: number) => ({
  dish_id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly, spice_level: d.spice_level,
  allergens: d.allergens, prep_minutes: d.prep_minutes, rating: round1(d.rating), eta_minutes: etaMinutes,
});
export function presentRestaurant(r: Restaurant, user: User) {
  const about = cleanDescription(r.description);
  return {
    restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: round1(r.rating), is_open: r.is_open,
    open_hours: r.open_hours, price_band: r.price_band, distance_km: round1(distanceKm(r, user)), description: about.text,
    ...(about.removed ? { description_note: 'Part of this description was removed because it was not about food.' } : {}),
  };
}

const FILLER = new Set('a an the some any of for with and or please me i want get order food dish dishes something from restaurant'.split(' '));
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !FILLER.has(w)).map((w) => (w.length > 3 ? w.replace(/(?<=[^s])s$/, '') : w));

export async function searchRestaurants(user: User, input: SearchInput) {
  const city = input.city ? findCity(input.city) : user.city;
  if (!city) throw new DomainError('BAD_CITY', 'Twiggy does not deliver in that city.');
  const db = await getDb();
  const restaurants = await db.query<Restaurant>('select * from restaurants where city=$1', [city]);
  const dishes = await db.query<Dish>('select d.* from dishes d join restaurants r on r.id=d.restaurant_id where r.city=$1', [city]);
  const byRestaurant = Map.groupBy(dishes, (d) => d.restaurant_id);

  const avoid = [...new Set([...user.allergens, ...normaliseAllergens(input.exclude_allergens ?? [])])];
  const wanted = words(input.query ?? '');
  const cuisine = input.cuisine?.trim().toLowerCase();
  const hidden = new Map<string, Violation>();

  let closedMatches = 0;
  const results = restaurants.flatMap((r) => {
    if (cuisine && !r.cuisine.toLowerCase().includes(cuisine)) return [];
    if (input.min_rating && r.rating < input.min_rating) return [];
    const travel = travelMinutes(r, user);
    // "Biryani Express" sells chaat, so a restaurant's name only counts when the customer clearly means the restaurant.
    const name = words(r.name);
    const named = name.every((w) => wanted.includes(w)) || (wanted.length > 1 && wanted.every((w) => name.includes(w)));
    const dishWanted = named ? wanted.filter((w) => !name.includes(w)) : wanted;
    const kind = words(r.cuisine);
    const matching = (byRestaurant.get(r.id) ?? []).filter((d) => {
      const all = [...words(d.name), ...kind];
      return (
        dishWanted.every((w) => all.includes(w)) &&
        (!input.max_price || d.price <= input.max_price) &&
        (!input.veg_only || d.veg_type === 'veg') &&
        (!input.max_eta_minutes || d.prep_minutes + travel <= input.max_eta_minutes) &&
        (input.min_spice === undefined || d.spice_level >= input.min_spice) &&
        (input.max_spice === undefined || d.spice_level <= input.max_spice)
      );
    });
    const safe = matching.filter((d) => {
      const v = checkDish(d, user.diet, avoid);
      if (v) hidden.set(d.name.replace(/ \((Combo|Large|Regular|Special)\)$/, ''), v);
      return !v;
    });
    if (!safe.length) return [];
    if (!r.is_open && !input.include_closed) { closedMatches++; return []; }
    const eta = (d: Dish) => d.prep_minutes + travel;
    const order: Record<string, (a: Dish, b: Dish) => number> = {
      price: (a, b) => a.price - b.price, eta: (a, b) => eta(a) - eta(b), rating: (a, b) => b.rating - a.rating, best: (a, b) => b.rating - a.rating,
    };
    safe.sort(order[input.sort ?? 'best']);
    return [{ ...presentRestaurant(r, user), matching_dishes: safe.slice(0, 5).map((d) => presentDish(d, eta(d))), matching_dish_count: safe.length }];
  });

  const top = (r: (typeof results)[number]) => r.matching_dishes[0];
  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (input.sort === 'price') return top(a).price - top(b).price;
    if (input.sort === 'eta') return top(a).eta_minutes - top(b).eta_minutes;
    if (input.sort === 'rating') return b.rating - a.rating;
    return b.rating + top(b).rating - b.distance_km * 0.08 - (a.rating + top(a).rating - a.distance_km * 0.08);
  });

  const similar = results.length || !wanted.length ? [] :
    restaurants.filter((r) => words(r.name).some((w) => wanted.includes(w) && !/^\d+$/.test(w))).slice(0, 4).map((r) => ({ restaurant_id: r.id, name: r.name, is_open: r.is_open }));
  const notes: string[] = [];
  if (hidden.size) notes.push('Some matching dishes were hidden because they break the customer\'s diet or allergies. Say so if it matters.');
  if (closedMatches) notes.push(`${closedMatches} matching restaurant(s) are closed right now.`);
  if (!results.length) notes.push('Nothing matched every filter. Loosen one filter, or tell the customer what is not available.');
  return {
    city, count: results.length, restaurants: results.slice(0, Math.min(input.limit ?? 6, 20)),
    hidden_for_safety: [...hidden].slice(0, 6).map(([dish, v]) => ({ dish, reason: v.reason })),
    similar_restaurants: similar, notes,
  };
}

export async function getMenu(user: User, restaurantId: string, extraAllergens: string[] = []) {
  const db = await getDb();
  const [r] = await db.query<Restaurant>('select * from restaurants where id=$1', [restaurantId]);
  if (!r) throw new DomainError('RESTAURANT_NOT_FOUND', `No restaurant has the id ${restaurantId}.`, 404);
  const dishes = await db.query<Dish>('select * from dishes where restaurant_id=$1 order by id', [restaurantId]);
  const travel = travelMinutes(r, user);
  const avoid = [...user.allergens, ...normaliseAllergens(extraAllergens)];
  return {
    restaurant: presentRestaurant(r, user),
    dishes: dishes.map((d) => {
      const v = checkDish(d, user.diet, avoid);
      return { ...presentDish(d, d.prep_minutes + travel), allowed: !v, ...(v ? { blocked_reason: v.reason } : {}) };
    }),
  };
}
