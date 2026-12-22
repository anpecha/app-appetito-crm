# Deploy do CRM na Cloudflare Workers

O CRM roda na Cloudflare Workers via [OpenNext](https://opennext.js.org/cloudflare)
(`@opennextjs/cloudflare`). Worker: **`appetito-crm`** (ver `wrangler.jsonc`).

## Versões fixadas (não subir sem testar)

- `next` **16.2.12** e `eslint-config-next` **16.2.12** (exatos)
- `@opennextjs/cloudflare` **1.20.2** (exato) — é a última versão do adapter
  que aceita a linha Next 16.2; versões mais novas do adapter exigem
  Next ≥ 16.3.3 / 16.4.5 / 16.5.2. Para atualizar o adapter, subir o Next
  junto e revalidar typecheck, testes e build.
- `wrangler` ^4.86.0

> A nota antiga do `AGENTS.md` (Next 16.2.5 para standalone/Docker) vale
> para o caminho Docker/Render. No Workers o `output: 'standalone'` não é
> usado pelo OpenNext, então a linha 16.2 atualizada é o caminho aqui.

## Variáveis de ambiente

Cadastrar no painel da Cloudflare (Workers → `appetito-crm` → Settings →
Variables and Secrets) ou com `wrangler secret put`. **Nunca** no repo
nem em chat. As `NEXT_PUBLIC_*` são embutidas no build: precisam estar
presentes no ambiente de build (`.env.local` local ou variáveis do
Workers Builds), não só como secret do Worker.

Obrigatórias:

| Nome | Tipo |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | pública (build) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | pública (build, limitada por RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | **segredo** |
| `ENCRYPTION_KEY` | **segredo** (64 hex; rotacionar órfã tokens do WhatsApp) |
| `META_APP_SECRET` | **segredo** |

Recomendada: `NEXT_PUBLIC_SITE_URL` (pública, URL final do Worker/domínio).

Opcionais, conforme o recurso usado:

| Nome | Tipo |
| --- | --- |
| `STRIPE_SECRET_KEY` | **segredo** (billing) |
| `STRIPE_WEBHOOK_SECRET` | **segredo** (billing) |
| `AUTOMATION_CRON_SECRET` | **segredo** (obrigatório para o cron — ver abaixo) |
| `BACKEND_API_URL`, `POTENCIALIZADOR_API_URL`, `ROBO_API_URL`, `CARTAODIGITAL_API_URL` | URLs dos microsserviços do Appetito (proxy) |

## Cron (automações, flows, expiração de trial)

O Worker tem um **Cron Trigger a cada 5 minutos** (`triggers.crons`
no `wrangler.jsonc`: `*/5 * * * *`). Como o worker gerado pelo
OpenNext só exporta o handler `fetch`, o `main` do wrangler é o
`custom-worker.ts` na raiz do repo: ele reexporta o `fetch` do
OpenNext sem alteração e adiciona o handler `scheduled`, que chama
`GET /api/automations/cron` (retoma steps "Wait" e expira trials via
RPC `expire_trial_subscriptions`) e `GET /api/flows/cron` (expira
flow runs abandonados) pelo binding de auto-referência
`WORKER_SELF_REFERENCE`, com o header `x-cron-secret`.

Para funcionar é obrigatório cadastrar o secret
**`AUTOMATION_CRON_SECRET`** no Worker (painel da Cloudflare ou
`wrangler secret put AUTOMATION_CRON_SECRET`), com um valor aleatório
longo gerado pelo operador — nunca no repo nem em chat. Sem ele, o
`scheduled` registra erro no log e não chama os endpoints, e as
rotas HTTP de cron respondem 503 (continuam acessíveis a um pinger
externo que envie o mesmo header, como alternativa/backup).

Atenção no deploy: o `custom-worker.ts` importa
`.open-next/worker.js`, então o build do OpenNext precisa rodar antes
do `wrangler deploy` — os scripts `npm run preview`/`npm run deploy`
já fazem isso. Não rode `wrangler deploy` direto num clone sem
`.open-next/` gerado.

## Limitações conhecidas no Workers

- **Proxy para microsserviços locais não funciona**: os padrões
  `http://127.0.0.1:8000–8003` de `src/app/api/proxy/[...path]` só valem
  em desenvolvimento local. Em produção, apontar as variáveis acima para
  URLs públicas HTTPS dos serviços, ou desativar o proxy.
- **Sem cache incremental (R2) por enquanto**: o CRM é autenticado e
  dinâmico; páginas renderizam por requisição. Se precisar de ISR/cache,
  adicionar o bucket R2 e o override em `open-next.config.ts`.
- **Tamanho do Worker**: build atual ≈ 11,7 MB (gzip ≈ 2,7 MB), dentro
  do limite do plano Workers Free (3 MB gzip) por margem pequena. Se
  passar, é plano pago ou enxugar dependências.
- A rota `src/app/icon.tsx` roda no runtime Node (o adapter não empacota
  rotas edge na função principal).

## Comandos

```bash
npm run preview   # build OpenNext + preview local no wrangler
npm run deploy    # build OpenNext + deploy para a Cloudflare
```

O deploy exige login no wrangler (`npx wrangler login`) na conta dona do
Worker e as variáveis acima já cadastradas. O build precisa das
`NEXT_PUBLIC_*` reais no ambiente (senão o bundle sai com valores
errados) e das demais variáveis presentes, pois rotas do servidor são
coletadas durante o build.
