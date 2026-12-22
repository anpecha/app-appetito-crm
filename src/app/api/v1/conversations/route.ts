import { numericArgs, queryArgs, withApiKey } from '@/lib/integration/http';
import { listConversations } from '@/lib/integration/service';

export async function GET(request: Request) {
  const q = queryArgs(request);
  return withApiKey(request, 'conversations:read', (ctx) =>
    listConversations(ctx, {
      status: q.status,
      contact_id: q.contact_id,
      ...numericArgs(request),
    })
  );
}
