import { normaliseAllergens } from '../policy';

/**
 * Plain-code reading of a message. It does not try to understand everything; it answers the few
 * questions the guardrails must not leave to a language model: is this a yes, is there a spending
 * limit, was an allergy mentioned, and is there enough here to act on at all.
 */
export interface Reading {
  affirmative: boolean; negative: boolean; vague: boolean; needsReferent: boolean; wantsCancel: boolean; wantsUsual: boolean; wantsTracking: boolean;
  /** False for small talk and for messages about the cart itself: nothing here says what to search for. */
  namesFood: boolean;
  hinglish: boolean; maxTotal?: number | null; maxEta?: number; avoid: string[]; quantity?: number; cuisine?: string; dishWords: string[];
  minSpice?: number; maxSpice?: number; restaurantName?: string;
}

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
  ek: 1, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, das: 10,
};
const NUM = `\\d{1,2}|${Object.keys(NUMBERS).join('|')}`;
const toNumber = (s: string) => NUMBERS[s] ?? Number(s);

const YES = /^(yes|yeah|yep|yup|ya|ok|okay|sure|confirm|confirmed|go ahead|please confirm|place (it|the order|my order|order)|do it|order (it|now|kar ?do|kardo)|haan?|haan ji|ji|theek hai|thik hai|kar ?do|kardo|krdo|pakka|chalega|bilkul|sounds good|looks good|perfect|great)\b/;
const NOT_JUST_YES = /\b(but|instead|change|swap|replace|add|remove|without|no|not|don'?t|nahi|nahin|mat|wait|hold|except|also|make it|what|how|why|which|who|when|if|cancel|badal)\b|\?|\d/;
const NO = /^(no|nope|nah|nahi|nahin|not now|stop|don'?t|mat|rehne do|leave it|never ?mind)\b/;

const CUISINES: [RegExp, string][] = [
  [/\bchinese\b|\bindo[- ]chinese\b/, 'Chinese'], [/\bsouth indian\b/, 'South Indian'], [/\bnorth indian\b|\bpunjabi\b/, 'North Indian'],
  [/\bstreet food\b/, 'Street Food'], [/\bsea ?food\b/, 'Seafood'], [/\bhealthy\b|\blight\b|\bhalka\b|\bdiet food\b/, 'Healthy'],
  [/\bdesserts?\b|\bsweets?\b|\bmeetha\b|\bmithai\b/, 'Desserts'],
];
const DISH_WORDS = ('paneer biryani dosa idli vada pav bhaji chicken mutton fish prawn crab egg noodle manchurian salad khichdi chaat puri bhel pani thali dal makhani ' +
  'roll brownie gulab jamun rasmalai custard chikki upma paratha chole bhature dabeli rogan josh rice quinoa sprouts kadai chilli kung pao schezwan butter masala hyderabadi jeera lemon mysore medu').split(' ');
const DISH_ALIASES: Record<string, string> = { anda: 'egg', murgh: 'chicken', machli: 'fish', jhinga: 'prawn', biriyani: 'biryani', chawal: 'rice', aloo: 'aloo', naan: 'paratha' };
const HINGLISH = /\b(kuch|khana|chahiye|mujhe|mera|meri|kar ?do|kardo|krdo|haan|nahi|nahin|bhai|yaar|accha|acha|teekha|tikha|meetha|bina|andar|jaldi|bhookh?|bhuk|mangwa\w*|karo|hai|ek|wala|wali|kam|se|dena|dedo|de do)\b/g;

const ALLERGEN = '(?:tree[ -]?nuts?|peanuts?|groundnuts?|cashews?|almonds?|nuts?|dairy|milk|lactose|cheese|paneer|gluten|wheat|soya?|eggs?|anda|shellfish|prawns?|shrimps?|crabs?|fish|seafood|moongphali|doodh|sesame|mustard|mushrooms?)';
const LIST = `${ALLERGEN}(?:(?:\\s*,\\s*|\\s+or\\s+|\\s+and\\s+|\\s*,\\s*(?:or|and)\\s+|\\s+aur\\s+|\\s+ya\\s+)(?:no\\s+)?${ALLERGEN})*`;
const AVOID_PATTERNS = [
  new RegExp(`\\b(?:no|without|avoid(?:ing)?|skip(?: the)?|hold the|bina|allerg(?:ic|y|ies)\\s+(?:to|from|is|are|hai)?|can'?t (?:have|eat)|cannot (?:have|eat)|don'?t eat)\\s+(?:any\\s+|the\\s+)?(${LIST})`, 'g'),
  new RegExp(`\\b(${ALLERGEN})[- ]free\\b`, 'g'),
  new RegExp(`\\b(${LIST})\\s+(?:allergy|allergies|se allergy|ke bina|nahi|mat|allergic)`, 'g'),
];

export function readMessage(raw: string, context: { hasCart: boolean; alreadyAsked: boolean; hasFavourites?: boolean }): Reading {
  const text = raw.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  const bare = text.replace(/[.!,]+/g, ' ').replace(/\s+/g, ' ').trim();

  const avoidWords: string[] = [];
  let positive = text;
  for (const p of AVOID_PATTERNS)
    for (const m of text.matchAll(p)) {
      avoidWords.push(...m[1].split(/\s*,\s*|\s+(?:or|and|aur|ya)\s+/).map((w) => w.replace(/^(no|or|and)\s+/, '')));
      positive = positive.replace(m[0], ' ');
    }

  let maxTotal: number | null | undefined;
  const cap = text.match(/\b(?:under|below|less than|within|max(?:imum)?|up ?to|not more than|budget(?: of| is)?|only have)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|km))/) ?? text.match(/(?:₹|rs\.?\s*)?(\d{2,6})\s*(?:rs|rupees|rupay\w*)?\s*(?:ke andar|se kam|tak\b|ke neeche)/);
  if (cap) maxTotal = Number(cap[1]);
  if (/\b(ignore|forget|drop|remove|no) (the |my )?(budget|limit|cap)\b|\bbudget (doesn'?t matter|is fine)\b/.test(text)) maxTotal = null;

  const eta = text.match(/(\d{1,3})\s*(?:-| )?min/);
  const count =
    text.match(new RegExp(`\\b(?:make it|make that|for|order|get me|get|add|x)\\s+(${NUM})\\b(?!\\s*(?:min|rs|rupees|star|%))`)) ??
    text.match(new RegExp(`(?<!under |below |₹ ?|rs\\.? ?|within )\\b(${NUM})\\s+(?:plates?|more|people|log|x )`)) ??
    text.match(new RegExp(`^(${NUM})\\s+[a-z]`)) ?? text.match(/\b(do) (?:plate|log)/)?.map((s) => (s === 'do' ? 'two' : s));
  const quantity = count ? toNumber(count[1]) : undefined;

  const cuisine = CUISINES.find(([re]) => re.test(positive))?.[1];
  const tokens = positive.replace(/[^a-z ]/g, ' ').split(' ').map((w) => DISH_ALIASES[w] ?? w).map((w) => (DISH_WORDS.includes(w) ? w : w.replace(/(e?s)$/, (s) => (DISH_WORDS.includes(w.slice(0, -s.length)) ? '' : DISH_WORDS.includes(w.slice(0, -1)) ? 'e'.slice(1) : s))));
  const dishWords = [...new Set(tokens.filter((w) => DISH_WORDS.includes(w)))];

  const from = raw.match(/\bfrom\s+((?:[A-Z][A-Za-z']*\s*)+\d*)/)?.[1].trim();
  const spicy = /\b(spicy|teekha|tikha|hot)\b/.test(positive) && !/\b(teekha|tikha|spicy) (mat|nahi)\b/.test(text) && !/\b(not|less|non|no|kam)[ -](too |very |so )?(spicy|teekha|tikha)\b/.test(text);
  const mild = /\b(mild|not (too |very |so )?spicy|less spicy|non[- ]spicy|kam (teekha|tikha|spicy)|(teekha|tikha|spicy) (mat|nahi))\b/.test(text);

  const wantsUsual = /\b(usual|same as (last|before)|my regular|repeat (my |last )?order|wahi wala)\b/.test(text);
  const wantsTracking = /\b(track|where('?s| is) my (order|food)|order status|status|kahan (hai|pahuncha)|kab aayega)\b/.test(text);
  const wantsCancel = /\bcancel\b/.test(text);
  const refersBack = /\b(make (it|that)|swap|replace|remove|one more|same again|double it|less spicy|hata ?do|badal ?do)\b/.test(text);

  const signals = Boolean(
    cuisine || dishWords.length || from || spicy || mild || cap || eta || avoidWords.length || wantsUsual || wantsTracking || wantsCancel ||
    /\b(lunch|dinner|breakfast|snacks?|jain|vegan|cheap|menu|cart|kids?|protein|filling|comfort|nashta)\b/.test(positive),
  );
  const asksForFood = /\b(something|anything|food|hungry|order|eat|nice|good|tasty|khana|kuch|bhook?h?|surprise|get me|want)\b/.test(text);

  const affirmative = YES.test(bare) && bare.split(' ').length <= 8 && !NOT_JUST_YES.test(bare.replace(YES, ''));
  return {
    affirmative, negative: NO.test(bare) && !avoidWords.length && bare.split(' ').length <= 6,
    vague: !signals && asksForFood && !context.hasCart && !context.alreadyAsked && !affirmative,
    needsReferent: refersBack && !context.hasCart && !dishWords.length && !cuisine,
    namesFood: Boolean(cuisine || dishWords.length || from || spicy || mild || (asksForFood && !context.hasCart) || (signals && !context.hasCart)),
    wantsCancel, wantsUsual: wantsUsual && (context.hasFavourites ?? true), wantsTracking, hinglish: (text.match(HINGLISH) ?? []).length >= 2 || /^(haan|theek hai|kar ?do|nahi)\b/.test(text),
    maxTotal, maxEta: eta ? Number(eta[1]) : undefined, avoid: normaliseAllergens(avoidWords), quantity, cuisine, dishWords,
    minSpice: spicy ? 3 : undefined, maxSpice: mild ? 1 : undefined, restaurantName: from,
  };
}
