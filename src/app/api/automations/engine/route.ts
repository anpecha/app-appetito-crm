import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { runAutomationsForTrigger } from '@/lib/automations/engine'
import type { AutomationTriggerType } from '@/types'

const TRIGGER_TYPES: readonly AutomationTriggerType[] = [
  'new_message_received',
  'first_inbound_message',
  'keyword_match',
  'new_contact_created',
  'conversation_assigned',
  'tag_added',
  'time_based',
]

/**
 * Manual trigger for testing or for external integrations that want
 * to fire automations. Auth is required — the caller's user_id is
 * used so RLS-safe data remains per-user.
 *
 * `contact_id` and `context.conversation_id` come from the request
 * body while the engine runs with the service-role client (RLS
 * bypassed), so ownership of both must be verified here before
 * dispatch: without this, knowing another tenant's contact or
 * conversation UUID was enough to write into their data (BUG-006).
 * The engine steps additionally filter by user_id as defense in
 * depth for the webhook/resume paths.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (!body?.trigger_type) {
    return NextResponse.json({ error: 'trigger_type required' }, { status: 400 })
  }
  if (!TRIGGER_TYPES.includes(body.trigger_type)) {
    return NextResponse.json({ error: 'invalid trigger_type' }, { status: 400 })
  }

  const contactId =
    typeof body.contact_id === 'string' && body.contact_id
      ? body.contact_id
      : null
  const context =
    body.context && typeof body.context === 'object' ? body.context : {}
  const conversationId =
    typeof context.conversation_id === 'string' && context.conversation_id
      ? context.conversation_id
      : null

  if (contactId) {
    const { data: contact, error } = await supabase
      .from('contacts')
      .select('id')
      .eq('id', contactId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (error) {
      console.error('[automations/engine] contact lookup failed:', error.message)
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
    if (!contact) {
      return NextResponse.json({ error: 'contact not found' }, { status: 404 })
    }
  }

  if (conversationId) {
    const { data: conversation, error } = await supabase
      .from('conversations')
      .select('id, contact_id')
      .eq('id', conversationId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (error) {
      console.error(
        '[automations/engine] conversation lookup failed:',
        error.message,
      )
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
    if (!conversation) {
      return NextResponse.json(
        { error: 'conversation not found' },
        { status: 404 },
      )
    }
    if (contactId && conversation.contact_id !== contactId) {
      return NextResponse.json(
        { error: 'conversation does not belong to contact' },
        { status: 400 },
      )
    }
  }

  await runAutomationsForTrigger({
    userId: user.id,
    triggerType: body.trigger_type as AutomationTriggerType,
    contactId,
    context: { ...context, conversation_id: conversationId ?? undefined },
  })

  return NextResponse.json({ ok: true })
}
