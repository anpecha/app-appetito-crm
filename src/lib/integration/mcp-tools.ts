import type { ApiKeyContext } from './api-key';
import { requireScope } from './api-key';
import { badRequest } from './errors';
import type { ApiScope } from './scopes';
import {
  asRecord,
  createContact,
  createDeal,
  createNote,
  createTask,
  listContacts,
  listConversations,
  listDeals,
  listMessages,
  listNotes,
  listPipelines,
  listTasks,
  sendWhatsAppText,
  updateContact,
  updateDeal,
  updateTask,
} from './service';

export interface McpTool {
  name: string;
  description: string;
  scope: ApiScope;
  inputSchema: Record<string, unknown>;
  run: (ctx: ApiKeyContext, args: Record<string, unknown>) => Promise<unknown>;
}

const str = (description: string) => ({ type: 'string', description });
const num = (description: string) => ({ type: 'number', description });

function schema(
  properties: Record<string, unknown>,
  required: string[] = []
): Record<string, unknown> {
  return { type: 'object', properties, required, additionalProperties: false };
}

function stringArg(args: Record<string, unknown>, field: string): string {
  const value = args[field];
  if (typeof value !== 'string' || !value.trim())
    throw badRequest(`${field} is required`);
  return value;
}

function optionalStringArg(
  args: Record<string, unknown>,
  field: string
): string | undefined {
  const value = args[field];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function optionalNumberArg(
  args: Record<string, unknown>,
  field: string
): number | undefined {
  const value = args[field];
  return typeof value === 'number' ? value : undefined;
}

export const MCP_TOOLS: McpTool[] = [
  {
    name: 'contatos_listar',
    description:
      'Lista/busca contatos do CRM (nome, telefone, e-mail ou empresa).',
    scope: 'contacts:read',
    inputSchema: schema({
      query: str('Termo de busca'),
      limit: num('Máx. 200'),
      offset: num('Paginação'),
    }),
    run: (ctx, args) =>
      listContacts(ctx, {
        query: optionalStringArg(args, 'query'),
        limit: optionalNumberArg(args, 'limit'),
        offset: optionalNumberArg(args, 'offset'),
      }),
  },
  {
    name: 'contatos_criar',
    description:
      'Cria um contato. Telefone em formato internacional (ex.: +5598984349284).',
    scope: 'contacts:write',
    inputSchema: schema(
      {
        phone: str('Telefone'),
        name: str('Nome'),
        email: str('E-mail'),
        company: str('Empresa'),
      },
      ['phone']
    ),
    run: (ctx, args) => createContact(ctx, args),
  },
  {
    name: 'contatos_atualizar',
    description: 'Atualiza nome, e-mail, empresa ou telefone de um contato.',
    scope: 'contacts:write',
    inputSchema: schema(
      {
        id: str('ID do contato'),
        phone: str('Telefone'),
        name: str('Nome'),
        email: str('E-mail'),
        company: str('Empresa'),
      },
      ['id']
    ),
    run: (ctx, args) => updateContact(ctx, stringArg(args, 'id'), args),
  },
  {
    name: 'funil_listar',
    description: 'Lista os pipelines de vendas com suas etapas (stages).',
    scope: 'pipelines:read',
    inputSchema: schema({}),
    run: async (ctx) => ({ data: await listPipelines(ctx) }),
  },
  {
    name: 'deals_listar',
    description: 'Lista deals/oportunidades, com filtros opcionais.',
    scope: 'deals:read',
    inputSchema: schema({
      pipeline_id: str('ID do pipeline'),
      stage_id: str('ID da etapa'),
      contact_id: str('ID do contato'),
      status: str('open | won | lost'),
      limit: num('Máx. 200'),
      offset: num('Paginação'),
    }),
    run: (ctx, args) =>
      listDeals(ctx, {
        pipeline_id: optionalStringArg(args, 'pipeline_id'),
        stage_id: optionalStringArg(args, 'stage_id'),
        contact_id: optionalStringArg(args, 'contact_id'),
        status: optionalStringArg(args, 'status'),
        limit: optionalNumberArg(args, 'limit'),
        offset: optionalNumberArg(args, 'offset'),
      }),
  },
  {
    name: 'deals_criar',
    description: 'Cria um deal numa etapa do funil, ligado a um contato.',
    scope: 'deals:write',
    inputSchema: schema(
      {
        title: str('Título'),
        stage_id: str('ID da etapa'),
        contact_id: str('ID do contato'),
        value: num('Valor'),
        currency: str('Moeda (padrão BRL)'),
        notes: str('Notas'),
        expected_close_date: str('Data prevista AAAA-MM-DD'),
      },
      ['title', 'stage_id', 'contact_id']
    ),
    run: (ctx, args) => createDeal(ctx, args),
  },
  {
    name: 'deals_mover_etapa',
    description: 'Move um deal para outra etapa do funil.',
    scope: 'deals:write',
    inputSchema: schema(
      { id: str('ID do deal'), stage_id: str('ID da nova etapa') },
      ['id', 'stage_id']
    ),
    run: (ctx, args) =>
      updateDeal(ctx, stringArg(args, 'id'), { stage_id: args.stage_id }),
  },
  {
    name: 'deals_atualizar',
    description:
      'Atualiza título, valor, notas, data prevista ou status de um deal.',
    scope: 'deals:write',
    inputSchema: schema(
      {
        id: str('ID do deal'),
        title: str('Título'),
        value: num('Valor'),
        notes: str('Notas'),
        expected_close_date: str('Data prevista AAAA-MM-DD'),
        status: str('open | won | lost'),
      },
      ['id']
    ),
    run: (ctx, args) => updateDeal(ctx, stringArg(args, 'id'), args),
  },
  {
    name: 'notas_listar',
    description: 'Lista as notas registradas num contato.',
    scope: 'notes:read',
    inputSchema: schema({ contact_id: str('ID do contato') }, ['contact_id']),
    run: async (ctx, args) => ({
      data: await listNotes(ctx, stringArg(args, 'contact_id')),
    }),
  },
  {
    name: 'notas_adicionar',
    description:
      'Registra uma nota/atividade num contato (ex.: resposta, vencimento, próximo passo).',
    scope: 'notes:write',
    inputSchema: schema(
      { contact_id: str('ID do contato'), note_text: str('Texto da nota') },
      ['contact_id', 'note_text']
    ),
    run: (ctx, args) => createNote(ctx, stringArg(args, 'contact_id'), args),
  },
  {
    name: 'tarefas_listar',
    description:
      'Lista tarefas/follow-ups, com filtro opcional por status ou contato.',
    scope: 'tasks:read',
    inputSchema: schema({
      status: str('open | done | cancelled'),
      contact_id: str('ID do contato'),
      limit: num('Máx. 200'),
      offset: num('Paginação'),
    }),
    run: (ctx, args) =>
      listTasks(ctx, {
        status: optionalStringArg(args, 'status'),
        contact_id: optionalStringArg(args, 'contact_id'),
        limit: optionalNumberArg(args, 'limit'),
        offset: optionalNumberArg(args, 'offset'),
      }),
  },
  {
    name: 'tarefas_criar',
    description:
      'Cria tarefa/follow-up, opcionalmente ligada a contato e/ou deal.',
    scope: 'tasks:write',
    inputSchema: schema(
      {
        title: str('Título'),
        description: str('Descrição'),
        due_at: str('Vencimento ISO 8601'),
        contact_id: str('ID do contato'),
        deal_id: str('ID do deal'),
      },
      ['title']
    ),
    run: (ctx, args) => createTask(ctx, args),
  },
  {
    name: 'tarefas_atualizar',
    description:
      'Atualiza título, descrição, vencimento ou status de uma tarefa.',
    scope: 'tasks:write',
    inputSchema: schema(
      {
        id: str('ID da tarefa'),
        title: str('Título'),
        description: str('Descrição'),
        due_at: str('Vencimento ISO 8601'),
        status: str('open | done | cancelled'),
      },
      ['id']
    ),
    run: (ctx, args) => updateTask(ctx, stringArg(args, 'id'), args),
  },
  {
    name: 'conversas_listar',
    description: 'Lista conversas de WhatsApp (somente leitura).',
    scope: 'conversations:read',
    inputSchema: schema({
      status: str('open | pending | closed'),
      contact_id: str('ID do contato'),
      limit: num('Máx. 200'),
      offset: num('Paginação'),
    }),
    run: (ctx, args) =>
      listConversations(ctx, {
        status: optionalStringArg(args, 'status'),
        contact_id: optionalStringArg(args, 'contact_id'),
        limit: optionalNumberArg(args, 'limit'),
        offset: optionalNumberArg(args, 'offset'),
      }),
  },
  {
    name: 'conversa_historico',
    description: 'Histórico de mensagens de uma conversa (somente leitura).',
    scope: 'messages:read',
    inputSchema: schema(
      {
        conversation_id: str('ID da conversa'),
        limit: num('Máx. 200'),
        offset: num('Paginação'),
      },
      ['conversation_id']
    ),
    run: (ctx, args) =>
      listMessages(ctx, stringArg(args, 'conversation_id'), {
        limit: optionalNumberArg(args, 'limit'),
        offset: optionalNumberArg(args, 'offset'),
      }),
  },
  {
    name: 'whatsapp_enviar_texto',
    description:
      'Envia texto livre no WhatsApp apenas dentro da janela de 24h da última mensagem do cliente. Fora da janela retorna erro (exige template aprovado).',
    scope: 'messages:send',
    inputSchema: schema(
      { conversation_id: str('ID da conversa'), text: str('Texto') },
      ['conversation_id', 'text']
    ),
    run: (ctx, args) => sendWhatsAppText(ctx, args),
  },
];

export async function callMcpTool(
  ctx: ApiKeyContext,
  name: string,
  rawArgs: unknown
): Promise<unknown> {
  const tool = MCP_TOOLS.find((candidate) => candidate.name === name);
  if (!tool) throw badRequest(`Unknown tool: ${name}`);
  requireScope(ctx, tool.scope);
  const args = rawArgs === undefined ? {} : asRecord(rawArgs);
  return tool.run(ctx, args);
}
