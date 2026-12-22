/**
 * Extração defensiva de campos de objetos do Stripe entre versões de API:
 * - período atual saiu da subscription e foi para os itens
 *   (`items.data[].current_period_start/end`);
 * - invoice perdeu `subscription` e ganhou
 *   `parent.subscription_details.subscription`.
 * Aceita objetos estruturais para poder ser testado sem o SDK.
 */

interface SubscriptionItemLike {
  current_period_start?: number | null
  current_period_end?: number | null
  price?: { id?: string | null } | null
}

export interface StripeSubscriptionLike {
  id?: string
  status?: string
  customer?: string | { id?: string } | null
  metadata?: Record<string, string> | null
  canceled_at?: number | null
  current_period_start?: number | null
  current_period_end?: number | null
  items?: { data?: SubscriptionItemLike[] } | null
}

export function subscriptionPriceId(sub: StripeSubscriptionLike): string | null {
  return sub.items?.data?.[0]?.price?.id ?? null
}

export function subscriptionPeriod(sub: StripeSubscriptionLike): {
  start: string | null
  end: string | null
} {
  const item = sub.items?.data?.[0]
  const start = item?.current_period_start ?? sub.current_period_start ?? null
  const end = item?.current_period_end ?? sub.current_period_end ?? null
  return {
    start: start ? new Date(start * 1000).toISOString() : null,
    end: end ? new Date(end * 1000).toISOString() : null,
  }
}

export function stripeCustomerId(
  customer: string | { id?: string } | null | undefined
): string | null {
  if (!customer) return null
  return typeof customer === 'string' ? customer : (customer.id ?? null)
}

export interface StripeInvoiceLike {
  subscription?: string | { id?: string } | null
  parent?: {
    subscription_details?: {
      subscription?: string | { id?: string } | null
    } | null
  } | null
}

export function invoiceSubscriptionId(invoice: StripeInvoiceLike): string | null {
  const fromParent = invoice.parent?.subscription_details?.subscription
  if (fromParent) return typeof fromParent === 'string' ? fromParent : (fromParent.id ?? null)
  const legacy = invoice.subscription
  if (legacy) return typeof legacy === 'string' ? legacy : (legacy.id ?? null)
  return null
}
