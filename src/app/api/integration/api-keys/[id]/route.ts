import { NextResponse } from 'next/server';

import { supabaseAdmin } from '@/lib/automations/admin-client';
import { apiErrorResponse, ApiError, notFound } from '@/lib/integration/errors';
import { createClient } from '@/lib/supabase/server';

/** Revoga uma chave de API do próprio usuário (sessão do CRM). */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user)
      throw new ApiError(401, 'unauthorized', 'Unauthorized');

    const { data, error } = await supabaseAdmin()
      .from('api_keys')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', user.id)
      .is('revoked_at', null)
      .select('id, name, key_prefix, revoked_at')
      .maybeSingle();
    if (error) throw new ApiError(500, 'internal_error', error.message);
    if (!data) throw notFound('API key');

    await supabaseAdmin()
      .from('audit_log')
      .insert({
        user_id: user.id,
        api_key_id: data.id,
        actor_type: 'user',
        action: 'api_keys.revoke',
        resource_type: 'api_key',
        resource_id: data.id,
        metadata: { name: data.name },
      });

    return NextResponse.json({ data });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
