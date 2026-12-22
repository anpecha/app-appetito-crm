import type { SubscriptionStatus } from '@/types/billing'

/**
 * Mapeia o status de uma subscription do Stripe para o enum local
 * (`subscription_status`). Retorna `null` para status desconhecido —
 * o chamador decide o fallback seguro (manter o status atual ou
 * 'past_due'), nunca 'active' (BUG-007).
 */
const STRIPE_STATUS_MAP: Record<string, SubscriptionStatus> = {
  active: 'active',
  trialing: 'trial',
  past_due: 'past_due',
  // Pagamento esgotou as retentativas: sem acesso pago até regularizar.
  unpaid: 'past_due',
  // Trial terminou sem forma de pagamento: subscription pausada, sem acesso pago.
  paused: 'past_due',
  canceled: 'canceled',
  incomplete: 'incomplete',
  // Primeira fatura nunca foi paga e a subscription expirou (terminal).
  incomplete_expired: 'expired',
}

export function mapStripeStatus(status: string | null | undefined): SubscriptionStatus | null {
  if (!status) return null
  return STRIPE_STATUS_MAP[status] ?? null
}
