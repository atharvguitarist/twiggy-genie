import { getDb } from '@/lib/db';
import { open } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const GET = open(async () => {
  const [row] = await (await getDb()).query('select (select count(*) from restaurants)::int as restaurants, (select count(*) from dishes)::int as dishes');
  return { ok: true, ...row, llm: Boolean(process.env.GEMINI_API_KEY) };
});
