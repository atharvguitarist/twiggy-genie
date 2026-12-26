import { authed } from '@/lib/http';
import { trackOrder } from '@/lib/orders';

export const GET = authed((user, _req, { id }) => trackOrder(user, id));
