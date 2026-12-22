import {
  jsonBody,
  numericArgs,
  queryArgs,
  withApiKey,
} from '@/lib/integration/http';
import { createTask, listTasks } from '@/lib/integration/service';

export async function GET(request: Request) {
  const q = queryArgs(request);
  return withApiKey(request, 'tasks:read', (ctx) =>
    listTasks(ctx, {
      status: q.status,
      contact_id: q.contact_id,
      ...numericArgs(request),
    })
  );
}

export async function POST(request: Request) {
  return withApiKey(
    request,
    'tasks:write',
    async (ctx) => ({ data: await createTask(ctx, await jsonBody(request)) }),
    201
  );
}
