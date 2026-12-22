import { NextResponse } from 'next/server';

import { authenticateApiKey, type ApiKeyContext } from './api-key';
import { apiErrorResponse, badRequest } from './errors';
import type { ApiScope } from './scopes';
import { asRecord } from './service';

/** Executa um handler REST autenticado por chave + escopo. */
export async function withApiKey(
  request: Request,
  scope: ApiScope,
  handler: (ctx: ApiKeyContext) => Promise<unknown>,
  status = 200
): Promise<NextResponse> {
  try {
    const ctx = await authenticateApiKey(request, scope);
    const result = await handler(ctx);
    return NextResponse.json(result, { status });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function jsonBody(
  request: Request
): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw badRequest('Request body must be valid JSON');
  }
  return asRecord(parsed);
}

export function queryArgs(request: Request): Record<string, string> {
  return Object.fromEntries(new URL(request.url).searchParams.entries());
}

export function numericArgs(request: Request): {
  limit?: number;
  offset?: number;
} {
  const params = new URL(request.url).searchParams;
  const limit = params.get('limit');
  const offset = params.get('offset');
  return {
    limit: limit === null ? undefined : Number(limit),
    offset: offset === null ? undefined : Number(offset),
  };
}
