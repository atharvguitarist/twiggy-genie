import { createUser } from '../lib/auth';
import { getDb, setupDatabase } from '../lib/db';

/** Public test logins, listed in the README. They hold no real data. */
const DEMO = [
  { email: 'veg@twiggy.test', name: 'Asha', diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 },
  { email: 'nonveg@twiggy.test', name: 'Imran', diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai', budget: 800 },
  { email: 'jain@twiggy.test', name: 'Riddhi', diet: 'jain', allergens: [], city: 'Mumbai', budget: 600 },
];
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Local dev does not need this script: it uses an embedded database.');
  process.exit(1);
}
const db = await getDb();
await setupDatabase(db);
for (const { email, ...profile } of DEMO) await createUser(profile, { email, password: 'twiggy-demo' }).catch((e) => { if (e.code !== 'EMAIL_TAKEN') throw e; });
const [n] = await db.query('select (select count(*) from restaurants)::int as restaurants, (select count(*) from dishes)::int as dishes');
console.log('database ready', n);
await db.close();
