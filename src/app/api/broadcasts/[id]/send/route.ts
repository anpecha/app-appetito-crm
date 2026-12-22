import { NextResponse, after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import {
  createAndQueueBroadcast,
  processBroadcastFully,
  type BroadcastConfig,
} from '@/lib/broadcasts/server'

/**
 * Send/resume an existing broadcast (BUG-018/023):
 *  - draft/scheduled/failed with saved config → queue recipients and send
 *  - sending (stuck) → resume processing pending recipients
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const admin = supabaseAdmin()
  const { data: broadcast } = await admin
    .from('broadcasts')
    .select('id,name,template_name,template_language,template_variables,config,status')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!broadcast) return NextResponse.json({ error: 'Broadcast not found' }, { status: 404 })

  try {
    if (broadcast.status === 'sending') {
      after(async () => {
        await processBroadcastFully(id).catch((err) =>
          console.error('[broadcasts] resume failed', id, err),
        )
      })
      return NextResponse.json({ id, status: 'sending', resumed: true })
    }

    const config = broadcast.config as BroadcastConfig | null
    if (!config?.audience) {
      return NextResponse.json(
        { error: 'This draft has no saved audience; edit it in the wizard first' },
        { status: 422 },
      )
    }
    const { data: template } = await admin
      .from('message_templates')
      .select('body_text, status')
      .eq('user_id', user.id)
      .eq('name', broadcast.template_name)
      .eq('language', broadcast.template_language)
      .maybeSingle()
    if (!template) return NextResponse.json({ error: 'Template not found' }, { status: 404 })
    if (template.status !== 'Approved') {
      return NextResponse.json(
        { error: `Template is ${template.status ?? 'not approved'}; only Approved templates can be sent` },
        { status: 422 },
      )
    }

    const result = await createAndQueueBroadcast({
      userId: user.id,
      name: broadcast.name,
      templateName: broadcast.template_name,
      templateLanguage: broadcast.template_language,
      templateBody: template.body_text,
      audience: config.audience,
      variables: config.variables ?? broadcast.template_variables ?? {},
      mode: 'send',
      existingId: id,
    })
    after(async () => {
      await processBroadcastFully(result.id).catch((err) =>
        console.error('[broadcasts] send failed', result.id, err),
      )
    })
    return NextResponse.json(result)
  } catch (err) {
    const code = (err as Error & { code?: string }).code
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to send broadcast', code },
      { status: code === 'quota_exceeded' ? 403 : 500 },
    )
  }
}
