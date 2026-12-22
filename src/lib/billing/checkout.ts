import type Stripe from 'stripe'

/**
 * Montagem da Checkout Session de assinatura (cartão + Pix Automático).
 *
 * Pix recorrente no Stripe exige mandato (Pix Automático): o cliente
 * autoriza no app do banco, na primeira cobrança, os débitos futuros
 * dentro dos termos de `payment_method_options.pix.mandate_options`.
 * Sem `mandate_options`, o Pix não aparece para assinatura.
 *
 * Parâmetros validados contra a API real do Stripe (modo teste) em
 * 2026-12-22, na apiVersion do projeto ('2026-06-24.dahlia'):
 * - `payment_method_types` não é mais suportado na criação da
 *   Checkout Session; o Stripe pede `allowed_payment_method_types`
 *   para limitar os métodos da sessão.
 * - Em `mode: 'subscription'`, `mandate_options` NÃO aceita
 *   `amount_type`, `currency` nem `reference` (erro um a um); só
 *   `amount` e `payment_schedule` foram aceitos. A semântica do
 *   mandato é a padrão do Stripe para assinatura: moeda e referência
 *   derivam da assinatura, e o valor autorizado é o `amount`
 *   informado — aqui, o preço do plano. Upgrade para plano mais caro
 *   pelo portal pode exceder o mandato e exigir nova autorização em
 *   novo checkout; ninguém é debitado acima do que autorizou.
 *
 * Pré-requisito operacional: Pix precisa estar ativado nas
 * configurações de métodos de pagamento da conta Stripe (teste e
 * produção); sem isso a criação da sessão é recusada pelo Stripe.
 */

export interface CheckoutPlan {
  slug: string
  name: string
  price_cents: number
  stripe_price_id: string
}

// O SDK instalado (stripe ^22) ainda não tipa
// `allowed_payment_method_types` em SessionCreateParams, embora a
// API na apiVersion do projeto já o exija no lugar de
// `payment_method_types`. Cast mínimo até o SDK acompanhar.
export type CheckoutSessionParams = Stripe.Checkout.SessionCreateParams & {
  allowed_payment_method_types: Array<'card' | 'pix'>
}

export function buildCheckoutSessionParams(args: {
  plan: CheckoutPlan
  customerId: string
  userId: string
  origin: string
}): CheckoutSessionParams {
  const { plan, customerId, userId, origin } = args
  const metadata = { user_id: userId, plan_slug: plan.slug }
  return {
    customer: customerId,
    client_reference_id: userId,
    mode: 'subscription',
    allowed_payment_method_types: ['card', 'pix'],
    payment_method_options: {
      pix: {
        mandate_options: {
          amount: plan.price_cents,
          payment_schedule: 'monthly',
        },
      },
    },
    line_items: [{ price: plan.stripe_price_id, quantity: 1 }],
    success_url: `${origin}/billing?success=true`,
    cancel_url: `${origin}/pricing`,
    metadata,
    subscription_data: { metadata },
  }
}
