# Integração Muse ↔ Zapiloto (API REST + MCP)

Fundação da integração para o Muse (ou qualquer cliente MCP/API) trabalhar
dentro do Zapiloto: contatos, funil de vendas, notas, tarefas/follow-up, leitura
de conversas e envio de WhatsApp dentro da janela de 24h.

> Status: MVP na branch `feature/integracao-muse-mcp`. O tenant ainda é o
> usuário dono da conta (organizações/membros são a Fase 0 seguinte da
> especificação). OAuth 2.1 para MCP e broadcast/templates via integração
> ficam para as próximas fases — hoje a autenticação é por chave de API.

## Pré-requisitos

1. Aplicar a migration `supabase/migrations/017_api_keys_audit_tasks.sql`
   no projeto Supabase (cria `api_keys`, `audit_log` e `tasks`, com RLS).
2. CRM hospedado em HTTPS com as variáveis já usadas pelo app
   (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`, `META_APP_SECRET`).
   A service-role key fica **só no servidor** — nunca no cliente/Muse.

## Gerar uma chave de API

Logado no CRM (sessão do navegador), via API de gestão:

```bash
# Criar (a chave em texto puro aparece UMA vez na resposta)
curl -X POST https://SEU-CRM/api/integration/api-keys \
  -H 'Content-Type: application/json' \
  -H 'Cookie: <cookie da sessão do CRM>' \
  -d '{
    "name": "Muse do André",
    "scopes": ["contacts:read", "contacts:write", "pipelines:read",
               "deals:read", "deals:write", "notes:read", "notes:write",
               "tasks:read", "tasks:write", "conversations:read",
               "messages:read"]
  }'

# Listar chaves (sem hash, sem texto puro)
curl https://SEU-CRM/api/integration/api-keys -H 'Cookie: <sessão>'

# Revogar
curl -X DELETE https://SEU-CRM/api/integration/api-keys/<id> -H 'Cookie: <sessão>'
```

Regras:

- Só o **hash SHA-256** da chave é gravado; prefixo `crm_` identifica a chave.
- Escopos são granulares; `messages:send` (envio WhatsApp) **não** vem por
  padrão — conceda explicitamente só se quiser que a IA envie.
- Chave pode ter `expires_at`; revogação é imediata; `last_used_at` é
  registrado. Toda escrita via API/MCP gera linha em `audit_log`
  (`actor_type = 'ai'`).
- Guarde a chave no cofre seguro do conector (nunca em chat, repo ou `.env`
  versionado).

### Escopos

`contacts:read|write`, `conversations:read`, `messages:read|send`,
`deals:read|write`, `pipelines:read`, `notes:read|write`, `tasks:read|write`.

## Conectar no Muse (MCP remoto)

- URL do servidor MCP: `https://SEU-CRM/api/mcp`
- Transporte: Streamable HTTP (stateless), JSON-RPC 2.0.
- Autenticação: header `Authorization: Bearer crm_...`.
- `tools/list` só mostra as ferramentas cobertas pelos escopos da chave.

Ferramentas: `contatos_listar`, `contatos_criar`, `contatos_atualizar`,
`funil_listar`, `deals_listar`, `deals_criar`, `deals_mover_etapa`,
`deals_atualizar`, `notas_listar`, `notas_adicionar`, `tarefas_listar`,
`tarefas_criar`, `tarefas_atualizar`, `conversas_listar`,
`conversa_historico`, `whatsapp_enviar_texto`.

Exemplo JSON-RPC:

```bash
curl -X POST https://SEU-CRM/api/mcp \
  -H 'Authorization: Bearer crm_...' \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call",
       "params":{"name":"contatos_listar","arguments":{"query":"Andorinha"}}}'
```

## API REST /api/v1

Mesma chave e escopos. Respostas JSON; erros no formato
`{ "error": { "code": "...", "message": "..." } }`.
Rate limit: 300 requisições/minuto por chave.

| Método    | Rota                                              | Escopo              |
| --------- | ------------------------------------------------- | ------------------- |
| GET       | `/api/v1/contacts?q=&limit=&offset=`              | contacts:read       |
| POST      | `/api/v1/contacts`                                | contacts:write      |
| GET/PATCH | `/api/v1/contacts/:id`                            | contacts:read/write |
| GET/POST  | `/api/v1/contacts/:id/notes`                      | notes:read/write    |
| GET       | `/api/v1/pipelines` (com etapas)                  | pipelines:read      |
| GET/POST  | `/api/v1/deals`                                   | deals:read/write    |
| PATCH     | `/api/v1/deals/:id`                               | deals:write         |
| POST      | `/api/v1/deals/:id/move` `{stage_id}`             | deals:write         |
| GET/POST  | `/api/v1/tasks`                                   | tasks:read/write    |
| PATCH     | `/api/v1/tasks/:id`                               | tasks:write         |
| GET       | `/api/v1/conversations`                           | conversations:read  |
| GET       | `/api/v1/conversations/:id/messages`              | messages:read       |
| POST      | `/api/v1/whatsapp/send` `{conversation_id, text}` | messages:send       |

```bash
curl https://SEU-CRM/api/v1/contacts?q=maria \
  -H 'Authorization: Bearer crm_...'

curl -X POST https://SEU-CRM/api/v1/deals/<id>/move \
  -H 'Authorization: Bearer crm_...' -H 'Content-Type: application/json' \
  -d '{"stage_id":"<id-da-etapa>"}'
```

## WhatsApp: janela de 24h

`whatsapp_enviar_texto` / `POST /api/v1/whatsapp/send` só envia texto livre
se a última mensagem do cliente tiver menos de 24h (regra da Meta). Fora da
janela retorna `422 outside_24h_window` — abordagem fria exige template
aprovado + opt-in, que é a próxima fase (broadcast/templates via integração,
com confirmação humana).

## Segurança (resumo)

- Tenant resolvido **da chave**, nunca de parâmetro do cliente; toda consulta
  filtra por `user_id` do dono (o client server-side ignora RLS, então o
  filtro explícito é a barreira — coberto por revisão e testes de escopo).
- IA não deleta nada nesta fase (sem endpoints/ferramentas de exclusão).
- Auditoria de escritas em `audit_log`; dono pode revogar a chave a qualquer
  momento em `DELETE /api/integration/api-keys/:id`.

## Próximas fases

1. Organizações/membros/papéis (tenant = organização) + testes cross-tenant.
2. OAuth 2.1 + tela de consentimento para o MCP; tela de Integrações no CRM
   (gerar/revogar chave e ver "Atividade da IA" sem curl).
3. Templates/broadcast via integração com confirmação humana; opt-in/opt-out.
4. Importação em lote de contatos com validação.
