import type Stripe from 'stripe'

/**
 * Montagem da Checkout Session de assinatura (cartão + Pix Automático).
 *
 * Pix recorrente no Stripe exige mandato (Pix Automático): o cliente
 * autoriza no app do banco, na primeira cobrança, os débitos futuros
 * dentro dos termos de `payment_method_options.pix.mandate_options`.
 * Sem `mandate_options`, o Pix não aparece para assinatura.
 *
 * Decisão `amount_type: 'maximum'` com `amount` = preço do plano:
 * - 'fixed' exigiria o valor exato todo mês; qualquer desconto,
 *   prorrateio de troca de plano ou ajuste de preço quebraria o débito.
 * - 'maximum' autoriza débitos de até o preço do plano: downgrade e
 *   valores menores funcionam sem nova autorização, e o cliente vê no
 *   banco exatamente o teto do plano que assinou (autorizar já o teto
 *   do plano mais caro derrubaria a conversão, segundo a doc do Stripe).
 * - Upgrade para plano mais caro pelo portal excede o mandato: a
 *   cobrança falha e o cliente precisa autorizar um novo mandato
 *   (novo checkout). É o comportamento seguro — ninguém é debitado
 *   acima do que autorizou.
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

export function buildCheckoutSessionParams(args: {
  plan: CheckoutPlan
  customerId: string
  userId: string
  origin: string
}): Stripe.Checkout.SessionCreateParams {
  const { plan, customerId, userId, origin } = args
  const metadata = { user_id: userId, plan_slug: plan.slug }
  return {
    customer: customerId,
    client_reference_id: userId,
    mode: 'subscription',
    payment_method_types: ['card', 'pix'],
    payment_method_options: {
      pix: {
        mandate_options: {
          amount: plan.price_cents,
          amount_type: 'maximum',
          currency: 'brl',
          payment_schedule: 'monthly',
          reference: `Zapiloto ${plan.name}`,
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
