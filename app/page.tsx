import { Genie } from '@/components/Genie';
import { Landing } from '@/components/Landing';
import { partOfDay } from '@/lib/agent/genie';
import { currentUser } from '@/lib/http';
import { favourites } from '@/lib/orders';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const user = await currentUser();
  if (!user) return <Landing />;
  return <Genie user={user} favourites={await favourites(user)} moment={partOfDay()} />;
}
