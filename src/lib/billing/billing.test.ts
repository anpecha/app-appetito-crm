import { describe, expect, it } from 'vitest'
import { mapStripeStatus } from './status'
import { isUnlimited, normalizeQuotas } from './quotas'
import { toPublicPlan } from './plans'
import { buildCheckoutSessionParams } from './checkout'
import {
  invoiceSubscriptionId,
  subscriptionPeriod,
  subscriptionPriceId,
} from './stripe-subscription'
import type { Plan } from '@/types/billing'

describe('mapStripeStatus', () => {
  it('mapeia os status conhecidos do Stripe', () => {
    expect(mapStripeStatus('active')).toBe('active')
    expect(mapStripeStatus('trialing')).toBe('trial')
    expect(mapStripeStatus('past_due')).toBe('past_due')
    expect(mapStripeStatus('unpaid')).toBe('past_due')
    expect(mapStripeStatus('paused')).toBe('past_due')
    expect(mapStripeStatus('canceled')).toBe('canceled')
    expect(mapStripeStatus('incomplete')).toBe('incomplete')
    expect(mapStripeStatus('incomplete_expired')).toBe('expired')
  })

  it('status desconhecido nunca vira active', () => {
    expect(mapStripeStatus('algum_status_novo')).toBeNull()
    expect(mapStripeStatus('')).toBeNull()
    expect(mapStripeStatus(null)).toBeNull()
    expect(mapStripeStatus(undefined)).toBeNull()
  })
})

describe('normalizeQuotas', () => {
  it('mapeia as chaves max_* de get_quotas para as chaves curtas da UI', () => {
    const quotas = normalizeQuotas({
      max_contacts: { limit: 50, used: 10, remaining: 40 },
      max_broadcasts_monthly: { limit: 5, used: 1, remaining: 4 },
      max_messages_monthly: { limit: 500, used: 0, remaining: 500 },
      max_automations: { limit: 3, used: 3, remaining: 0 },
      max_flows: { limit: 1, used: 0, remaining: 1 },
      // chaves sem barra na UI são ignoradas, não quebram
      max_pipelines: { limit: 1, used: 0, remaining: 1 },
      storage_mb: { limit: 50, used: 0, remaining: 50 },
    })
    expect(quotas.contacts).toEqual({ limit: 50, used: 10, remaining: 40 })
    expect(quotas.broadcasts?.limit).toBe(5)
    expect(quotas.messages?.limit).toBe(500)
    expect(quotas.automations?.used).toBe(3)
    expect(quotas.flows?.limit).toBe(1)
    expect(Object.keys(quotas)).toHaveLength(5)
  })

  it('preserva -1 como ilimitado', () => {
    const quotas = normalizeQuotas({
      max_contacts: { limit: -1, used: 9999, remaining: 999999999 },
    })
    expect(quotas.contacts?.limit).toBe(-1)
    expect(isUnlimited(quotas.contacts?.limit)).toBe(true)
    expect(isUnlimited(50)).toBe(false)
    expect(isUnlimited(undefined)).toBe(false)
  })

  it('entrada vazia/malformada vira objeto vazio, sem throw', () => {
    expect(normalizeQuotas(null)).toEqual({})
    expect(normalizeQuotas(undefined)).toEqual({})
    expect(normalizeQuotas({})).toEqual({})
    expect(normalizeQuotas({ max_contacts: 'lixo' })).toEqual({})
    expect(normalizeQuotas({ max_contacts: { limit: 'x', used: 1 } })).toEqual({})
  })

  it('aceita chaves curtas já normalizadas (defensivo)', () => {
    expect(normalizeQuotas({ contacts: { limit: 10, used: 2, remaining: 8 } }).contacts).toEqual({
      limit: 10,
      used: 2,
      remaining: 8,
    })
  })
})

describe('toPublicPlan', () => {
  const plan: Plan = {
    id: 'p1',
    stripe_price_id: 'price_123',
    name: 'Pro',
    slug: 'pro',
    description: 'Para profissionais',
    price_cents: 9700,
    currency: 'BRL',
    interval: 'month',
    features: ['Até 500 contatos'],
    limits: { max_contacts: 500 },
    sort_order: 1,
    active: true,
  }

  it('não expõe stripe_price_id nem limits; expõe has_price', () => {
    const pub = toPublicPlan(plan)
    expect(pub.has_price).toBe(true)
    expect(pub).not.toHaveProperty('stripe_price_id')
    expect(pub).not.toHaveProperty('limits')
    expect(pub.slug).toBe('pro')
    expect(pub.price_cents).toBe(9700)
  })

  it('has_price=false quando stripe_price_id é null (seed 014)', () => {
    expect(toPublicPlan({ ...plan, stripe_price_id: null }).has_price).toBe(false)
  })
})

describe('stripe-subscription helpers', () => {
  it('lê price e período dos itens (API atual)', () => {
    const sub = {
      items: {
        data: [
          {
            price: { id: 'price_abc' },
            current_period_start: 1_700_000_000,
            current_period_end: 1_702_592_000,
          },
        ],
      },
    }
    expect(subscriptionPriceId(sub)).toBe('price_abc')
    expect(subscriptionPeriod(sub)).toEqual({
      start: new Date(1_700_000_000_000).toISOString(),
      end: new Date(1_702_592_000_000).toISOString(),
    })
  })

  it('cai para o período no topo da subscription (API antiga)', () => {
    const sub = { current_period_start: 1_700_000_000, current_period_end: 1_702_592_000 }
    expect(subscriptionPeriod(sub).start).toBe(new Date(1_700_000_000_000).toISOString())
    expect(subscriptionPriceId(sub)).toBeNull()
    expect(subscriptionPeriod({})).toEqual({ start: null, end: null })
  })

  it('extrai subscription id da invoice nova e da legada', () => {
    expect(
      invoiceSubscriptionId({
        parent: { subscription_details: { subscription: 'sub_new' } },
      })
    ).toBe('sub_new')
    expect(invoiceSubscriptionId({ subscription: 'sub_old' })).toBe('sub_old')
    expect(invoiceSubscriptionId({})).toBeNull()
    expect(invoiceSubscriptionId({ parent: null, subscription: null })).toBeNull()
  })
})

describe('buildCheckoutSessionParams (cartão + Pix Automático)', () => {
  const base = {
    customerId: 'cus_123',
    userId: 'user-1',
    origin: 'https://appetito-crm.appetito-crm.workers.dev',
  }

  it('inclui card e pix com mandato mensal no valor do plano', () => {
    const params = buildCheckoutSessionParams({
      ...base,
      plan: { slug: 'pro', name: 'Pro', price_cents: 9700, stripe_price_id: 'price_pro' },
    })
    expect(params.mode).toBe('subscription')
    // apiVersion '2026-06-24.dahlia': payment_method_types não é mais
    // suportado; mandate_options em subscription só aceita amount e
    // payment_schedule (validado contra a API real em 2026-12-22).
    expect(params.allowed_payment_method_types).toEqual(['card', 'pix'])
    expect(params).not.toHaveProperty('payment_method_types')
    expect(params.payment_method_options?.pix?.mandate_options).toEqual({
      amount: 9700,
      payment_schedule: 'monthly',
    })
    expect(params.line_items).toEqual([{ price: 'price_pro', quantity: 1 }])
    expect(params.metadata).toEqual({ user_id: 'user-1', plan_slug: 'pro' })
    expect(params.subscription_data?.metadata).toEqual({
      user_id: 'user-1',
      plan_slug: 'pro',
    })
  })

  it('mandato acompanha o preço de cada plano', () => {
    for (const [slug, name, cents] of [
      ['business', 'Business', 29700],
      ['enterprise', 'Enterprise', 99700],
    ] as const) {
      const params = buildCheckoutSessionParams({
        ...base,
        plan: { slug, name, price_cents: cents, stripe_price_id: `price_${slug}` },
      })
      const mandate = params.payment_method_options?.pix?.mandate_options
      expect(mandate).toEqual({ amount: cents, payment_schedule: 'monthly' })
    }
  })
})
