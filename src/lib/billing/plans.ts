import type { Plan, PublicPlan } from '@/types/billing'

/**
 * Forma pública de um plano para GET /api/billing/plans: nunca expõe
 * `stripe_price_id` nem `limits` crus; a UI só precisa saber se o
 * pagamento está configurado (`has_price`) — BUG-013.
 */
export function toPublicPlan(plan: Plan): PublicPlan {
  return {
    id: plan.id,
    name: plan.name,
    slug: plan.slug,
    description: plan.description,
    price_cents: plan.price_cents,
    currency: plan.currency,
    interval: plan.interval,
    features: Array.isArray(plan.features) ? plan.features : [],
    sort_order: plan.sort_order,
    active: plan.active,
    has_price: Boolean(plan.stripe_price_id),
  }
}
