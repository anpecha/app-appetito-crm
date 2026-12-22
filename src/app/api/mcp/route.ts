import { NextResponse } from 'next/server';

import { authenticateApiKey } from '@/lib/integration/api-key';
import { ApiError } from '@/lib/integration/errors';
import { callMcpTool, MCP_TOOLS } from '@/lib/integration/mcp-tools';

/**
 * Servidor MCP remoto (transporte Streamable HTTP, modo stateless).
 * Autenticação: Bearer com a mesma chave de API da REST /api/v1;
 * cada ferramenta exige seu escopo. JSON-RPC 2.0.
 */

const SUPPORTED_PROTOCOLS = ['2025-03-26', '2024-11-05'];

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function rpcResult(id: JsonRpcRequest['id'], result: unknown) {
  return NextResponse.json({ jsonrpc: '2.0', id: id ?? null, result });
}

function rpcError(
  id: JsonRpcRequest['id'],
  code: number,
  message: string,
  status = 200
) {
  return NextResponse.json(
    { jsonrpc: '2.0', id: id ?? null, error: { code, message } },
    { status }
  );
}

export async function POST(request: Request) {
  let body: JsonRpcRequest;
  try {
    body = (await request.json()) as JsonRpcRequest;
  } catch {
    return rpcError(null, -32700, 'Parse error', 400);
  }

  const { id, method, params } = body;

  // Notificações (sem id) não têm resposta.
  if (id === undefined || id === null) {
    return new NextResponse(null, { status: 202 });
  }

  let ctx;
  try {
    ctx = await authenticateApiKey(request);
  } catch (error) {
    if (error instanceof ApiError) {
      return rpcError(id, -32001, error.message, error.status);
    }
    return rpcError(id, -32603, 'Internal error', 500);
  }

  try {
    switch (method) {
      case 'initialize': {
        const requested = params?.protocolVersion;
        const protocolVersion =
          typeof requested === 'string' &&
          SUPPORTED_PROTOCOLS.includes(requested)
            ? requested
            : SUPPORTED_PROTOCOLS[0];
        return rpcResult(id, {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'app-appetito-crm', version: '0.1.0' },
          instructions:
            'CRM de WhatsApp: contatos, funil de vendas, notas, tarefas, conversas e envio dentro da janela de 24h. Acesso restrito ao tenant dono da chave de API.',
        });
      }
      case 'ping':
        return rpcResult(id, {});
      case 'tools/list':
        return rpcResult(id, {
          tools: MCP_TOOLS.filter((tool) =>
            ctx.scopes.includes(tool.scope)
          ).map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
          })),
        });
      case 'tools/call': {
        const name = params?.name;
        if (typeof name !== 'string')
          return rpcError(id, -32602, 'params.name is required');
        try {
          const result = await callMcpTool(ctx, name, params?.arguments);
          return rpcResult(id, {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
            isError: false,
          });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'Tool call failed';
          return rpcResult(id, {
            content: [{ type: 'text', text: message }],
            isError: true,
          });
        }
      }
      default:
        return rpcError(id, -32601, `Method not found: ${method}`);
    }
  } catch (error) {
    console.error('[mcp] unexpected error', error);
    return rpcError(id, -32603, 'Internal error', 500);
  }
}

export async function GET() {
  // Stateless: sem stream SSE de servidor para cliente nesta fase.
  return NextResponse.json(
    {
      error: {
        code: 'method_not_allowed',
        message: 'Use POST for MCP JSON-RPC',
      },
    },
    { status: 405, headers: { Allow: 'POST' } }
  );
}
