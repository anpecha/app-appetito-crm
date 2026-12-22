import { NextResponse } from 'next/server'
import { stripe } from '@/lib/stripe'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { createClient } from '@/lib/supabase/server'

/**
 * Cria a sessão de checkout (BUG-013/BUG-042).
 *
 * O cliente manda só `planSlug` (ou, por compatibilidade, `priceId`).
 * O price é resolvido e validado no servidor contra
 * `plans.stripe_price_id` — price arbitrário da conta Stripe é
 * recusado, e success/cancel URLs são montadas no servidor a partir
 * da origin da requisição (nunca vêm do cliente).
 */
export async function POST(req: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'unauthorized', code: 'unauthorized' }, { status: 401 })
  }

  let body: { planSlug?: unknown; priceId?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid_json', code: 'invalid_json' }, { status: 400 })
  }
  const planSlug = typeof body.planSlug === 'string' ? body.planSlug : null
  const priceId = typeof body.priceId === 'string' ? body.priceId : null
  if (!planSlug && !priceId) {
    return NextResponse.json(
      { error: 'planSlug is required', code: 'plan_required' },
      { status: 400 }
    )
  }

  if (!stripe) {
    return NextResponse.json(
      { error: 'payment_not_configured', code: 'payment_not_configured' },
      { status: 409 }
    )
  }

  const db = supabaseAdmin()

  // Resolve o plano no servidor; priceId do cliente só é aceito se
  // corresponder a um plano ativo cadastrado.
  const planQuery = db
    .from('plans')
    .select('id, slug, price_cents, stripe_price_id')
    .eq('active', true)
  const { data: plan, error: planError } = planSlug
    ? await planQuery.eq('slug', planSlug).maybeSingle()
    : await planQuery.eq('stripe_price_id', priceId as string).maybeSingle()
  if (planError) {
    console.error('[create-checkout] plan lookup failed:', planError)
    return NextResponse.json({ error: 'internal_error', code: 'internal_error' }, { status: 500 })
  }
  if (!plan) {
    return NextResponse.json({ error: 'unknown_plan', code: 'unknown_plan' }, { status: 400 })
  }
  if (plan.price_cents === 0) {
    return NextResponse.json({ error: 'free_plan', code: 'free_plan' }, { status: 400 })
  }
  if (!plan.stripe_price_id) {
    return NextResponse.json(
      { error: 'payment_not_configured', code: 'payment_not_configured' },
      { status: 409 }
    )
  }

  const { data: sub, error: subError } = await db
    .from('subscriptions')
    .select('plan_id, status, stripe_customer_id, stripe_subscription_id')
    .eq('user_id', user.id)
    .maybeSingle()
  if (subError) {
    console.error('[create-checkout] subscription lookup failed:', subError)
    return NextResponse.json({ error: 'internal_error', code: 'internal_error' }, { status: 500 })
  }

  // Já tem assinatura paga ativa no Stripe: troca de plano é pelo
  // portal, não por um segundo checkout (cobrança duplicada).
  if (
    sub?.stripe_subscription_id &&
    (sub.status === 'active' || sub.status === 'past_due' || sub.status === 'trial')
  ) {
    return NextResponse.json(
      { error: 'already_subscribed', code: 'already_subscribed' },
      { status: 409 }
    )
  }

  try {
    let customerId: string | null = sub?.stripe_customer_id ?? null
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email,
        metadata: { user_id: user.id },
      })
      customerId = customer.id

      if (sub) {
        const { data: updated, error } = await db
          .from('subscriptions')
          .update({ stripe_customer_id: customerId, updated_at: new Date().toISOString() })
          .eq('user_id', user.id)
          .select('id')
        if (error) throw new Error(`customer link failed: ${error.message}`)
        if (!updated || updated.length === 0) {
          throw new Error('customer link failed: subscription row not found')
        }
      } else {
        // Usuário antigo sem linha de subscription: cria apontando
        // para o plano free; o webhook promove após o pagamento.
        const { data: freePlan, error: freeError } = await db
          .from('plans')
          .select('id')
          .eq('slug', 'free')
          .maybeSingle()
        if (freeError || !freePlan) {
          throw new Error(`free plan lookup failed: ${freeError?.message ?? 'not found'}`)
        }
        const { error } = await db.from('subscriptions').insert({
          user_id: user.id,
          plan_id: freePlan.id,
          status: 'trial',
          stripe_customer_id: customerId,
        })
        if (error) throw new Error(`subscription insert failed: ${error.message}`)
      }
    }

    const origin = new URL(req.url).origin
    const metadata = { user_id: user.id, plan_slug: plan.slug }
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      client_reference_id: user.id,
      mode: 'subscription',
      line_items: [{ price: plan.stripe_price_id, quantity: 1 }],
      success_url: `${origin}/billing?success=true`,
      cancel_url: `${origin}/pricing`,
      metadata,
      subscription_data: { metadata },
    })

    if (!session.url) {
      return NextResponse.json(
        { error: 'checkout_failed', code: 'checkout_failed' },
        { status: 502 }
      )
    }
    return NextResponse.json({ url: session.url })
  } catch (err) {
    console.error('[create-checkout] failed:', err)
    return NextResponse.json({ error: 'checkout_failed', code: 'checkout_failed' }, { status: 502 })
  }
}
