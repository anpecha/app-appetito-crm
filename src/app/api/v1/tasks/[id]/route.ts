import { jsonBody, withApiKey } from '@/lib/integration/http';
import { updateTask } from '@/lib/integration/service';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withApiKey(request, 'tasks:write', async (ctx) => ({
    data: await updateTask(ctx, id, await jsonBody(request)),
  }));
}
