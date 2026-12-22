import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { toPublicPlan } from '@/lib/billing/plans'
import type { Plan } from '@/types/billing'

/**
 * Planos públicos para a página de pricing (BUG-013/LIVE-01).
 * Erro de banco vira 500 explícito (nunca `{plans:null}` com 200,
 * que a UI renderizava como grade vazia silenciosa) e a resposta
 * não expõe stripe_price_id/limits crus — só `has_price`.
 */
export async function GET() {
  const { data, error } = await supabaseAdmin()
    .from('plans')
    .select('*')
    .eq('active', true)
    .order('sort_order', { ascending: true })

  if (error) {
    console.error('[billing/plans] lookup failed:', error)
    return NextResponse.json({ error: 'plans_unavailable', code: 'plans_unavailable' }, { status: 500 })
  }

  const plans = ((data ?? []) as Plan[]).map(toPublicPlan)
  return NextResponse.json({ plans })
}
