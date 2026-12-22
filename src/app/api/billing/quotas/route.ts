import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { createClient } from '@/lib/supabase/server'
import { normalizeQuotas } from '@/lib/billing/quotas'

/**
 * Quotas do usuário logado. A RPC `get_quotas` devolve as chaves de
 * `plans.limits` (max_contacts, ...); aqui elas são mapeadas para as
 * chaves curtas que a página de billing consome (BUG-015). Erro da
 * RPC vira 500 explícito em vez de `quotas:null` silencioso.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'unauthorized', code: 'unauthorized' }, { status: 401 })
  }

  const { data, error } = await supabaseAdmin().rpc('get_quotas', { p_user_id: user.id })
  if (error) {
    console.error('[billing/quotas] get_quotas failed:', error)
    return NextResponse.json(
      { error: 'quotas_unavailable', code: 'quotas_unavailable' },
      { status: 500 }
    )
  }

  return NextResponse.json({ quotas: normalizeQuotas(data) })
}
