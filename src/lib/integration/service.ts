import { supabaseAdmin } from '@/lib/automations/admin-client';
import { decrypt } from '@/lib/whatsapp/encryption';
import { sendTextMessage } from '@/lib/whatsapp/meta-api';
import { isValidE164, sanitizePhoneForMeta } from '@/lib/whatsapp/phone-utils';

import type { ApiKeyContext } from './api-key';
import { ApiError, badRequest, notFound } from './errors';

/**
 * Núcleo de serviço da integração (REST /api/v1 e MCP /api/mcp).
 *
 * Segurança: usa o client service-role (ignora RLS), portanto TODA
 * consulta filtra explicitamente por `user_id = ctx.userId`, resolvido
 * da chave de API. Nenhum parâmetro do cliente define o tenant.
 * Escritas geram audit_log com actor_type 'ai'.
 */

type Row = Record<string, unknown>;

function db() {
  return supabaseAdmin();
}

export async function audit(
  ctx: ApiKeyContext,
  action: string,
  resourceType: string,
  resourceId: string | null,
  metadata: Row = {}
): Promise<void> {
  const { error } = await db().from('audit_log').insert({
    user_id: ctx.userId,
    api_key_id: ctx.apiKeyId,
    actor_type: 'ai',
    action,
    resource_type: resourceType,
    resource_id: resourceId,
    metadata,
    ip_address: ctx.ipAddress,
  });
  if (error) console.warn('[integration] audit insert failed', error.message);
}

// ---------- validação de entrada ----------

export function asRecord(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw badRequest('JSON object body is required');
  }
  return value as Row;
}

function optionalString(
  body: Row,
  field: string,
  max = 500
): string | undefined {
  const value = body[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw badRequest(`${field} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw badRequest(`${field} is too long`);
  return trimmed || undefined;
}

function requiredString(body: Row, field: string, max = 500): string {
  const value = optionalString(body, field, max);
  if (!value) throw badRequest(`${field} is required`);
  return value;
}

function optionalNumber(body: Row, field: string): number | undefined {
  const value = body[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw badRequest(`${field} must be a number`);
  }
  return value;
}

export function pagination(params: URLSearchParams): {
  limit: number;
  offset: number;
} {
  const rawLimit = Number(params.get('limit') ?? 50);
  const rawOffset = Number(params.get('offset') ?? 0);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200)
    : 50;
  const offset = Number.isFinite(rawOffset)
    ? Math.max(Math.trunc(rawOffset), 0)
    : 0;
  return { limit, offset };
}

function pageFromArgs(args: Row): { limit: number; offset: number } {
  const params = new URLSearchParams();
  if (typeof args.limit === 'number') params.set('limit', String(args.limit));
  if (typeof args.offset === 'number')
    params.set('offset', String(args.offset));
  return pagination(params);
}

function escapeIlike(term: string): string {
  return term.replace(/[%_\\]/g, (ch) => `\\${ch}`);
}

function throwDb(error: { message: string } | null): void {
  if (error) throw new ApiError(500, 'internal_error', error.message);
}

// ---------- contatos ----------

const CONTACT_COLUMNS =
  'id, phone, name, email, company, avatar_url, created_at, updated_at';

export async function listContacts(
  ctx: ApiKeyContext,
  args: { query?: string; limit?: number; offset?: number }
) {
  const { limit, offset } = pageFromArgs(args as Row);
  let query = db()
    .from('contacts')
    .select(CONTACT_COLUMNS, { count: 'exact' })
    .eq('user_id', ctx.userId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  const term = args.query?.trim();
  if (term) {
    const pattern = `%${escapeIlike(term)}%`;
    query = query.or(
      `name.ilike.${pattern},phone.ilike.${pattern},email.ilike.${pattern},company.ilike.${pattern}`
    );
  }

  const { data, error, count } = await query;
  throwDb(error);
  return { data: data ?? [], total: count ?? 0, limit, offset };
}

export async function getContact(ctx: ApiKeyContext, id: string) {
  const { data, error } = await db()
    .from('contacts')
    .select(CONTACT_COLUMNS)
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  throwDb(error);
  if (!data) throw notFound('Contact');
  return data;
}

export async function createContact(ctx: ApiKeyContext, body: Row) {
  const phone = requiredString(body, 'phone', 32);
  const { data: existing, error: existingError } = await db()
    .from('contacts')
    .select(CONTACT_COLUMNS)
    .eq('user_id', ctx.userId)
    .eq('phone', phone)
    .maybeSingle();
  throwDb(existingError);
  if (existing) {
    throw new ApiError(
      409,
      'conflict',
      `Contact with this phone already exists: ${existing.id}`
    );
  }

  const { data, error } = await db()
    .from('contacts')
    .insert({
      user_id: ctx.userId,
      phone,
      name: optionalString(body, 'name') ?? null,
      email: optionalString(body, 'email') ?? null,
      company: optionalString(body, 'company') ?? null,
    })
    .select(CONTACT_COLUMNS)
    .single();
  throwDb(error);
  if (!data)
    throw new ApiError(500, 'internal_error', 'Contact insert returned no row');
  await audit(ctx, 'contacts.create', 'contact', data.id, { phone });
  return data;
}

export async function updateContact(ctx: ApiKeyContext, id: string, body: Row) {
  await getContact(ctx, id);
  const patch: Row = {};
  for (const field of ['name', 'email', 'company', 'phone'] as const) {
    const value = optionalString(body, field, field === 'phone' ? 32 : 500);
    if (value !== undefined) patch[field] = value;
  }
  if (Object.keys(patch).length === 0)
    throw badRequest('No updatable fields provided');

  const { data, error } = await db()
    .from('contacts')
    .update(patch)
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .select(CONTACT_COLUMNS)
    .single();
  throwDb(error);
  await audit(ctx, 'contacts.update', 'contact', id, {
    fields: Object.keys(patch),
  });
  return data;
}

// ---------- pipelines e deals ----------

export async function listPipelines(ctx: ApiKeyContext) {
  const { data: pipelines, error } = await db()
    .from('pipelines')
    .select('id, name, created_at')
    .eq('user_id', ctx.userId)
    .order('created_at', { ascending: true });
  throwDb(error);

  const ids = (pipelines ?? []).map((p) => p.id);
  let stages: Row[] = [];
  if (ids.length > 0) {
    const { data, error: stagesError } = await db()
      .from('pipeline_stages')
      .select('id, pipeline_id, name, position, color')
      .in('pipeline_id', ids)
      .order('position', { ascending: true });
    throwDb(stagesError);
    stages = data ?? [];
  }

  return (pipelines ?? []).map((pipeline) => ({
    ...pipeline,
    stages: stages.filter((stage) => stage.pipeline_id === pipeline.id),
  }));
}

const DEAL_COLUMNS =
  'id, pipeline_id, stage_id, contact_id, conversation_id, title, value, currency, notes, expected_close_date, status, created_at, updated_at';

export async function listDeals(
  ctx: ApiKeyContext,
  args: {
    pipeline_id?: string;
    stage_id?: string;
    contact_id?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }
) {
  const { limit, offset } = pageFromArgs(args as Row);
  let query = db()
    .from('deals')
    .select(DEAL_COLUMNS, { count: 'exact' })
    .eq('user_id', ctx.userId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (args.pipeline_id) query = query.eq('pipeline_id', args.pipeline_id);
  if (args.stage_id) query = query.eq('stage_id', args.stage_id);
  if (args.contact_id) query = query.eq('contact_id', args.contact_id);
  if (args.status) query = query.eq('status', args.status);

  const { data, error, count } = await query;
  throwDb(error);
  return { data: data ?? [], total: count ?? 0, limit, offset };
}

async function assertStageOwned(ctx: ApiKeyContext, stageId: string) {
  const { data, error } = await db()
    .from('pipeline_stages')
    .select('id, pipeline_id, pipelines!inner(user_id)')
    .eq('id', stageId)
    .eq('pipelines.user_id', ctx.userId)
    .maybeSingle();
  throwDb(error);
  if (!data) throw notFound('Pipeline stage');
  return data as unknown as { id: string; pipeline_id: string };
}

export async function createDeal(ctx: ApiKeyContext, body: Row) {
  const title = requiredString(body, 'title', 300);
  const stageId = requiredString(body, 'stage_id', 64);
  const contactId = requiredString(body, 'contact_id', 64);
  const stage = await assertStageOwned(ctx, stageId);
  await getContact(ctx, contactId);

  const status = optionalString(body, 'status', 16);
  if (status && !['open', 'won', 'lost'].includes(status)) {
    throw badRequest('status must be open, won or lost');
  }

  const { data, error } = await db()
    .from('deals')
    .insert({
      user_id: ctx.userId,
      pipeline_id: stage.pipeline_id,
      stage_id: stageId,
      contact_id: contactId,
      title,
      value: optionalNumber(body, 'value') ?? 0,
      currency: optionalString(body, 'currency', 8) ?? 'BRL',
      notes: optionalString(body, 'notes', 4000) ?? null,
      expected_close_date:
        optionalString(body, 'expected_close_date', 16) ?? null,
      status: status ?? 'open',
    })
    .select(DEAL_COLUMNS)
    .single();
  throwDb(error);
  if (!data)
    throw new ApiError(500, 'internal_error', 'Deal insert returned no row');
  await audit(ctx, 'deals.create', 'deal', data.id, { title });
  return data;
}

export async function updateDeal(ctx: ApiKeyContext, id: string, body: Row) {
  const { data: existing, error: existingError } = await db()
    .from('deals')
    .select(DEAL_COLUMNS)
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  throwDb(existingError);
  if (!existing) throw notFound('Deal');

  const patch: Row = {};
  const title = optionalString(body, 'title', 300);
  if (title !== undefined) patch.title = title;
  const value = optionalNumber(body, 'value');
  if (value !== undefined) patch.value = value;
  const notes = optionalString(body, 'notes', 4000);
  if (notes !== undefined) patch.notes = notes;
  const expectedClose = optionalString(body, 'expected_close_date', 16);
  if (expectedClose !== undefined) patch.expected_close_date = expectedClose;
  const status = optionalString(body, 'status', 16);
  if (status !== undefined) {
    if (!['open', 'won', 'lost'].includes(status)) {
      throw badRequest('status must be open, won or lost');
    }
    patch.status = status;
  }
  const stageId = optionalString(body, 'stage_id', 64);
  if (stageId !== undefined) {
    const stage = await assertStageOwned(ctx, stageId);
    patch.stage_id = stageId;
    patch.pipeline_id = stage.pipeline_id;
  }
  if (Object.keys(patch).length === 0)
    throw badRequest('No updatable fields provided');

  const { data, error } = await db()
    .from('deals')
    .update(patch)
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .select(DEAL_COLUMNS)
    .single();
  throwDb(error);
  await audit(
    ctx,
    stageId ? 'deals.move_stage' : 'deals.update',
    'deal',
    id,
    stageId
      ? { from_stage_id: existing.stage_id, to_stage_id: stageId }
      : { fields: Object.keys(patch) }
  );
  return data;
}

// ---------- notas ----------

export async function listNotes(ctx: ApiKeyContext, contactId: string) {
  await getContact(ctx, contactId);
  const { data, error } = await db()
    .from('contact_notes')
    .select('id, contact_id, note_text, created_at')
    .eq('contact_id', contactId)
    .eq('user_id', ctx.userId)
    .order('created_at', { ascending: false })
    .limit(200);
  throwDb(error);
  return data ?? [];
}

export async function createNote(
  ctx: ApiKeyContext,
  contactId: string,
  body: Row
) {
  await getContact(ctx, contactId);
  const noteText = requiredString(body, 'note_text', 8000);
  const { data, error } = await db()
    .from('contact_notes')
    .insert({ contact_id: contactId, user_id: ctx.userId, note_text: noteText })
    .select('id, contact_id, note_text, created_at')
    .single();
  throwDb(error);
  if (!data)
    throw new ApiError(500, 'internal_error', 'Note insert returned no row');
  await audit(ctx, 'notes.create', 'contact', contactId, { note_id: data.id });
  return data;
}

// ---------- tarefas / follow-up ----------

const TASK_COLUMNS =
  'id, contact_id, deal_id, title, description, due_at, status, completed_at, created_at, updated_at';

export async function listTasks(
  ctx: ApiKeyContext,
  args: {
    status?: string;
    contact_id?: string;
    limit?: number;
    offset?: number;
  }
) {
  const { limit, offset } = pageFromArgs(args as Row);
  let query = db()
    .from('tasks')
    .select(TASK_COLUMNS, { count: 'exact' })
    .eq('user_id', ctx.userId)
    .order('due_at', { ascending: true, nullsFirst: false })
    .range(offset, offset + limit - 1);
  if (args.status) query = query.eq('status', args.status);
  if (args.contact_id) query = query.eq('contact_id', args.contact_id);

  const { data, error, count } = await query;
  throwDb(error);
  return { data: data ?? [], total: count ?? 0, limit, offset };
}

export async function createTask(ctx: ApiKeyContext, body: Row) {
  const title = requiredString(body, 'title', 300);
  const contactId = optionalString(body, 'contact_id', 64);
  if (contactId) await getContact(ctx, contactId);
  const dealId = optionalString(body, 'deal_id', 64);
  if (dealId) {
    const { data, error } = await db()
      .from('deals')
      .select('id')
      .eq('id', dealId)
      .eq('user_id', ctx.userId)
      .maybeSingle();
    throwDb(error);
    if (!data) throw notFound('Deal');
  }

  const { data, error } = await db()
    .from('tasks')
    .insert({
      user_id: ctx.userId,
      contact_id: contactId ?? null,
      deal_id: dealId ?? null,
      title,
      description: optionalString(body, 'description', 4000) ?? null,
      due_at: optionalString(body, 'due_at', 64) ?? null,
    })
    .select(TASK_COLUMNS)
    .single();
  throwDb(error);
  if (!data)
    throw new ApiError(500, 'internal_error', 'Task insert returned no row');
  await audit(ctx, 'tasks.create', 'task', data.id, { title });
  return data;
}

export async function updateTask(ctx: ApiKeyContext, id: string, body: Row) {
  const patch: Row = {};
  const title = optionalString(body, 'title', 300);
  if (title !== undefined) patch.title = title;
  const description = optionalString(body, 'description', 4000);
  if (description !== undefined) patch.description = description;
  const dueAt = optionalString(body, 'due_at', 64);
  if (dueAt !== undefined) patch.due_at = dueAt;
  const status = optionalString(body, 'status', 16);
  if (status !== undefined) {
    if (!['open', 'done', 'cancelled'].includes(status)) {
      throw badRequest('status must be open, done or cancelled');
    }
    patch.status = status;
    patch.completed_at = status === 'done' ? new Date().toISOString() : null;
  }
  if (Object.keys(patch).length === 0)
    throw badRequest('No updatable fields provided');

  const { data, error } = await db()
    .from('tasks')
    .update(patch)
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .select(TASK_COLUMNS)
    .maybeSingle();
  throwDb(error);
  if (!data) throw notFound('Task');
  await audit(ctx, 'tasks.update', 'task', id, { fields: Object.keys(patch) });
  return data;
}

// ---------- conversas (leitura) ----------

export async function listConversations(
  ctx: ApiKeyContext,
  args: {
    status?: string;
    contact_id?: string;
    limit?: number;
    offset?: number;
  }
) {
  const { limit, offset } = pageFromArgs(args as Row);
  let query = db()
    .from('conversations')
    .select(
      'id, contact_id, status, last_message_text, last_message_at, unread_count, created_at, updated_at',
      { count: 'exact' }
    )
    .eq('user_id', ctx.userId)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .range(offset, offset + limit - 1);
  if (args.status) query = query.eq('status', args.status);
  if (args.contact_id) query = query.eq('contact_id', args.contact_id);

  const { data, error, count } = await query;
  throwDb(error);
  return { data: data ?? [], total: count ?? 0, limit, offset };
}

export async function listMessages(
  ctx: ApiKeyContext,
  conversationId: string,
  args: { limit?: number; offset?: number }
) {
  const { data: conversation, error: convError } = await db()
    .from('conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  throwDb(convError);
  if (!conversation) throw notFound('Conversation');

  const { limit, offset } = pageFromArgs(args as Row);
  const { data, error, count } = await db()
    .from('messages')
    .select(
      'id, conversation_id, sender_type, content_type, content_text, template_name, status, created_at',
      { count: 'exact' }
    )
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })
    .range(offset, offset + limit - 1);
  throwDb(error);
  return { data: data ?? [], total: count ?? 0, limit, offset };
}

// ---------- envio WhatsApp (janela de 24h) ----------

/**
 * Envia texto livre apenas dentro da janela de 24h da Meta (última
 * mensagem do cliente há menos de 24h). Fora da janela, retorna 422:
 * abordagem fria exige template aprovado + opt-in (próxima fase).
 */
export async function sendWhatsAppText(ctx: ApiKeyContext, body: Row) {
  const conversationId = requiredString(body, 'conversation_id', 64);
  const text = requiredString(body, 'text', 4096);

  const { data: conversation, error: convError } = await db()
    .from('conversations')
    .select('id, contact_id')
    .eq('id', conversationId)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  throwDb(convError);
  if (!conversation) throw notFound('Conversation');

  const contact = await getContact(ctx, conversation.contact_id);

  const { data: lastInbound, error: inboundError } = await db()
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  throwDb(inboundError);
  const windowOpen =
    lastInbound &&
    Date.now() - new Date(lastInbound.created_at).getTime() <
      24 * 60 * 60 * 1000;
  if (!windowOpen) {
    throw new ApiError(
      422,
      'outside_24h_window',
      'Free-form text is only allowed within 24h of the last customer message; use an approved template outside the window'
    );
  }

  const phone = sanitizePhoneForMeta(contact.phone);
  if (!isValidE164(phone))
    throw badRequest('Contact phone number is not valid E.164');

  const { data: config, error: configError } = await db()
    .from('whatsapp_config')
    .select('phone_number_id, access_token, status')
    .eq('user_id', ctx.userId)
    .maybeSingle();
  throwDb(configError);
  if (!config || config.status !== 'connected') {
    throw new ApiError(
      422,
      'whatsapp_not_connected',
      'WhatsApp is not connected for this account'
    );
  }

  const result = await sendTextMessage({
    phoneNumberId: config.phone_number_id,
    accessToken: decrypt(config.access_token),
    to: phone,
    text,
  });

  const { data: message, error: insertError } = await db()
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_type: 'agent',
      content_type: 'text',
      content_text: text,
      message_id: result.messageId,
      status: 'sent',
    })
    .select('id, conversation_id, content_text, status, created_at')
    .single();
  throwDb(insertError);
  if (!message)
    throw new ApiError(500, 'internal_error', 'Message insert returned no row');

  await db()
    .from('conversations')
    .update({
      last_message_text: text,
      last_message_at: new Date().toISOString(),
    })
    .eq('id', conversationId)
    .eq('user_id', ctx.userId);

  await audit(ctx, 'messages.send', 'conversation', conversationId, {
    message_id: message.id,
    whatsapp_message_id: result.messageId,
  });
  return message;
}
