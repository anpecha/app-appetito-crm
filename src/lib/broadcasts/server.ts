import { supabaseAdmin } from '@/lib/automations/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import {
  sanitizePhoneForMeta,
  isValidE164,
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils'
import {
  pruneVariables,
  resolveVariables,
  type VariableMapping,
} from './variables'

/**
 * Server-side broadcast sending (BUG-017/018/019/023).
 *
 * Previously the whole fan-out ran in the browser tab: quota was
 * charged per 10-recipient batch (BUG-017) and closing the tab left
 * the campaign in `sending` forever (BUG-018). Now:
 *  - quota is checked and charged ONCE when a campaign starts;
 *  - recipients are queued as rows and processed in batches by
 *    `processBroadcastBatch`, resumed by the Workers cron
 *    (`processPendingBroadcasts`) if the tab/worker goes away;
 *  - audience resolution paginates until exhausted (BUG-019).
 * Concurrency guard: a processor claims a campaign by bumping
 * `updated_at` with an optimistic-lock update; the cron only picks
 * up campaigns whose `updated_at` is stale (>3 min) or scheduled
 * campaigns that are due.
 */

export interface AudienceConfig {
  type: 'all' | 'tags' | 'custom_field' | 'csv'
  tagIds?: string[]
  customField?: { fieldId: string; operator: 'is' | 'is_not' | 'contains'; value: string }
  csvContacts?: { phone: string; name?: string }[]
  excludeTagIds?: string[]
}

export interface BroadcastConfig {
  audience: AudienceConfig
  variables: Record<string, VariableMapping>
  quota_charged?: boolean
}

interface ContactRow {
  id: string
  user_id: string
  name: string | null
  phone: string | null
  email: string | null
  company: string | null
}

const PAGE = 1000
const STALE_MS = 3 * 60 * 1000

type Admin = ReturnType<typeof supabaseAdmin>

async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE) break
  }
  return rows
}

async function contactsByIds(admin: Admin, userId: string, ids: string[]): Promise<ContactRow[]> {
  const out: ContactRow[] = []
  for (let i = 0; i < ids.length; i += 500) {
    const slice = ids.slice(i, i + 500)
    const rows = await fetchAll<ContactRow>((from, to) =>
      admin
        .from('contacts')
        .select('id,user_id,name,phone,email,company')
        .eq('user_id', userId)
        .in('id', slice)
        .range(from, to),
    )
    out.push(...rows)
  }
  return out
}

export async function resolveAudience(
  admin: Admin,
  userId: string,
  audience: AudienceConfig,
): Promise<ContactRow[]> {
  let contacts: ContactRow[] = []

  if (audience.type === 'all') {
    contacts = await fetchAll<ContactRow>((from, to) =>
      admin
        .from('contacts')
        .select('id,user_id,name,phone,email,company')
        .eq('user_id', userId)
        .range(from, to),
    )
  } else if (audience.type === 'tags' && audience.tagIds?.length) {
    const tagRows = await fetchAll<{ contact_id: string }>((from, to) =>
      admin.from('contact_tags').select('contact_id').in('tag_id', audience.tagIds!).range(from, to),
    )
    contacts = await contactsByIds(admin, userId, [...new Set(tagRows.map((r) => r.contact_id))])
  } else if (audience.type === 'custom_field' && audience.customField) {
    const { fieldId, operator, value } = audience.customField
    const matches = await fetchAll<{ contact_id: string }>((from, to) => {
      let q = admin
        .from('contact_custom_values')
        .select('contact_id')
        .eq('custom_field_id', fieldId)
      if (operator === 'is') q = q.eq('value', value)
      else if (operator === 'is_not') q = q.neq('value', value)
      else q = q.ilike('value', `%${value}%`)
      return q.range(from, to)
    })
    contacts = await contactsByIds(admin, userId, [...new Set(matches.map((m) => m.contact_id))])
  } else if (audience.type === 'csv' && audience.csvContacts?.length) {
    contacts = await upsertCsvContacts(admin, userId, audience.csvContacts)
  }

  if (audience.excludeTagIds?.length) {
    // BUG-077 (same point): an error here must abort, never send to
    // people the user explicitly excluded.
    const excludeRows = await fetchAll<{ contact_id: string }>((from, to) =>
      admin.from('contact_tags').select('contact_id').in('tag_id', audience.excludeTagIds!).range(from, to),
    )
    const excluded = new Set(excludeRows.map((r) => r.contact_id))
    contacts = contacts.filter((c) => !excluded.has(c.id))
  }

  // De-duplicate by contact id (tag joins can repeat).
  return [...new Map(contacts.map((c) => [c.id, c])).values()]
}

async function upsertCsvContacts(
  admin: Admin,
  userId: string,
  csvRows: { phone: string; name?: string }[],
): Promise<ContactRow[]> {
  const uniqueByPhone = new Map<string, { phone: string; name?: string }>()
  for (const row of csvRows) if (row.phone) uniqueByPhone.set(row.phone, row)
  const phones = [...uniqueByPhone.keys()]

  const byPhone = new Map<string, ContactRow>()
  for (let i = 0; i < phones.length; i += 500) {
    const { data, error } = await admin
      .from('contacts')
      .select('id,user_id,name,phone,email,company')
      .eq('user_id', userId)
      .in('phone', phones.slice(i, i + 500))
    if (error) throw new Error(error.message)
    for (const c of (data ?? []) as ContactRow[]) if (c.phone) byPhone.set(c.phone, c)
  }

  const missing = phones
    .filter((p) => !byPhone.has(p))
    .map((phone) => ({ user_id: userId, phone, name: uniqueByPhone.get(phone)?.name ?? null }))
  for (let i = 0; i < missing.length; i += 200) {
    const { data, error } = await admin
      .from('contacts')
      .insert(missing.slice(i, i + 200))
      .select('id,user_id,name,phone,email,company')
    if (error) {
      // Unique (user_id, phone) race: re-read instead of failing.
      if (error.code === '23505') {
        const { data: reread } = await admin
          .from('contacts')
          .select('id,user_id,name,phone,email,company')
          .eq('user_id', userId)
          .in('phone', missing.slice(i, i + 200).map((m) => m.phone))
        for (const c of (reread ?? []) as ContactRow[]) if (c.phone) byPhone.set(c.phone, c)
        continue
      }
      throw new Error(error.message)
    }
    for (const c of (data ?? []) as ContactRow[]) if (c.phone) byPhone.set(c.phone, c)
  }

  return phones.map((p) => byPhone.get(p)).filter((c): c is ContactRow => Boolean(c))
}

/** Charge the monthly broadcast quota once per campaign (BUG-017). */
export async function chargeBroadcastQuotaOnce(
  admin: Admin,
  userId: string,
  broadcastId: string,
  config: BroadcastConfig,
): Promise<BroadcastConfig> {
  if (config.quota_charged) return config
  const { data: quotaOk, error: checkError } = await admin.rpc('check_quota', {
    p_user_id: userId,
    p_metric_name: 'max_broadcasts_monthly',
    p_required: 1,
  })
  if (checkError) throw new Error(`quota check failed: ${checkError.message}`)
  if (quotaOk === false) {
    const err = new Error('Broadcast quota exceeded for this month')
    ;(err as Error & { code?: string }).code = 'quota_exceeded'
    throw err
  }
  const { error: incError } = await admin.rpc('increment_usage', {
    p_user_id: userId,
    p_metric_name: 'max_broadcasts_monthly',
    p_increment: 1,
  })
  if (incError) throw new Error(`quota increment failed: ${incError.message}`)
  const next = { ...config, quota_charged: true }
  await admin.from('broadcasts').update({ config: next }).eq('id', broadcastId)
  return next
}

export interface CreateBroadcastInput {
  userId: string
  name: string
  templateName: string
  templateLanguage: string
  templateBody: string
  audience: AudienceConfig
  variables: Record<string, VariableMapping>
  mode: 'send' | 'draft' | 'schedule'
  scheduledAt?: string | null
  /** Existing draft to turn into a send/schedule instead of creating. */
  existingId?: string
}

export async function createAndQueueBroadcast(
  input: CreateBroadcastInput,
): Promise<{ id: string; total: number; status: string }> {
  const admin = supabaseAdmin()
  const variables = pruneVariables(input.variables, input.templateBody)
  const config: BroadcastConfig = { audience: input.audience, variables }

  if (input.mode === 'draft') {
    const row = {
      user_id: input.userId,
      name: input.name,
      template_name: input.templateName,
      template_language: input.templateLanguage,
      template_variables: variables,
      audience_filter: input.audience,
      config,
      status: 'draft',
      total_recipients: 0,
    }
    if (input.existingId) {
      const { data, error } = await admin
        .from('broadcasts')
        .update(row)
        .eq('id', input.existingId)
        .eq('user_id', input.userId)
        .eq('status', 'draft')
        .select('id')
        .single()
      if (error || !data) throw new Error(error?.message ?? 'draft not found')
      return { id: data.id, total: 0, status: 'draft' }
    }
    const { data, error } = await admin.from('broadcasts').insert(row).select('id').single()
    if (error || !data) throw new Error(error?.message ?? 'failed to save draft')
    return { id: data.id, total: 0, status: 'draft' }
  }

  const contacts = await resolveAudience(admin, input.userId, input.audience)
  if (contacts.length === 0) throw new Error('No contacts found for this audience.')

  const status = input.mode === 'schedule' ? 'scheduled' : 'sending'
  let broadcastId: string | undefined = input.existingId
  if (broadcastId) {
    const { data, error } = await admin
      .from('broadcasts')
      .update({
        name: input.name,
        template_name: input.templateName,
        template_language: input.templateLanguage,
        template_variables: variables,
        audience_filter: input.audience,
        config,
        status,
        scheduled_at: input.scheduledAt ?? null,
        total_recipients: contacts.length,
      })
      .eq('id', broadcastId)
      .eq('user_id', input.userId)
      .in('status', ['draft', 'scheduled', 'failed'])
      .select('id')
      .single()
    if (error || !data) throw new Error(error?.message ?? 'broadcast not found or not editable')
    // Fresh recipient set for a (re)send of a draft.
    await admin.from('broadcast_recipients').delete().eq('broadcast_id', broadcastId)
  } else {
    const { data, error } = await admin
      .from('broadcasts')
      .insert({
        user_id: input.userId,
        name: input.name,
        template_name: input.templateName,
        template_language: input.templateLanguage,
        template_variables: variables,
        audience_filter: input.audience,
        config,
        status,
        scheduled_at: input.scheduledAt ?? null,
        total_recipients: contacts.length,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(error?.message ?? 'failed to create broadcast')
    broadcastId = data.id
  }

  const recipientRows = contacts.map((c) => ({
    broadcast_id: broadcastId,
    contact_id: c.id,
    status: 'pending',
  }))
  for (let i = 0; i < recipientRows.length; i += 200) {
    const { error } = await admin
      .from('broadcast_recipients')
      .insert(recipientRows.slice(i, i + 200))
    if (error) {
      await admin.from('broadcasts').update({ status: 'failed' }).eq('id', broadcastId)
      throw new Error(`Failed to queue recipients: ${error.message}`)
    }
  }

  if (!broadcastId) throw new Error('failed to create broadcast')
  if (status === 'sending') {
    await chargeBroadcastQuotaOnce(admin, input.userId, broadcastId, config)
  }
  return { id: broadcastId, total: contacts.length, status }
}

interface BroadcastRow {
  id: string
  user_id: string
  template_name: string
  template_language: string
  template_variables: Record<string, VariableMapping> | null
  config: BroadcastConfig | null
  status: string
  updated_at: string
}

/**
 * Process up to `limit` pending recipients of one campaign.
 * Returns how many remain pending afterwards.
 */
export async function processBroadcastBatch(
  broadcastId: string,
  limit = 50,
): Promise<{ processed: number; remaining: number; status: string }> {
  const admin = supabaseAdmin()
  const { data: broadcast, error } = await admin
    .from('broadcasts')
    .select('id,user_id,template_name,template_language,template_variables,config,status,updated_at')
    .eq('id', broadcastId)
    .single()
  if (error || !broadcast) throw new Error(error?.message ?? 'broadcast not found')
  const b = broadcast as BroadcastRow
  if (b.status !== 'sending') return { processed: 0, remaining: 0, status: b.status }

  // Claim: optimistic lock on updated_at so two processors (initial
  // request + cron) don't send the same recipients twice.
  const claimAt = new Date().toISOString()
  const { data: claimed } = await admin
    .from('broadcasts')
    .update({ updated_at: claimAt })
    .eq('id', broadcastId)
    .eq('status', 'sending')
    .eq('updated_at', b.updated_at)
    .select('id')
  if (!claimed || claimed.length === 0) {
    return { processed: 0, remaining: -1, status: 'sending' }
  }

  const config: BroadcastConfig =
    b.config ?? { audience: { type: 'all' }, variables: b.template_variables ?? {} }
  await chargeBroadcastQuotaOnce(admin, b.user_id, broadcastId, config)

  const { data: configRow } = await admin
    .from('whatsapp_config')
    .select('*')
    .eq('user_id', b.user_id)
    .maybeSingle()
  if (!configRow) {
    await admin.from('broadcasts').update({ status: 'failed' }).eq('id', broadcastId)
    throw new Error('WhatsApp not configured')
  }
  const accessToken = decrypt(configRow.access_token)

  const { data: template } = await admin
    .from('message_templates')
    .select('body_text')
    .eq('user_id', b.user_id)
    .eq('name', b.template_name)
    .eq('language', b.template_language)
    .maybeSingle()
  const variables = template?.body_text
    ? pruneVariables(config.variables ?? {}, template.body_text)
    : (config.variables ?? {})

  const { data: recipients, error: recError } = await admin
    .from('broadcast_recipients')
    .select('id, contact_id, contact:contacts(id,name,phone,email,company)')
    .eq('broadcast_id', broadcastId)
    .eq('status', 'pending')
    .limit(limit)
  if (recError) throw new Error(recError.message)

  const rows = (recipients ?? []) as unknown as {
    id: string
    contact_id: string
    contact: ContactRow | null
  }[]

  // Custom values for this batch only.
  const customIndex = new Map<string, Map<string, string>>()
  const contactIds = rows.map((r) => r.contact_id)
  if (contactIds.length > 0) {
    const { data: customVals } = await admin
      .from('contact_custom_values')
      .select('contact_id, custom_field_id, value')
      .in('contact_id', contactIds)
    for (const row of customVals ?? []) {
      const bucket = customIndex.get(row.contact_id) ?? new Map<string, string>()
      bucket.set(row.custom_field_id, row.value ?? '')
      customIndex.set(row.contact_id, bucket)
    }
  }

  let processed = 0
  for (const recipient of rows) {
    const phone = recipient.contact?.phone
    if (!phone) {
      await admin
        .from('broadcast_recipients')
        .update({ status: 'failed', error_message: 'No phone number on contact' })
        .eq('id', recipient.id)
        .eq('status', 'pending')
      processed++
      continue
    }
    const sanitized = sanitizePhoneForMeta(phone)
    if (!isValidE164(sanitized)) {
      await admin
        .from('broadcast_recipients')
        .update({ status: 'failed', error_message: 'Invalid phone number format' })
        .eq('id', recipient.id)
        .eq('status', 'pending')
      processed++
      continue
    }
    const params = recipient.contact
      ? resolveVariables(variables, recipient.contact, customIndex.get(recipient.contact_id), template?.body_text)
      : []
    let sentMessageId: string | null = null
    let lastError: string | null = null
    for (const variant of phoneVariants(sanitized)) {
      try {
        const result = await sendTemplateMessage({
          phoneNumberId: configRow.phone_number_id,
          accessToken,
          to: variant,
          templateName: b.template_name,
          language: b.template_language || 'en_US',
          params,
        })
        sentMessageId = result.messageId
        lastError = null
        break
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Unknown error'
        if (!isRecipientNotAllowedError(lastError)) break
      }
    }
    await admin
      .from('broadcast_recipients')
      .update(
        sentMessageId
          ? {
              status: 'sent',
              sent_at: new Date().toISOString(),
              whatsapp_message_id: sentMessageId,
              error_message: null,
            }
          : { status: 'failed', error_message: lastError ?? 'Unknown error' },
      )
      .eq('id', recipient.id)
      .eq('status', 'pending')
    processed++
  }

  const { count: remaining } = await admin
    .from('broadcast_recipients')
    .select('id', { count: 'exact', head: true })
    .eq('broadcast_id', broadcastId)
    .eq('status', 'pending')

  let status = 'sending'
  if ((remaining ?? 0) === 0) {
    const { count: sentCount } = await admin
      .from('broadcast_recipients')
      .select('id', { count: 'exact', head: true })
      .eq('broadcast_id', broadcastId)
      .in('status', ['sent', 'delivered', 'read', 'replied'])
    status = (sentCount ?? 0) === 0 ? 'failed' : 'sent'
    await admin.from('broadcasts').update({ status }).eq('id', broadcastId)
  } else {
    // Release the claim timestamp so the next batch/cron can proceed.
    await admin
      .from('broadcasts')
      .update({ updated_at: new Date(Date.now() - STALE_MS - 1000).toISOString() })
      .eq('id', broadcastId)
      .eq('status', 'sending')
  }
  return { processed, remaining: remaining ?? 0, status }
}

/** Drain a campaign in batches (used by the send route via after()). */
export async function processBroadcastFully(broadcastId: string): Promise<void> {
  for (let guard = 0; guard < 1000; guard++) {
    const { remaining, status } = await processBroadcastBatch(broadcastId, 50)
    if (status !== 'sending' || remaining === 0) return
    if (remaining === -1) return // another processor owns it
  }
}

/**
 * Cron entry point: start due scheduled campaigns and resume stale
 * `sending` ones (tab closed, worker restarted — BUG-018/023).
 */
export async function processPendingBroadcasts(): Promise<{
  started: number
  resumed: number
}> {
  const admin = supabaseAdmin()
  const now = new Date()
  let started = 0
  let resumed = 0

  const { data: due } = await admin
    .from('broadcasts')
    .select('id,user_id,config')
    .eq('status', 'scheduled')
    .lte('scheduled_at', now.toISOString())
    .limit(20)
  for (const row of due ?? []) {
    const { data: flipped } = await admin
      .from('broadcasts')
      .update({ status: 'sending' })
      .eq('id', row.id)
      .eq('status', 'scheduled')
      .select('id')
    if (flipped && flipped.length > 0) {
      started++
      await processBroadcastFully(row.id).catch((err) =>
        console.error('[broadcasts cron] scheduled send failed', row.id, err),
      )
    }
  }

  const staleBefore = new Date(now.getTime() - STALE_MS).toISOString()
  const { data: stale } = await admin
    .from('broadcasts')
    .select('id')
    .eq('status', 'sending')
    .lt('updated_at', staleBefore)
    .limit(20)
  for (const row of stale ?? []) {
    resumed++
    await processBroadcastFully(row.id).catch((err) =>
      console.error('[broadcasts cron] resume failed', row.id, err),
    )
  }

  return { started, resumed }
}

export async function cancelBroadcast(userId: string, broadcastId: string): Promise<void> {
  const admin = supabaseAdmin()
  const { data, error } = await admin
    .from('broadcasts')
    .update({ status: 'failed' })
    .eq('id', broadcastId)
    .eq('user_id', userId)
    .in('status', ['sending', 'scheduled'])
    .select('id')
  if (error) throw new Error(error.message)
  if (!data || data.length === 0) throw new Error('broadcast not found or not cancellable')
  await admin
    .from('broadcast_recipients')
    .update({ status: 'failed', error_message: 'Cancelled by user' })
    .eq('broadcast_id', broadcastId)
    .eq('status', 'pending')
}
