import { withApiKey } from '@/lib/integration/http';
import { listPipelines } from '@/lib/integration/service';

export async function GET(request: Request) {
  return withApiKey(request, 'pipelines:read', async (ctx) => ({
    data: await listPipelines(ctx),
  }));
}
