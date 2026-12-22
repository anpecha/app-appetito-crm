# Configuração do Stripe (billing)

Passo manual para ligar a cobrança de planos. Sem ele, a página de
preços mostra "Pagamento ainda não configurado" nos planos pagos e o
checkout retorna `409 payment_not_configured` — por design, nenhum
preço é inventado no código.

Pré-requisitos:

- Migration `018` aplicada no Supabase (cria `stripe_webhook_events`,
  usada para idempotência do webhook).
- Conta Stripe ativa (para produção) ou em modo de teste (para validar).

## 1. Criar produtos e preços recorrentes no Stripe

No painel do Stripe (**Produtos → Adicionar produto**), criar um
produto por plano pago, cada um com **um preço recorrente mensal em
BRL**:

| Plano (slug) | Preço de referência do seed `014` — **confirmar antes** |
| --- | --- |
| Pro (`pro`) | R$ 97,00/mês |
| Business (`business`) | R$ 297,00/mês |
| Enterprise (`enterprise`) | R$ 997,00/mês |

> Esses valores são os que já estão em `plans.price_cents` (seed
> `014_plans_and_subscriptions.sql`) e aparecem na página de preços.
> Se o preço real for outro, ajustar **os dois lados**: o preço no
> Stripe e `plans.price_cents` no banco, para a página não anunciar
> um valor e cobrar outro.

O plano Free não precisa de produto/preço no Stripe.

## 2. Popular `plans.stripe_price_id`

Copiar o ID de cada preço criado (começa com `price_`) e gravar no
Supabase (SQL Editor), um por plano:

```sql
UPDATE plans SET stripe_price_id = 'price_...' WHERE slug = 'pro';
UPDATE plans SET stripe_price_id = 'price_...' WHERE slug = 'business';
UPDATE plans SET stripe_price_id = 'price_...' WHERE slug = 'enterprise';
```

Conferir:

```sql
SELECT slug, price_cents, stripe_price_id FROM plans ORDER BY sort_order;
```

Plano pago com `stripe_price_id` nulo continua aparecendo na página
de preços, mas com o aviso de pagamento não configurado.

## 3. Chaves de API

Cadastrar como **segredos** do Worker (Cloudflare → Workers →
`appetito-crm` → Settings → Variables and Secrets, ou
`wrangler secret put`). Nunca no repo nem em chat:

| Nome | Onde pegar |
| --- | --- |
| `STRIPE_SECRET_KEY` | Stripe → Desenvolvedores → Chaves de API → chave secreta (`sk_...`) |
| `STRIPE_WEBHOOK_SECRET` | Passo 4 abaixo (`whsec_...`) |

Usar chaves de **teste** (`sk_test_...`) até validar o fluxo inteiro;
trocar pelas de produção depois, junto com preços e webhook de
produção (price IDs de teste não valem em produção e vice-versa).

## 4. Webhook

No Stripe (**Desenvolvedores → Webhooks → Adicionar endpoint**):

- **URL:** `https://<domínio-do-app>/api/billing/webhook`
- **Eventos:**
  - `checkout.session.completed`
  - `customer.subscription.updated`
  - `customer.subscription.deleted`
  - `invoice.payment_failed`
  - `invoice.paid`

Depois de criar, revelar o **segredo de assinatura** (`whsec_...`) e
cadastrar como `STRIPE_WEBHOOK_SECRET` (passo 3).

O handler resolve o usuário por `metadata.user_id` (gravado pelo
checkout), busca a subscription no Stripe para price/status/período,
retorna 500 em erro de processamento (o Stripe retenta) e ignora
reentregas pelo `event.id` registrado em `stripe_webhook_events`.

## 4.1. Pix (Pix Automático)

O checkout oferece cartão e Pix. Pix recorrente usa mandato
(Pix Automático): o cliente autoriza os débitos mensais no app do
banco na primeira cobrança. O código já envia
`payment_method_types: ['card', 'pix']` e o mandato com teto igual
ao preço do plano (`amount_type: 'maximum'`).

Passo manual obrigatório, sem o qual a criação da sessão de checkout
é recusada pelo Stripe: ativar o Pix em **Configurações → Pagamentos
→ Métodos de pagamento** da conta Stripe — primeiro no modo de teste,
depois em produção. Upgrade para plano mais caro excede o mandato
autorizado e exige novo checkout/autorização do cliente.

## 5. Portal do cliente (gerenciar assinatura)

O botão "Gerenciar Assinatura" da página de faturamento usa o
**Customer Portal** do Stripe. Ativar/configurar em **Configurações →
Billing → Portal do cliente** (permitir cancelar, trocar de plano e
atualizar forma de pagamento, conforme desejado). Sem isso, o botão
retorna erro.

## 6. Testar em modo de teste

1. Com chaves de teste e preços de teste populados, abrir `/pricing`
   deslogado, clicar em assinar → deve ir para `/login?next=/pricing`
   e voltar para `/pricing` após o login.
2. Assinar com o cartão de teste `4242 4242 4242 4242`, qualquer
   validade futura e qualquer CVC.
3. Conferir no Supabase: `subscriptions` do usuário com `plan_id` do
   plano comprado, `status = 'active'`, `stripe_customer_id`,
   `stripe_subscription_id` e período preenchidos; e um registro em
   `stripe_webhook_events` por evento.
4. Reenviar o mesmo evento pelo painel do Stripe (Webhooks → evento →
   Reenviar): a resposta deve ser `200` com `duplicate: true`, sem
   alterar a assinatura.
5. Testar falha de pagamento com o cartão `4000 0000 0000 0341`
   (anexa, mas falha na cobrança) e confirmar `status = 'past_due'`
   após `invoice.payment_failed`.
6. Cancelar pelo portal e confirmar que a assinatura volta para o
   plano Free com `status = 'expired'`.

Com a Stripe CLI dá para testar localmente sem expor o app:

```bash
stripe login
stripe listen --forward-to localhost:3000/api/billing/webhook
# usar o whsec_... impresso como STRIPE_WEBHOOK_SECRET local
stripe trigger checkout.session.completed
```

> `stripe trigger` gera objetos sintéticos sem `metadata.user_id` de
> um usuário real; serve para validar assinatura/idempotência, não a
> ativação de plano. Para a ativação, fazer um checkout de teste real
> (passo 2) com o `stripe listen` rodando.
