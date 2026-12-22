# Aplicar as correções dos bloqueios (PR feature/corrige-bloqueios)

Ordem importa: **migration primeiro, deploy logo em seguida** (na mesma
janela). Sem a migration, o webhook do Stripe retorna 500 e retenta
(não perde, mas não ativa), o dedup do WhatsApp não tem o índice
único e as quotas continuam sem contar. Sem o deploy, o código antigo
chama as RPCs de quota como `authenticated` e recebe permission
denied (fail-open: nada quebra para o usuário, quota só não conta).

## 1. Migration 018 no Supabase

1. Abra o projeto Supabase do CRM → SQL Editor.
2. Cole o conteúdo inteiro de
   `supabase/migrations/018_corrige_bloqueios_banco.sql` e execute.
   É idempotente (pode rodar de novo) e roda numa transação única.
3. O que ela faz: RLS em `plans`, fecha `profiles.role`, remove o
   INSERT aberto em `messages`, corrige e fecha as funções de quota,
   triggers de signup à prova de falha, backfill de
   profile/subscription/tenant_settings de usuários antigos, dedup
   de contatos/mensagens duplicados com reapontamento, índices
   únicos de dedup, tabela `stripe_webhook_events` e coluna
   `broadcasts.config`.
4. Atenção: o dedup apaga cópias de mensagem (reentregas da Meta) e
   contatos duplicados depois de reapontar conversas/deals/notas —
   nenhuma conversa é apagada. A criação dos índices únicos bloqueia
   escrita em `messages`/`contacts` por instantes: aplique em janela
   calma.
5. O backfill dá trial de 14 dias a usuário antigo sem subscription.

## 2. Secrets do Worker (conferir, sem colar em chat)

- `AUTOMATION_CRON_SECRET` — **obrigatório** para o cron de 5 min
  (automações, flows e broadcasts agendados/travados). Sem ele, o
  scheduled só loga erro. Gere um valor aleatório e cadastre com
  `npx wrangler secret put AUTOMATION_CRON_SECRET` no seu computador.
- Já existentes da entrega anterior: `SUPABASE_SERVICE_ROLE_KEY`,
  `ENCRYPTION_KEY`, `META_APP_SECRET`.
- Stripe (quando for vender): `STRIPE_SECRET_KEY` e
  `STRIPE_WEBHOOK_SECRET` — passo a passo em `docs/STRIPE-SETUP.md`,
  incluindo criar produtos/preços e popular `plans.stripe_price_id`.
  Sem isso, plano pago mostra "pagamento ainda não configurado".

## 3. Deploy

```powershell
git checkout master
git pull
npm run deploy
```

O deploy precisa passar pelo build OpenNext (`npm run deploy` já
faz): o `main` do wrangler agora é `custom-worker.ts` (adiciona o
handler `scheduled` do cron). `wrangler deploy` direto num clone sem
`.open-next/` quebra. Depois do primeiro deploy, confira no painel
da Cloudflare (Workers → appetito-crm → Settings → Triggers) o Cron
Trigger `*/5 * * * *` registrado.

## 4. Conferência pós-deploy (smoke)

1. Login entra direto no dashboard (sem loop de onboarding).
2. `/pricing` lista os planos; `/en-US/login` não dá 404.
3. Trocar nome/avatar em Settings salva.
4. Criar contato/automação e enviar mensagem incrementa a quota
   (conferir em `usage_metering` e na página de billing).
5. Mensagem WhatsApp inbound chega uma vez só; template pt_BR envia
   pelo inbox.
6. Broadcast: enviar para poucos contatos, fechar a aba no meio e
   ver o detalhe concluir sozinho (cron retoma em até ~5 min);
   draft salva, reabre no wizard e envia; CSV carrega audiência.
7. Logs do Worker: cron a cada 5 min sem erro de secret.
