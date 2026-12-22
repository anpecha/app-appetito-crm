import { jsonBody, withApiKey } from '@/lib/integration/http';
import { updateDeal } from '@/lib/integration/service';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withApiKey(request, 'deals:write', async (ctx) => ({
    data: await updateDeal(ctx, id, await jsonBody(request)),
  }));
}
