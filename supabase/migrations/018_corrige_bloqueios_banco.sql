-- ============================================================
-- 018 — Corrige bloqueios de banco/RLS (QA 2026-12-22)
-- ============================================================
-- Bugs corrigidos nesta migration:
--   BUG-002  plans sem RLS (anon podia alterar preço/limites)
--   BUG-003  usuário virava admin editando o próprio profile
--   BUG-004  INSERT em messages aberto para anon (policy PUBLIC)
--   BUG-005  funções de quota quebradas (search_path='' sem
--            qualificar tabelas) e expostas via RPC
--   BUG-026  triggers de signup derrubavam o cadastro
--   BUG-057  funções de contador de broadcast executáveis por anon
--   BUG-058  sem backfill de subscription/settings/profile
-- Suporte a correções de código de outras áreas:
--   BUG-007  tabela stripe_webhook_events (idempotência do webhook)
--   BUG-008  unique parcial em messages(message_id) (dedup WhatsApp)
--   BUG-009  unique (user_id, phone) em contacts (dedup de contato)
--   BUG-023  broadcasts.config JSONB (draft retomável);
--            broadcasts.scheduled_at JÁ EXISTE desde a 001.
--
-- IDEMPOTENTE: pode rodar mais de uma vez (IF EXISTS/IF NOT EXISTS,
-- DROP POLICY/TRIGGER IF EXISTS + CREATE, ON CONFLICT DO NOTHING).
-- Não edita nenhuma migration antiga.
--
-- ORDEM DE APLICAÇÃO: aplicar DEPOIS das migrations 001–017 e
-- ANTES/JUNTO do deploy do código que usa stripe_webhook_events,
-- broadcasts.config e os uniques (o código novo tolera a tabela/
-- coluna já existirem; o código antigo ignora os objetos novos).
--
-- ATENÇÃO — CHAMADORES DE QUOTA (BUG-005): as funções de quota
-- passam a ser executáveis SÓ por service_role. Hoje estes
-- chamadores usam client autenticado (anon key + sessão) e
-- PRECISAM trocar para o client service_role na mesma entrega,
-- senão check_quota/increment_usage retornam erro de permissão
-- (os chamadores atuais tratam erro como "liberado", então nada
-- quebra para o usuário, mas a quota volta a não contar):
--   src/app/api/automations/route.ts        (check_quota, increment_usage)
--   src/app/api/whatsapp/broadcast/route.ts (check_quota, increment_usage)
--   src/app/api/whatsapp/send/route.ts      (increment_usage)
--   src/components/contacts/contact-form.tsx (check_quota, increment_usage)
--     ^ este roda no BROWSER: não pode usar service_role. A troca
--       correta é mover criação de contato/quota para rota
--       server-side; até lá, a chamada falha e é ignorada
--       (fail-open, igual ao comportamento atual com a função
--       quebrada). Não reabrir EXECUTE para authenticated:
--       p_user_id é parâmetro livre e incremento negativo zeraria
--       a própria quota / inflaria a de outro tenant.
-- Já usam service_role e continuam funcionando sem mudança:
--   src/app/api/billing/quotas/route.ts     (get_quotas)
--   src/app/api/whatsapp/webhook/route.ts   (increment_usage)
-- expire_trial_subscriptions e recompute_broadcast_counts não têm
-- chamador no código (só trigger/ops manual); ficam service_role.
--
-- DEDUPLICAÇÃO (BUG-008/009) — o que acontece com duplicados:
--   messages: por message_id (wamid da Meta, único global),
--     mantém a linha mais antiga e APAGA as cópias de reentrega.
--   contacts: por (user_id, phone) EXATO (variantes +55/55 não são
--     fundidas aqui; normalização é responsabilidade do código),
--     mantém o contato mais antigo, reaponta TODAS as referências
--     (conversations, deals, contact_notes, contact_tags,
--     contact_custom_values, broadcast_recipients,
--     automation_logs, automation_pending_executions, flow_runs,
--     tasks) para ele, preenche campos nulos do mantido
--     (name/email/company/avatar_url) a partir dos duplicados e só
--     então apaga os duplicados. Em contact_tags/
--     contact_custom_values, linhas que colidiriam com uma já
--     existente no contato mantido são apagadas (a do mantido fica).
--     Nenhuma conversa/deal/nota é apagada.
--
-- LOCKS: a migration roda numa transação só. CREATE UNIQUE INDEX
-- (sem CONCURRENTLY, para manter a transação/idempotência) bloqueia
-- escrita nas tabelas messages/contacts durante a criação do índice
-- — rápido no volume atual; mesmo assim, aplicar em janela calma.
-- ============================================================

BEGIN;

-- ============================================================
-- BUG-002 — plans: RLS + SELECT só de planos ativos + sem escrita
-- Coluna de ativação conferida na 014: `active BOOLEAN`.
-- A rota pública GET /api/billing/plans usa service_role (bypassa
-- RLS); a policy abaixo é para leitura direta via PostgREST.
-- ============================================================
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view active plans" ON public.plans;
CREATE POLICY "Anyone can view active plans"
  ON public.plans FOR SELECT
  TO anon, authenticated
  USING (active = true);

-- Revoga tudo (INSERT/UPDATE/DELETE/TRUNCATE/...) e devolve só SELECT.
REVOKE ALL ON TABLE public.plans FROM anon, authenticated;
GRANT SELECT ON TABLE public.plans TO anon, authenticated;

-- ============================================================
-- BUG-003 — profiles: UPDATE só das colunas editáveis pelo usuário
-- Colunas conferidas em 001/011: id, user_id, full_name, email,
-- avatar_url, role, beta_features, created_at, updated_at.
-- A UI (src/components/settings/profile-form.tsx) atualiza via
-- PostgREST apenas full_name e avatar_url — são as únicas liberadas.
-- role, email, beta_features, user_id, id, created_at, updated_at
-- ficam fora: e-mail muda pelo Supabase Auth, role/beta só por
-- service_role/SQL. (O trigger set_updated_at continua funcionando:
-- ele altera NEW.updated_at sem depender de privilégio de coluna.)
-- Mesmo ponto, INSERT: nenhum código do cliente insere em profiles
-- (quem cria é o trigger de signup), mas a policy de INSERT da 001
-- permitiria a um usuário sem profile inserir role='admin'. Limita
-- as colunas inseríveis às seguras e revoga DELETE (sem policy de
-- DELETE já era negado; o REVOKE é defesa em profundidade).
-- ============================================================
REVOKE UPDATE ON TABLE public.profiles FROM anon, authenticated;
GRANT UPDATE (full_name, avatar_url) ON TABLE public.profiles TO authenticated;

REVOKE INSERT, DELETE ON TABLE public.profiles FROM anon, authenticated;
GRANT INSERT (user_id, full_name, email, avatar_url)
  ON TABLE public.profiles TO authenticated;

-- ============================================================
-- BUG-004 — messages: dropar a policy de INSERT aberta (PUBLIC).
-- Service role bypassa RLS e não precisa de policy; a policy
-- "Users can view own messages" (FOR ALL, dono da conversa) fica.
-- ============================================================
DROP POLICY IF EXISTS "Service role can insert messages" ON public.messages;

-- ============================================================
-- BUG-005 — funções de quota (015) e expire_trial (014):
-- tabelas qualificadas com public. (search_path='' continua) e
-- EXECUTE só para service_role. Lógica idêntica à original.
-- ============================================================
CREATE OR REPLACE FUNCTION public.increment_usage(
  p_user_id UUID,
  p_metric_name TEXT,
  p_increment INTEGER DEFAULT 1
)
RETURNS void
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_period_start TIMESTAMPTZ;
  v_period_end TIMESTAMPTZ;
BEGIN
  v_period_start := DATE_TRUNC('month', NOW());
  v_period_end := v_period_start + INTERVAL '1 month';

  INSERT INTO public.usage_metering (user_id, metric_name, metric_value, period_start, period_end)
  VALUES (p_user_id, p_metric_name, p_increment, v_period_start, v_period_end)
  ON CONFLICT (user_id, metric_name, period_start)
  DO UPDATE SET metric_value = public.usage_metering.metric_value + p_increment,
               updated_at = NOW();
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.get_remaining_quota(
  p_user_id UUID,
  p_metric_name TEXT
)
RETURNS BIGINT
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_used BIGINT;
  v_limit BIGINT;
  v_plan_slug TEXT;
  v_plan_limits JSONB;
BEGIN
  SELECT metric_value INTO v_used
  FROM public.usage_metering
  WHERE user_id = p_user_id
    AND metric_name = p_metric_name
    AND period_start = DATE_TRUNC('month', NOW());

  SELECT p.slug, p.limits INTO v_plan_slug, v_plan_limits
  FROM public.subscriptions s
  JOIN public.plans p ON s.plan_id = p.id
  WHERE s.user_id = p_user_id
    AND s.status IN ('trial', 'active');

  v_limit := COALESCE((v_plan_limits->>p_metric_name)::BIGINT, 0);

  IF v_limit = -1 THEN
    RETURN 999999999;
  END IF;

  RETURN GREATEST(v_limit - COALESCE(v_used, 0), 0);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.check_quota(
  p_user_id UUID,
  p_metric_name TEXT,
  p_required BIGINT DEFAULT 1
)
RETURNS BOOLEAN
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_remaining BIGINT;
BEGIN
  v_remaining := public.get_remaining_quota(p_user_id, p_metric_name);
  RETURN v_remaining >= p_required;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.get_quotas(p_user_id UUID)
RETURNS JSONB
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_plan_slug TEXT;
  v_plan_limits JSONB;
  v_quotas JSONB;
  v_metric TEXT;
  v_used BIGINT;
  v_limit BIGINT;
  v_remaining BIGINT;
BEGIN
  SELECT p.slug, p.limits INTO v_plan_slug, v_plan_limits
  FROM public.subscriptions s
  JOIN public.plans p ON s.plan_id = p.id
  WHERE s.user_id = p_user_id
    AND s.status IN ('trial', 'active');

  v_quotas := '{}'::JSONB;

  FOR v_metric IN SELECT jsonb_object_keys(v_plan_limits)
  LOOP
    v_limit := COALESCE((v_plan_limits->>v_metric)::BIGINT, 0);

    SELECT metric_value INTO v_used
    FROM public.usage_metering
    WHERE user_id = p_user_id
      AND metric_name = v_metric
      AND period_start = DATE_TRUNC('month', NOW());

    v_used := COALESCE(v_used, 0);

    IF v_limit = -1 THEN
      v_remaining := 999999999;
    ELSE
      v_remaining := GREATEST(v_limit - v_used, 0);
    END IF;

    v_quotas := jsonb_set(v_quotas, ARRAY[v_metric], jsonb_build_object(
      'limit', v_limit,
      'used', v_used,
      'remaining', v_remaining
    ));
  END LOOP;

  RETURN v_quotas;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.expire_trial_subscriptions()
RETURNS void
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.subscriptions
  SET status = 'expired',
      updated_at = NOW()
  WHERE status = 'trial'
    AND trial_end < NOW();
END;
$$ LANGUAGE plpgsql;

REVOKE EXECUTE ON FUNCTION public.increment_usage(UUID, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_remaining_quota(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.check_quota(UUID, TEXT, BIGINT)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_quotas(UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.expire_trial_subscriptions()
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.increment_usage(UUID, TEXT, INTEGER)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.get_remaining_quota(UUID, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.check_quota(UUID, TEXT, BIGINT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.get_quotas(UUID)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_trial_subscriptions()
  TO service_role;

-- ============================================================
-- BUG-057 — contadores de broadcast (005): EXECUTE só service_role.
-- Quem chama no fluxo normal é o trigger
-- broadcast_recipient_aggregate_trigger (SECURITY DEFINER, roda
-- como dono), então revogar de anon/authenticated não quebra o
-- envio nem o webhook. _bcast_cols_for_status é pura, mas entra
-- no mesmo REVOKE por higiene.
-- ============================================================
REVOKE EXECUTE ON FUNCTION public._bcast_bump(UUID, TEXT, INTEGER)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._bcast_cols_for_status(TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.recompute_broadcast_counts(UUID)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public._bcast_bump(UUID, TEXT, INTEGER)
  TO service_role;
GRANT EXECUTE ON FUNCTION public._bcast_cols_for_status(TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.recompute_broadcast_counts(UUID)
  TO service_role;

-- ============================================================
-- BUG-026 — triggers de signup não derrubam mais o cadastro:
-- ON CONFLICT DO NOTHING + guarda de plano free ausente.
-- Triggers recriados (DROP IF EXISTS + CREATE) para o caso de
-- algum não existir em produção.
-- ============================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (user_id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.email
  )
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user_subscription()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_free_plan_id UUID;
BEGIN
  SELECT id INTO v_free_plan_id
  FROM public.plans
  WHERE slug = 'free'
  LIMIT 1;

  IF v_free_plan_id IS NULL THEN
    RAISE WARNING 'Plano free não encontrado; subscription não criada para o usuário %', NEW.id;
    RETURN NEW;
  END IF;

  INSERT INTO public.subscriptions (user_id, plan_id, status, trial_start, trial_end)
  VALUES (NEW.id, v_free_plan_id, 'trial', NOW(), NOW() + INTERVAL '14 days')
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.handle_new_user_tenant_settings()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.tenant_settings (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

DROP TRIGGER IF EXISTS on_auth_user_created_subscription ON auth.users;
CREATE TRIGGER on_auth_user_created_subscription
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_subscription();

DROP TRIGGER IF EXISTS on_auth_user_created_tenant_settings ON auth.users;
CREATE TRIGGER on_auth_user_created_tenant_settings
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_tenant_settings();

-- ============================================================
-- BUG-058 — backfill idempotente para usuários que já existiam
-- antes das triggers (014/016) ou cuja trigger falhou.
-- Subscription nova entra como trial de 14 dias a partir de agora
-- (mesmo comportamento do fallback atual do GET /api/onboarding).
-- Se o plano free não existir, o backfill de subscription insere
-- zero linhas e não falha. Profile só para quem tem e-mail
-- (profiles.email é NOT NULL; cadastro só por telefone fica de fora).
-- ============================================================
INSERT INTO public.profiles (user_id, full_name, email)
SELECT
  u.id,
  COALESCE(u.raw_user_meta_data->>'full_name', ''),
  u.email
FROM auth.users u
WHERE u.email IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.subscriptions (user_id, plan_id, status, trial_start, trial_end)
SELECT
  u.id,
  p.id,
  'trial',
  NOW(),
  NOW() + INTERVAL '14 days'
FROM auth.users u
CROSS JOIN (SELECT id FROM public.plans WHERE slug = 'free' LIMIT 1) p
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.tenant_settings (user_id)
SELECT u.id
FROM auth.users u
ON CONFLICT (user_id) DO NOTHING;

-- ============================================================
-- BUG-008 (suporte) — dedup de messages por message_id + unique
-- parcial. Mantém a mais antiga (created_at, id como desempate);
-- apaga cópias de reentrega do webhook.
-- ============================================================
DELETE FROM public.messages m
USING (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY message_id
           ORDER BY created_at NULLS LAST, id
         ) AS rn
  FROM public.messages
  WHERE message_id IS NOT NULL
) dup
WHERE m.id = dup.id
  AND dup.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_message_id_unique
  ON public.messages (message_id)
  WHERE message_id IS NOT NULL;

-- ============================================================
-- BUG-009 (suporte) — dedup de contacts por (user_id, phone) +
-- unique. Mantém o mais antigo, reaponta referências, preenche
-- campos nulos do mantido e apaga os duplicados (ver cabeçalho).
-- Tabelas opcionais (automações/flows/tasks) só são reapontadas
-- se existirem, para a migration não falhar num banco parcial.
-- ============================================================
DO $$
DECLARE
  t TEXT;
BEGIN
  CREATE TEMP TABLE _contact_dedup ON COMMIT DROP AS
  SELECT id AS dup_id, keep_id
  FROM (
    SELECT
      id,
      FIRST_VALUE(id) OVER (
        PARTITION BY user_id, phone
        ORDER BY created_at NULLS LAST, id
      ) AS keep_id,
      ROW_NUMBER() OVER (
        PARTITION BY user_id, phone
        ORDER BY created_at NULLS LAST, id
      ) AS rn
    FROM public.contacts
  ) ranked
  WHERE rn > 1;

  IF NOT EXISTS (SELECT 1 FROM _contact_dedup) THEN
    RETURN;
  END IF;

  -- Preenche campos nulos do contato mantido a partir dos duplicados.
  UPDATE public.contacts k
  SET name       = COALESCE(k.name, d.name),
      email      = COALESCE(k.email, d.email),
      company    = COALESCE(k.company, d.company),
      avatar_url = COALESCE(k.avatar_url, d.avatar_url)
  FROM _contact_dedup m
  JOIN public.contacts d ON d.id = m.dup_id
  WHERE k.id = m.keep_id;

  -- Tabelas com UNIQUE(contact_id, outra_coluna): apaga antes a
  -- linha do duplicado que colidiria com a do mantido.
  DELETE FROM public.contact_tags ct
  USING _contact_dedup m
  WHERE ct.contact_id = m.dup_id
    AND EXISTS (
      SELECT 1 FROM public.contact_tags k
      WHERE k.contact_id = m.keep_id
        AND k.tag_id = ct.tag_id
    );
  UPDATE public.contact_tags ct
  SET contact_id = m.keep_id
  FROM _contact_dedup m
  WHERE ct.contact_id = m.dup_id;

  DELETE FROM public.contact_custom_values cv
  USING _contact_dedup m
  WHERE cv.contact_id = m.dup_id
    AND EXISTS (
      SELECT 1 FROM public.contact_custom_values k
      WHERE k.contact_id = m.keep_id
        AND k.custom_field_id = cv.custom_field_id
    );
  UPDATE public.contact_custom_values cv
  SET contact_id = m.keep_id
  FROM _contact_dedup m
  WHERE cv.contact_id = m.dup_id;

  -- Reapontamento simples (sem unique em contact_id).
  FOREACH t IN ARRAY ARRAY[
    'contact_notes',
    'conversations',
    'deals',
    'broadcast_recipients',
    'automation_logs',
    'automation_pending_executions',
    'flow_runs',
    'tasks'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format(
        'UPDATE public.%I x SET contact_id = m.keep_id '
        'FROM _contact_dedup m WHERE x.contact_id = m.dup_id',
        t
      );
    END IF;
  END LOOP;

  DELETE FROM public.contacts c
  USING _contact_dedup m
  WHERE c.id = m.dup_id;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_user_phone_unique
  ON public.contacts (user_id, phone);

-- ============================================================
-- BUG-007 (suporte) — idempotência do webhook do Stripe:
-- registrar event.id processado; reentrega colide na PK e o
-- código trata como já-processado. RLS ligado, nenhuma policy
-- pública: só service_role lê/escreve.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.stripe_webhook_events FROM anon, authenticated;
GRANT ALL ON TABLE public.stripe_webhook_events TO service_role;

-- ============================================================
-- BUG-023 (suporte) — draft de broadcast retomável: config
-- completa do wizard em JSONB. scheduled_at já existe (001);
-- template_variables/audience_filter continuam como estão.
-- ============================================================
ALTER TABLE public.broadcasts
  ADD COLUMN IF NOT EXISTS config JSONB;

COMMIT;
