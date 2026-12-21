import { jsonBody, withApiKey } from '@/lib/integration/http';
import { sendWhatsAppText } from '@/lib/integration/service';

export async function POST(request: Request) {
  return withApiKey(
    request,
    'messages:send',
    async (ctx) => ({
      data: await sendWhatsAppText(ctx, await jsonBody(request)),
    }),
    201
  );
}
