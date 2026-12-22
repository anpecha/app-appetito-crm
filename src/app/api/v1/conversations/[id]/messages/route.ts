import { numericArgs, withApiKey } from '@/lib/integration/http';
import { listMessages } from '@/lib/integration/service';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withApiKey(request, 'messages:read', (ctx) =>
    listMessages(ctx, id, numericArgs(request))
  );
}
