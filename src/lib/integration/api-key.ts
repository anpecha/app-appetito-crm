import { createHash, randomBytes } from 'node:crypto';

import { supabaseAdmin } from '@/lib/automations/admin-client';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

import { ApiError } from './errors';
import type { ApiScope } from './scopes';

export const API_KEY_PREFIX = 'crm_';

export interface ApiKeyContext {
  apiKeyId: string;
  userId: string;
  scopes: string[];
  ipAddress: string | null;
}

/** SHA-256 hex da chave em texto puro. Só o hash é persistido. */
export function hashApiKey(plainKey: string): string {
  return createHash('sha256').update(plainKey, 'utf8').digest('hex');
}

/** Gera uma chave nova. O texto puro só existe neste retorno. */
export function generateApiKey(): {
  plainKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const plainKey = `${API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
  return {
    plainKey,
    keyPrefix: plainKey.slice(0, 12),
    keyHash: hashApiKey(plainKey),
  };
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const [scheme, token] = header.split(' ', 2);
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

function clientIp(request: Request): string | null {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim() || null;
  return request.headers.get('x-real-ip');
}

/**
 * Autentica uma requisição da API/MCP pela chave Bearer.
 * O tenant (user_id) vem sempre da chave — nunca de parâmetro do cliente.
 * Lança ApiError (401/403/429) em caso de falha.
 */
export async function authenticateApiKey(
  request: Request,
  requiredScope?: ApiScope
): Promise<ApiKeyContext> {
  const token = bearerToken(request);
  if (!token || !token.startsWith(API_KEY_PREFIX)) {
    throw new ApiError(401, 'unauthorized', 'Missing or invalid API key');
  }

  const admin = supabaseAdmin();
  const { data: key, error } = await admin
    .from('api_keys')
    .select('id, user_id, scopes, expires_at, revoked_at')
    .eq('key_hash', hashApiKey(token))
    .maybeSingle();

  if (error) {
    console.error('[integration] api key lookup failed', error.message);
    throw new ApiError(500, 'internal_error', 'Could not validate API key');
  }
  if (!key) {
    throw new ApiError(401, 'unauthorized', 'Invalid API key');
  }
  if (key.revoked_at) {
    throw new ApiError(401, 'unauthorized', 'API key revoked');
  }
  if (key.expires_at && new Date(key.expires_at).getTime() <= Date.now()) {
    throw new ApiError(401, 'unauthorized', 'API key expired');
  }

  const scopes: string[] = Array.isArray(key.scopes) ? key.scopes : [];
  if (requiredScope && !scopes.includes(requiredScope)) {
    throw new ApiError(
      403,
      'forbidden',
      `Missing required scope: ${requiredScope}`
    );
  }

  const limit = checkRateLimit(`integration:${key.id}`, {
    limit: 300,
    windowMs: 60_000,
  });
  if (!limit.success) {
    const response = rateLimitResponse(limit);
    throw new ApiError(
      429,
      'rate_limited',
      `Rate limit exceeded; retry after ${response.headers.get('Retry-After')}s`
    );
  }

  // Último uso: fire-and-forget, não bloqueia a requisição.
  void admin
    .from('api_keys')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', key.id)
    .then(({ error: updateError }) => {
      if (updateError) {
        console.warn(
          '[integration] last_used_at update failed',
          updateError.message
        );
      }
    });

  return {
    apiKeyId: key.id,
    userId: key.user_id,
    scopes,
    ipAddress: clientIp(request),
  };
}

export function requireScope(ctx: ApiKeyContext, scope: ApiScope): void {
  if (!ctx.scopes.includes(scope)) {
    throw new ApiError(403, 'forbidden', `Missing required scope: ${scope}`);
  }
}
