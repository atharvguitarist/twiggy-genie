import { GroupOrder } from '@/components/GroupOrder';

export const metadata = { title: 'Join a group order on Twiggy' };
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  return <GroupOrder code={(await params).code} />;
}
