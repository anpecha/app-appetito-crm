import Stripe from 'stripe'

/**
 * Cloudflare Workers não tem o módulo `https` do Node, que é o
 * transporte padrão do SDK. O cliente fetch usa a Fetch API global,
 * disponível tanto em Workers quanto em Node >= 18, então a mesma
 * configuração serve para produção e desenvolvimento local.
 */
export function createStripeClient(key: string) {
  return new Stripe(key, {
    apiVersion: '2026-06-24.dahlia',
    typescript: true,
    httpClient: Stripe.createFetchHttpClient(),
  })
}

/**
 * Provider de cripto baseado em Web Crypto (SubtleCrypto), exigido
 * para verificar assinatura de webhook fora do Node: o
 * `constructEvent` síncrono usa o `crypto` do Node e falha em
 * Workers. Reutilizável entre requisições.
 */
export const stripeCryptoProvider = Stripe.createSubtleCryptoProvider()

/** Verifica a assinatura do webhook de forma compatível com Workers. */
export async function constructStripeEvent(
  payload: string,
  signature: string,
  secret: string,
  client: Stripe,
): Promise<Stripe.Event> {
  return client.webhooks.constructEventAsync(
    payload,
    signature,
    secret,
    undefined,
    stripeCryptoProvider,
  )
}

function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) return null
  return createStripeClient(key)
}

export const stripe = getStripe()
export const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET

export function getStripeCustomerEmail(customer: Stripe.Customer | Stripe.DeletedCustomer): string | null {
  if (customer.deleted) return null
  return customer.email
}
