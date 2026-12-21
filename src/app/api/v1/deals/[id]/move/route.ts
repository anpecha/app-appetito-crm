import { jsonBody, withApiKey } from '@/lib/integration/http';
import { updateDeal } from '@/lib/integration/service';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withApiKey(request, 'deals:write', async (ctx) => {
    const body = await jsonBody(request);
    return { data: await updateDeal(ctx, id, { stage_id: body.stage_id }) };
  });
}
