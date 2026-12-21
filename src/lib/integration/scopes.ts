export const API_SCOPES = [
  'contacts:read',
  'contacts:write',
  'conversations:read',
  'messages:read',
  'messages:send',
  'deals:read',
  'deals:write',
  'pipelines:read',
  'notes:read',
  'notes:write',
  'tasks:read',
  'tasks:write',
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export function isApiScope(value: unknown): value is ApiScope {
  return (
    typeof value === 'string' &&
    (API_SCOPES as readonly string[]).includes(value)
  );
}

/** Valida e deduplica escopos pedidos na criação de uma chave. */
export function parseScopes(value: unknown): ApiScope[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const scopes: ApiScope[] = [];
  for (const item of value) {
    if (!isApiScope(item)) return null;
    if (!scopes.includes(item)) scopes.push(item);
  }
  return scopes;
}
