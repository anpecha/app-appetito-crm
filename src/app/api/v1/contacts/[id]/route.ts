import { jsonBody, withApiKey } from '@/lib/integration/http';
import { getContact, updateContact } from '@/lib/integration/service';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withApiKey(request, 'contacts:read', async (ctx) => ({
    data: await getContact(ctx, id),
  }));
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withApiKey(request, 'contacts:write', async (ctx) => ({
    data: await updateContact(ctx, id, await jsonBody(request)),
  }));
}
