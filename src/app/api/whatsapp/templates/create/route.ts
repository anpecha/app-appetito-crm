import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { decrypt } from '@/lib/whatsapp/encryption'

/**
 * Create a message template AND submit it to Meta for approval
 * (BUG-021). Previously the Settings UI only inserted a local Draft
 * that Meta had never seen, so broadcasts with it always failed.
 * Now: validate → submit to Graph API → store locally with the
 * status Meta returns (usually Pending). Without a configured
 * WhatsApp account we refuse instead of creating a misleading Draft.
 */

const META_API_BASE = 'https://graph.facebook.com/v21.0'
const NAME_RE = /^[a-z0-9_]+$/

function normalizeStatus(meta: string): 'Pending' | 'Approved' | 'Rejected' {
  const upper = (meta ?? '').toUpperCase()
  if (upper === 'APPROVED') return 'Approved'
  if (upper === 'REJECTED' || upper === 'DISABLED' || upper === 'PAUSED') return 'Rejected'
  return 'Pending'
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const category = body.category
  const language = typeof body.language === 'string' && body.language ? body.language : 'en_US'
  const bodyText = typeof body.body_text === 'string' ? body.body_text.trim() : ''
  const headerType = typeof body.header_type === 'string' && body.header_type ? body.header_type : null
  const headerContent =
    typeof body.header_content === 'string' && body.header_content.trim()
      ? body.header_content.trim()
      : null
  const footerText =
    typeof body.footer_text === 'string' && body.footer_text.trim()
      ? body.footer_text.trim()
      : null

  if (!NAME_RE.test(name)) {
    return NextResponse.json(
      { error: 'Template name must use only lowercase letters, numbers and underscores' },
      { status: 400 },
    )
  }
  if (!['Marketing', 'Utility', 'Authentication'].includes(category)) {
    return NextResponse.json({ error: 'Invalid category' }, { status: 400 })
  }
  if (!bodyText) {
    return NextResponse.json({ error: 'Body text is required' }, { status: 400 })
  }
  if (headerType && !['text', 'image', 'video', 'document'].includes(headerType)) {
    return NextResponse.json({ error: 'Invalid header type' }, { status: 400 })
  }

  const { data: existing } = await supabase
    .from('message_templates')
    .select('id')
    .eq('user_id', user.id)
    .eq('name', name)
    .eq('language', language)
    .maybeSingle()
  if (existing) {
    return NextResponse.json(
      { error: `A template named "${name}" (${language}) already exists` },
      { status: 409 },
    )
  }

  const { data: config } = await supabase
    .from('whatsapp_config')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle()
  if (!config?.waba_id) {
    return NextResponse.json(
      {
        error:
          'WhatsApp not configured. Connect your WhatsApp Business account in Settings before creating templates.',
      },
      { status: 400 },
    )
  }

  const components: Record<string, unknown>[] = []
  if (headerType === 'text' && headerContent) {
    components.push({ type: 'HEADER', format: 'TEXT', text: headerContent })
  } else if (headerType && headerType !== 'text') {
    // Media headers need a sample handle from Meta's resumable upload;
    // refuse rather than submit something Meta will reject silently.
    return NextResponse.json(
      { error: 'Media headers must be created in Meta WhatsApp Manager for now' },
      { status: 422 },
    )
  }
  const bodyComponent: Record<string, unknown> = { type: 'BODY', text: bodyText }
  const placeholders = [...new Set(bodyText.match(/\{\{\d+\}\}/g) ?? [])]
  if (placeholders.length > 0) {
    bodyComponent.example = {
      body_text: [placeholders.map((_, i) => `Example ${i + 1}`)],
    }
  }
  components.push(bodyComponent)
  if (footerText) components.push({ type: 'FOOTER', text: footerText })

  const accessToken = decrypt(config.access_token)
  const metaRes = await fetch(`${META_API_BASE}/${config.waba_id}/message_templates`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name,
      category: category.toUpperCase(),
      language,
      components,
    }),
  })
  const metaBody = await metaRes.json().catch(() => null)
  if (!metaRes.ok) {
    return NextResponse.json(
      { error: metaBody?.error?.message ?? `Meta API error: ${metaRes.status}` },
      { status: 502 },
    )
  }

  const status = normalizeStatus(metaBody?.status ?? 'PENDING')
  const { data: inserted, error: insertError } = await supabase
    .from('message_templates')
    .insert({
      user_id: user.id,
      name,
      category,
      language,
      body_text: bodyText,
      header_type: headerType,
      header_content: headerContent,
      footer_text: footerText,
      status,
    })
    .select()
    .single()
  if (insertError) {
    // Submitted to Meta but local insert failed: say so explicitly;
    // "Sync from Meta" will reconcile the local catalog.
    return NextResponse.json(
      {
        error: `Template submitted to Meta (${status}) but local save failed: ${insertError.message}. Use Sync from Meta.`,
        submitted: true,
        status,
      },
      { status: 500 },
    )
  }

  return NextResponse.json({ template: inserted, status }, { status: 201 })
}
