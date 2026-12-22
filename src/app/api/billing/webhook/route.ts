import { NextResponse } from 'next/server'
import type Stripe from 'stripe'
import { constructStripeEvent, stripe, STRIPE_WEBHOOK_SECRET } from '@/lib/stripe'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { mapStripeStatus } from '@/lib/billing/status'
import {
  invoiceSubscriptionId,
  stripeCustomerId,
  subscriptionPeriod,
  subscriptionPriceId,
  type StripeSubscriptionLike,
} from '@/lib/billing/stripe-subscription'

/**
 * Webhook do Stripe (BUG-007).
 *
 * Regras:
 * - Tenant resolvido por `metadata.user_id` (gravado no checkout),
 *   nunca por e-mail.
 * - Price/status/período vêm da subscription buscada no Stripe
 *   (o evento de checkout não traz line_items expandido).
 * - Todo update checa `error` e linhas afetadas; qualquer falha de
 *   processamento retorna 500 para o Stripe retentar — nada é engolido.
 * - Idempotência por `event.id` na tabela `stripe_webhook_events`
 *   (migration 018): evento já processado retorna 200 sem reprocessar;
 *   o registro é gravado só após o sucesso.
 * - Status desconhecido nunca vira 'active'.
 */

type Db = ReturnType<typeof supabaseAdmin>

interface PlanRow {
  id: string
  slug: string
  stripe_price_id: string | null
}

async function loadPlans(db: Db): Promise<PlanRow[]> {
  const { data, error } = await db.from('plans').select('id, slug, stripe_price_id')
  if (error) throw new Error(`plans lookup failed: ${error.message}`)
  return (data ?? []) as PlanRow[]
}

/** Update que exige pelo menos uma linha afetada. */
async function updateSubscriptionOrThrow(
  db: Db,
  match: { column: 'user_id' | 'stripe_subscription_id'; value: string },
  patch: Record<string, unknown>,
  context: string
): Promise<void> {
  const { data, error } = await db
    .from('subscriptions')
    .update(patch)
    .eq(match.column, match.value)
    .select('id')
  if (error) throw new Error(`${context}: update failed: ${error.message}`)
  if (!data || data.length === 0) {
    throw new Error(`${context}: no subscription row matched ${match.column}=${match.value}`)
  }
}

/**
 * Sincroniza a linha local a partir de uma subscription do Stripe.
 * `userIdHint` vem do metadata (checkout/session ou subscription);
 * sem ele, casa por stripe_subscription_id.
 */
async function syncSubscription(
  db: Db,
  plans: PlanRow[],
  sub: StripeSubscriptionLike & { id: string },
  opts: { userIdHint?: string | null; requirePlan?: boolean; context: string }
): Promise<void> {
  const userId = opts.userIdHint || sub.metadata?.user_id || null
  const priceId = subscriptionPriceId(sub)
  const plan =
    (priceId ? plans.find((p) => p.stripe_price_id === priceId) : undefined) ??
    (sub.metadata?.plan_slug
      ? plans.find((p) => p.slug === sub.metadata?.plan_slug)
      : undefined)

  if (!plan && opts.requirePlan) {
    throw new Error(
      `${opts.context}: no plan matches price ${priceId ?? '(none)'} / slug ${sub.metadata?.plan_slug ?? '(none)'} — populate plans.stripe_price_id`
    )
  }
  if (!plan) {
    console.warn(
      `[stripe-webhook] ${opts.context}: price ${priceId ?? '(none)'} sem plano correspondente; mantendo plan_id atual`
    )
  }

  const mappedStatus = mapStripeStatus(sub.status)
  if (!mappedStatus) {
    console.warn(
      `[stripe-webhook] ${opts.context}: status desconhecido "${sub.status}"; mantendo status atual`
    )
  }

  const period = subscriptionPeriod(sub)
  const patch: Record<string, unknown> = {
    stripe_customer_id: stripeCustomerId(sub.customer),
    stripe_subscription_id: sub.id,
    updated_at: new Date().toISOString(),
  }
  if (plan) patch.plan_id = plan.id
  // Status desconhecido: não toca no status (nunca 'active' por fallback).
  // No checkout (requirePlan) não há status atual confiável: 'past_due' seguro.
  if (mappedStatus) patch.status = mappedStatus
  else if (opts.requirePlan) patch.status = 'past_due'
  if (period.start) patch.current_period_start = period.start
  if (period.end) patch.current_period_end = period.end
  patch.canceled_at = sub.canceled_at
    ? new Date(sub.canceled_at * 1000).toISOString()
    : null

  if (userId) {
    if (!plan) {
      await updateSubscriptionOrThrow(db, { column: 'user_id', value: userId }, patch, opts.context)
      return
    }
    // Upsert por user_id: cobre usuário antigo sem linha de subscription.
    const { error } = await db
      .from('subscriptions')
      .upsert({ user_id: userId, ...patch }, { onConflict: 'user_id' })
    if (error) throw new Error(`${opts.context}: upsert failed: ${error.message}`)
    return
  }

  await updateSubscriptionOrThrow(
    db,
    { column: 'stripe_subscription_id', value: sub.id },
    patch,
    opts.context
  )
}

async function handleEvent(db: Db, event: Stripe.Event): Promise<void> {
  if (!stripe) throw new Error('Stripe not configured')
  const plans = await loadPlans(db)

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session
      const userId = session.metadata?.user_id || session.client_reference_id
      if (!userId) {
        throw new Error('checkout.session.completed: metadata.user_id ausente na session')
      }
      const subscriptionId = stripeCustomerId(
        session.subscription as string | { id?: string } | null
      )
      if (!subscriptionId) {
        console.warn('[stripe-webhook] checkout.session.completed sem subscription; ignorando')
        return
      }
      const sub = await stripe.subscriptions.retrieve(subscriptionId)
      await syncSubscription(db, plans, sub, {
        userIdHint: userId,
        requirePlan: true,
        context: 'checkout.session.completed',
      })
      break
    }

    case 'customer.subscription.updated': {
      const eventSub = event.data.object as Stripe.Subscription
      // Busca a versão atual: evento pode chegar fora de ordem.
      const sub = await stripe.subscriptions.retrieve(eventSub.id)
      await syncSubscription(db, plans, sub, { context: 'customer.subscription.updated' })
      break
    }

    case 'customer.subscription.deleted': {
      const deleted = event.data.object as Stripe.Subscription
      const freePlan = plans.find((p) => p.slug === 'free')
      if (!freePlan) throw new Error('customer.subscription.deleted: plano free não encontrado')
      const patch = {
        plan_id: freePlan.id,
        status: 'expired',
        stripe_subscription_id: null,
        canceled_at: deleted.canceled_at
          ? new Date(deleted.canceled_at * 1000).toISOString()
          : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      try {
        await updateSubscriptionOrThrow(
          db,
          { column: 'stripe_subscription_id', value: deleted.id },
          patch,
          'customer.subscription.deleted'
        )
      } catch (err) {
        // Linha pode já ter sido limpa por um evento anterior; se o
        // metadata aponta o usuário, aplica por user_id. Sem isso, propaga.
        const userId = deleted.metadata?.user_id
        if (!userId) throw err
        await updateSubscriptionOrThrow(
          db,
          { column: 'user_id', value: userId },
          patch,
          'customer.subscription.deleted (fallback user_id)'
        )
      }
      break
    }

    case 'invoice.payment_failed': {
      const invoice = event.data.object as Stripe.Invoice
      const subscriptionId = invoiceSubscriptionId(invoice)
      if (!subscriptionId) {
        console.warn('[stripe-webhook] invoice.payment_failed sem subscription; ignorando')
        return
      }
      const { data: row, error } = await db
        .from('subscriptions')
        .select('id, status')
        .eq('stripe_subscription_id', subscriptionId)
        .maybeSingle()
      if (error) throw new Error(`invoice.payment_failed: lookup failed: ${error.message}`)
      if (!row) {
        // Checkout pode ainda não ter sido processado: 500 faz o Stripe retentar.
        throw new Error(
          `invoice.payment_failed: nenhuma subscription local para ${subscriptionId}`
        )
      }
      if (row.status === 'canceled' || row.status === 'expired') {
        console.warn(
          `[stripe-webhook] invoice.payment_failed para subscription ${row.status}; ignorando`
        )
        return
      }
      await updateSubscriptionOrThrow(
        db,
        { column: 'stripe_subscription_id', value: subscriptionId },
        { status: 'past_due', updated_at: new Date().toISOString() },
        'invoice.payment_failed'
      )
      break
    }

    case 'invoice.paid': {
      const invoice = event.data.object as Stripe.Invoice
      const subscriptionId = invoiceSubscriptionId(invoice)
      if (!subscriptionId) {
        console.warn('[stripe-webhook] invoice.paid sem subscription; ignorando')
        return
      }
      const sub = await stripe.subscriptions.retrieve(subscriptionId)
      await syncSubscription(db, plans, sub, { context: 'invoice.paid' })
      break
    }

    default:
      // Evento não tratado: ack normal (não é erro).
      break
  }
}

export async function POST(req: Request) {
  const buf = await req.text()
  const sig = req.headers.get('stripe-signature')

  if (!sig || !STRIPE_WEBHOOK_SECRET) {
    return NextResponse.json({ error: 'Missing signature or webhook secret' }, { status: 400 })
  }
  if (!stripe) {
    return NextResponse.json({ error: 'Stripe not configured' }, { status: 500 })
  }

  let event: Stripe.Event
  try {
    // constructEventAsync + SubtleCrypto: o constructEvent síncrono usa
    // o crypto do Node e falha no Cloudflare Workers.
    event = await constructStripeEvent(buf, sig, STRIPE_WEBHOOK_SECRET, stripe)
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  const db = supabaseAdmin()

  try {
    // Idempotência: já processado → 200 sem reprocessar.
    const { data: seen, error: seenError } = await db
      .from('stripe_webhook_events')
      .select('event_id')
      .eq('event_id', event.id)
      .maybeSingle()
    if (seenError) {
      throw new Error(`stripe_webhook_events lookup failed: ${seenError.message}`)
    }
    if (seen) {
      return NextResponse.json({ received: true, duplicate: true })
    }

    await handleEvent(db, event)

    const { error: recordError } = await db.from('stripe_webhook_events').insert({
      event_id: event.id,
      processed_at: new Date().toISOString(),
    })
    // 23505 = outra entrega concorrente registrou primeiro; ok.
    if (recordError && recordError.code !== '23505') {
      throw new Error(`stripe_webhook_events insert failed: ${recordError.message}`)
    }
  } catch (err) {
    // 500 → Stripe retenta com backoff. Nunca engolir erro de processamento.
    console.error(`[stripe-webhook] ${event.type} ${event.id} failed:`, err)
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}
