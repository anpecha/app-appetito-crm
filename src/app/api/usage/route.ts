import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { createClient } from '@/lib/supabase/server'

/**
 * Quota check/increment for browser flows (e.g. creating a contact).
 * The quota RPCs are service-role only since migration 018 (BUG-005):
 * exposing them to `authenticated` would let anyone pass an arbitrary
 * p_user_id or a negative increment. The tenant always comes from the
 * session here, never from the body, and the metric is whitelisted.
 */
const METRICS = new Set([
  'max_contacts',
  'max_messages_monthly',
  'max_pipelines',
  'max_broadcasts_monthly',
  'max_automations',
  'max_flows',
])

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'unauthorized', code: 'unauthorized' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const action = body?.action
  const metric = body?.metric
  if ((action !== 'check' && action !== 'increment') || !METRICS.has(metric)) {
    return NextResponse.json({ error: 'invalid_request', code: 'invalid_request' }, { status: 400 })
  }

  if (action === 'check') {
    const { data, error } = await supabaseAdmin().rpc('check_quota', {
      p_user_id: user.id,
      p_metric_name: metric,
      p_required: 1,
    })
    if (error) {
      console.error('[usage] check_quota failed:', error)
      return NextResponse.json({ error: 'quota_unavailable', code: 'quota_unavailable' }, { status: 500 })
    }
    return NextResponse.json({ ok: data !== false })
  }

  const { error } = await supabaseAdmin().rpc('increment_usage', {
    p_user_id: user.id,
    p_metric_name: metric,
    p_increment: 1,
  })
  if (error) {
    console.error('[usage] increment_usage failed:', error)
    return NextResponse.json({ error: 'quota_unavailable', code: 'quota_unavailable' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
