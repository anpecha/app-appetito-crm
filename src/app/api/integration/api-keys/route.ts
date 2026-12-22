import { NextResponse } from 'next/server';

import { supabaseAdmin } from '@/lib/automations/admin-client';
import { generateApiKey } from '@/lib/integration/api-key';
import {
  apiErrorResponse,
  ApiError,
  badRequest,
} from '@/lib/integration/errors';
import { jsonBody } from '@/lib/integration/http';
import { API_SCOPES, parseScopes } from '@/lib/integration/scopes';
import { createClient } from '@/lib/supabase/server';

/**
 * Gestão de chaves de API pelo dono da conta (sessão do CRM).
 * A chave em texto puro é retornada uma única vez, na criação.
 */

async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) throw new ApiError(401, 'unauthorized', 'Unauthorized');
  return user;
}

const KEY_COLUMNS =
  'id, name, key_prefix, scopes, expires_at, revoked_at, last_used_at, created_at, updated_at';

export async function GET() {
  try {
    const user = await requireUser();
    const { data, error } = await supabaseAdmin()
      .from('api_keys')
      .select(KEY_COLUMNS)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });
    if (error) throw new ApiError(500, 'internal_error', error.message);
    return NextResponse.json({
      data: data ?? [],
      available_scopes: API_SCOPES,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const body = await jsonBody(request);

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 120)
      throw badRequest('name is required (max 120 chars)');

    const scopes = parseScopes(body.scopes);
    if (!scopes) {
      throw badRequest(
        `scopes must be a non-empty array from: ${API_SCOPES.join(', ')}`
      );
    }

    let expiresAt: string | null = null;
    if (body.expires_at !== undefined && body.expires_at !== null) {
      if (
        typeof body.expires_at !== 'string' ||
        Number.isNaN(Date.parse(body.expires_at))
      ) {
        throw badRequest('expires_at must be an ISO 8601 date');
      }
      expiresAt = new Date(body.expires_at).toISOString();
    }

    const { plainKey, keyPrefix, keyHash } = generateApiKey();
    const { data, error } = await supabaseAdmin()
      .from('api_keys')
      .insert({
        user_id: user.id,
        name,
        key_prefix: keyPrefix,
        key_hash: keyHash,
        scopes,
        expires_at: expiresAt,
      })
      .select(KEY_COLUMNS)
      .single();
    if (error) throw new ApiError(500, 'internal_error', error.message);

    await supabaseAdmin().from('audit_log').insert({
      user_id: user.id,
      api_key_id: data.id,
      actor_type: 'user',
      action: 'api_keys.create',
      resource_type: 'api_key',
      resource_id: data.id,
      metadata: { name, scopes },
    });

    return NextResponse.json(
      {
        data,
        api_key: plainKey,
        warning: 'Guarde esta chave agora: ela não será exibida novamente.',
      },
      { status: 201 }
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
}
