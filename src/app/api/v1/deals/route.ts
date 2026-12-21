import {
  jsonBody,
  numericArgs,
  queryArgs,
  withApiKey,
} from '@/lib/integration/http';
import { createDeal, listDeals } from '@/lib/integration/service';

export async function GET(request: Request) {
  const q = queryArgs(request);
  return withApiKey(request, 'deals:read', (ctx) =>
    listDeals(ctx, {
      pipeline_id: q.pipeline_id,
      stage_id: q.stage_id,
      contact_id: q.contact_id,
      status: q.status,
      ...numericArgs(request),
    })
  );
}

export async function POST(request: Request) {
  return withApiKey(
    request,
    'deals:write',
    async (ctx) => ({ data: await createDeal(ctx, await jsonBody(request)) }),
    201
  );
}
