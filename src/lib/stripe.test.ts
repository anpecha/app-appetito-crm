import { describe, expect, it } from 'vitest'
import {
  constructStripeEvent,
  createStripeClient,
  stripeCryptoProvider,
} from './stripe'

const SECRET = 'whsec_teste_unitario_sem_rede'
const PAYLOAD = JSON.stringify({
  id: 'evt_teste_123',
  object: 'event',
  type: 'checkout.session.completed',
  data: { object: { id: 'cs_teste_123', metadata: { user_id: 'user-1' } } },
})

/** Assina como o Stripe: HMAC-SHA256 de `${timestamp}.${payload}`. */
async function sign(payload: string, secret: string): Promise<string> {
  const timestamp = Math.floor(Date.now() / 1000)
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    enc.encode(`${timestamp}.${payload}`),
  )
  const hex = [...new Uint8Array(mac)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return `t=${timestamp},v1=${hex}`
}

describe('createStripeClient (Cloudflare Workers)', () => {
  it('usa o cliente HTTP baseado em fetch, não o https do Node', () => {
    const client = createStripeClient('sk_test_unitario')
    const httpClient = (
      client as unknown as { getApiField: (f: string) => unknown }
    ).getApiField('httpClient') as { constructor: { name: string } }
    expect(httpClient.constructor.name).toBe('FetchHttpClient')
  })

  it('expõe provider de cripto sutil reutilizável', () => {
    expect(stripeCryptoProvider).toBeTruthy()
    expect(typeof stripeCryptoProvider.computeHMACSignatureAsync).toBe(
      'function',
    )
  })
})

describe('constructStripeEvent (webhook em Workers)', () => {
  it('aceita assinatura válida via verificação assíncrona', async () => {
    const client = createStripeClient('sk_test_unitario')
    const signature = await sign(PAYLOAD, SECRET)
    const event = await constructStripeEvent(PAYLOAD, signature, SECRET, client)
    expect(event.id).toBe('evt_teste_123')
    expect(event.type).toBe('checkout.session.completed')
  })

  it('rejeita assinatura inválida', async () => {
    const client = createStripeClient('sk_test_unitario')
    const signature = await sign(PAYLOAD, 'whsec_outro_segredo')
    await expect(
      constructStripeEvent(PAYLOAD, signature, SECRET, client),
    ).rejects.toThrow()
  })

  it('rejeita payload adulterado após a assinatura', async () => {
    const client = createStripeClient('sk_test_unitario')
    const signature = await sign(PAYLOAD, SECRET)
    const tampered = PAYLOAD.replace('user-1', 'user-2')
    await expect(
      constructStripeEvent(tampered, signature, SECRET, client),
    ).rejects.toThrow()
  })
})
