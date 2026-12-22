import { describe, expect, it } from 'vitest';

import { bearerToken, generateApiKey, hashApiKey } from './api-key';
import { MCP_TOOLS } from './mcp-tools';
import { API_SCOPES, parseScopes } from './scopes';

describe('api keys', () => {
  it('gera chave com prefixo e hash determinístico sem expor o texto puro no hash', () => {
    const { plainKey, keyPrefix, keyHash } = generateApiKey();
    expect(plainKey.startsWith('crm_')).toBe(true);
    expect(keyPrefix).toBe(plainKey.slice(0, 12));
    expect(keyHash).toBe(hashApiKey(plainKey));
    expect(keyHash).not.toContain(plainKey);
    expect(keyHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('extrai apenas Bearer token', () => {
    const req = (authorization?: string) =>
      new Request('http://localhost/api/v1/contacts', {
        headers: authorization ? { authorization } : {},
      });
    expect(bearerToken(req('Bearer crm_abc'))).toBe('crm_abc');
    expect(bearerToken(req('Basic abc'))).toBeNull();
    expect(bearerToken(req())).toBeNull();
  });
});

describe('scopes', () => {
  it('aceita escopos válidos e deduplica', () => {
    expect(
      parseScopes(['contacts:read', 'contacts:read', 'deals:write'])
    ).toEqual(['contacts:read', 'deals:write']);
  });

  it('rejeita escopo desconhecido, vazio ou não-array', () => {
    expect(parseScopes(['admin:all'])).toBeNull();
    expect(parseScopes([])).toBeNull();
    expect(parseScopes('contacts:read')).toBeNull();
  });
});

describe('mcp tools', () => {
  it('toda ferramenta tem escopo válido, schema e nome único', () => {
    const names = new Set<string>();
    for (const tool of MCP_TOOLS) {
      expect(API_SCOPES).toContain(tool.scope);
      expect(tool.inputSchema.type).toBe('object');
      expect(names.has(tool.name)).toBe(false);
      names.add(tool.name);
    }
    expect(names.has('contatos_listar')).toBe(true);
    expect(names.has('deals_mover_etapa')).toBe(true);
    expect(names.has('whatsapp_enviar_texto')).toBe(true);
  });

  it('envio de WhatsApp exige escopo próprio de envio', () => {
    const send = MCP_TOOLS.find(
      (tool) => tool.name === 'whatsapp_enviar_texto'
    );
    expect(send?.scope).toBe('messages:send');
  });
});
