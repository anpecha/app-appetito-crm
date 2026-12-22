import { NextResponse, after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createAndQueueBroadcast,
  processBroadcastFully,
  type AudienceConfig,
} from '@/lib/broadcasts/server'
import { variablesComplete, type VariableMapping } from '@/lib/broadcasts/variables'

/**
 * Create a broadcast server-side (BUG-017/018/023): audience is
 * resolved and recipients queued on the server, quota charged once,
 * and sending continues via after()/cron even if the tab closes.
 * Modes: send | draft | schedule. `existing_id` turns a draft into
 * a send/schedule or updates the draft in place.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const templateName = typeof body.template_name === 'string' ? body.template_name : ''
  const templateLanguage =
    typeof body.template_language === 'string' && body.template_language
      ? body.template_language
      : 'en_US'
  const mode = body.mode === 'draft' || body.mode === 'schedule' ? body.mode : 'send'
  const audience = body.audience as AudienceConfig | undefined
  const variables = (body.variables ?? {}) as Record<string, VariableMapping>
  const scheduledAt =
    mode === 'schedule' && typeof body.scheduled_at === 'string'
      ? body.scheduled_at
      : null

  if (!name || !templateName || !audience?.type) {
    return NextResponse.json(
      { error: 'name, template_name and audience are required' },
      { status: 400 },
    )
  }
  if (mode === 'schedule' && (!scheduledAt || Number.isNaN(Date.parse(scheduledAt)))) {
    return NextResponse.json({ error: 'valid scheduled_at is required' }, { status: 400 })
  }

  // Template must exist, belong to the user and be Approved to send
  // (BUG-020 enforced server-side too, not only in the wizard).
  const { data: template } = await supabase
    .from('message_templates')
    .select('name, language, body_text, status')
    .eq('user_id', user.id)
    .eq('name', templateName)
    .eq('language', templateLanguage)
    .maybeSingle()
  if (!template) {
    return NextResponse.json({ error: 'Template not found' }, { status: 404 })
  }
  if (mode !== 'draft' && template.status !== 'Approved') {
    return NextResponse.json(
      { error: `Template is ${template.status ?? 'not approved'}; only Approved templates can be sent` },
      { status: 422 },
    )
  }
  if (mode !== 'draft' && !variablesComplete(variables, template.body_text)) {
    return NextResponse.json(
      { error: 'All template variables must be mapped to a non-empty value' },
      { status: 422 },
    )
  }

  try {
    const result = await createAndQueueBroadcast({
      userId: user.id,
      name,
      templateName,
      templateLanguage,
      templateBody: template.body_text,
      audience,
      variables,
      mode,
      scheduledAt,
      existingId: typeof body.existing_id === 'string' ? body.existing_id : undefined,
    })
    if (result.status === 'sending') {
      after(async () => {
        await processBroadcastFully(result.id).catch((err) =>
          console.error('[broadcasts] send failed', result.id, err),
        )
      })
    }
    return NextResponse.json(result, { status: 201 })
  } catch (err) {
    const code = (err as Error & { code?: string }).code
    const message = err instanceof Error ? err.message : 'Failed to create broadcast'
    return NextResponse.json(
      { error: message, code: code ?? 'broadcast_failed' },
      { status: code === 'quota_exceeded' ? 403 : 500 },
    )
  }
}
