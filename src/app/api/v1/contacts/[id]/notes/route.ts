import { jsonBody, withApiKey } from '@/lib/integration/http';
import { createNote, listNotes } from '@/lib/integration/service';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withApiKey(request, 'notes:read', async (ctx) => ({
    data: await listNotes(ctx, id),
  }));
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withApiKey(
    request,
    'notes:write',
    async (ctx) => ({
      data: await createNote(ctx, id, await jsonBody(request)),
    }),
    201
  );
}
