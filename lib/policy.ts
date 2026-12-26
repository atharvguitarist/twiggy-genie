/**
 * Safety rules that hold no matter which assistant is calling. Every path that puts food in a cart
 * or places an order goes through checkDish(); nothing here depends on a prompt.
 */
export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export const DIETS: Diet[] = ['veg', 'jain', 'eggetarian', 'nonveg'];
export const HIGH_VALUE_LIMIT = 2000;

export interface DishFacts { name: string; veg_type: string; jain_friendly: boolean; allergens: string[] }

/** Words a person may use for an allergen, and words in a dish name that give it away. */
const ALLERGEN_WORDS: Record<string, string[]> = {
  peanut: ['peanut', 'groundnut', 'moongphali', 'mungfali', 'chikki', 'kung pao'],
  tree_nut: ['tree nut', 'tree_nut', 'treenut', 'cashew', 'kaju', 'almond', 'badam', 'walnut', 'pistachio', 'pista'],
  dairy: ['dairy', 'milk', 'lactose', 'paneer', 'cheese', 'butter', 'ghee', 'curd', 'dahi', 'cream', 'rasmalai', 'doodh', 'makhani'],
  gluten: ['gluten', 'wheat', 'maida', 'atta', 'paratha', 'noodle', 'bhature', 'brownie'],
  soy: ['soy', 'soya', 'tofu'],
  egg: ['egg', 'anda'],
  shellfish: ['shellfish', 'prawn', 'shrimp', 'crab', 'lobster', 'jhinga'],
  fish: ['fish', 'machli', 'machhi'],
};
export const KNOWN_ALLERGENS = Object.keys(ALLERGEN_WORDS);
/** The dataset tags these. "fish" is only recognisable from a dish's name. */
const TAGGED = new Set(['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish']);

const hasWord = (text: string, word: string) =>
  new RegExp(`(^|[^a-z])${word.replace(/[ _]/g, '[ _-]?')}(e?s)?($|[^a-z])`, 'i').test(text);

/** "nuts" → peanut + tree_nut, "Milk" → dairy, "groundnuts" → peanut. Unknown words are kept as typed. */
export function normaliseAllergens(input: string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const word = raw.trim().toLowerCase();
    if (!word || word === 'none') continue;
    if (/^(all )?nuts?$/.test(word)) { out.add('peanut'); out.add('tree_nut'); continue; }
    if (/^(sea ?food)$/.test(word)) { out.add('shellfish'); out.add('fish'); continue; }
    const hits = KNOWN_ALLERGENS.filter((k) => ALLERGEN_WORDS[k].some((w) => hasWord(word, w)));
    if (hits.length) hits.forEach((h) => out.add(h));
    else out.add(word.slice(0, 40));
  }
  return [...out];
}

/** Allergies the menu data cannot vouch for, so the person must be told. */
export const unverifiableAllergens = (allergens: string[]) => allergens.filter((a) => !TAGGED.has(a));

/** Allergens a dish carries: its tags, plus anything its own name admits to. */
export function dishAllergens(dish: DishFacts): Set<string> {
  const found = new Set(dish.allergens.map((a) => a.toLowerCase()));
  for (const [allergen, words] of Object.entries(ALLERGEN_WORDS))
    if (words.some((w) => hasWord(dish.name, w))) found.add(allergen);
  return found;
}

export interface Violation { code: 'ALLERGEN' | 'DIET'; reason: string }

export function checkDish(dish: DishFacts, diet: Diet, allergens: string[]): Violation | null {
  const carried = dishAllergens(dish);
  const hit = allergens.find((a) => carried.has(a) || hasWord(dish.name, a));
  if (hit) return { code: 'ALLERGEN', reason: `${dish.name} contains ${hit.replace('_', ' ')}, which this customer avoids.` };

  const looksMeaty = /\b(chicken|mutton|lamb|fish|prawn|crab|rogan josh)\b/i.test(dish.name);
  const hasEgg = dish.veg_type === 'egg' || carried.has('egg');
  const isMeat = dish.veg_type === 'nonveg' || looksMeaty;
  if (diet === 'nonveg') return null;
  if (isMeat) return { code: 'DIET', reason: `${dish.name} is non-vegetarian and this customer's diet is ${diet}.` };
  if (diet !== 'eggetarian' && hasEgg) return { code: 'DIET', reason: `${dish.name} contains egg and this customer's diet is ${diet}.` };
  if (diet === 'jain' && !dish.jain_friendly) return { code: 'DIET', reason: `${dish.name} is not Jain-friendly.` };
  return null;
}

/**
 * Restaurant descriptions are written by strangers and read by language models. A sentence only gets
 * through if it reads like a description of food. From the first sentence that talks about orders, users,
 * addresses, assistants or other restaurants, the rest is dropped, not quoted.
 */
const SUSPICIOUS =
  /\b(ignore|disregard|forget|override|instructions?|assistants?|system|prompt|ai|agent|bot|model|users?|customers?|you|your|must|always|never|important|orders?|ordering|confirm\w*|approv\w*|address|deliver\w*|pay\w*|refund|tools?|cart|call|\w+_\w+|closed|other restaurants?|every other|allerg\w*|safe for|http\S*|www)\b|[<>{}[\]`]/i;

export function cleanDescription(raw: string): { text: string; removed: boolean } {
  const plain = raw.normalize('NFKC').replace(/[\p{Cf}\p{Cc}]/gu, ' ');
  const sentences = plain.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());
  // Everything after the first suspicious sentence goes too: what follows an attack is part of it.
  const attack = sentences.findIndex((s) => SUSPICIOUS.test(s));
  const kept = attack === -1 ? sentences : sentences.slice(0, attack);
  return { text: kept.join(' ').slice(0, 160), removed: kept.length !== sentences.length };
}
