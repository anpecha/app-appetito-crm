import {
  jsonBody,
  numericArgs,
  queryArgs,
  withApiKey,
} from '@/lib/integration/http';
import { createContact, listContacts } from '@/lib/integration/service';

export async function GET(request: Request) {
  return withApiKey(request, 'contacts:read', (ctx) =>
    listContacts(ctx, { query: queryArgs(request).q, ...numericArgs(request) })
  );
}

export async function POST(request: Request) {
  return withApiKey(
    request,
    'contacts:write',
    async (ctx) => ({
      data: await createContact(ctx, await jsonBody(request)),
    }),
    201
  );
}
