import type { QuotaInfo } from '@/types/billing'

/**
 * A RPC `get_quotas` devolve as chaves de `plans.limits`
 * (`max_contacts`, `max_messages_monthly`, ...). A UI consome chaves
 * curtas (`contacts`, `messages`, ...). O mapeamento vive só aqui,
 * no servidor (rota /api/billing/quotas) — BUG-015.
 */
export const QUOTA_KEY_MAP = {
  max_contacts: 'contacts',
  max_broadcasts_monthly: 'broadcasts',
  max_messages_monthly: 'messages',
  max_automations: 'automations',
  max_flows: 'flows',
} as const

export type QuotaKey = (typeof QUOTA_KEY_MAP)[keyof typeof QUOTA_KEY_MAP]

export type NormalizedQuotas = Partial<Record<QuotaKey, QuotaInfo>>

function toQuotaInfo(value: unknown): QuotaInfo | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const limit = Number(raw.limit)
  const used = Number(raw.used)
  const remaining = Number(raw.remaining)
  if (!Number.isFinite(limit) || !Number.isFinite(used)) return null
  return {
    // -1 = ilimitado (convenção do seed 014); preservado como está.
    limit,
    used,
    remaining: Number.isFinite(remaining)
      ? remaining
      : limit === -1
        ? Number.POSITIVE_INFINITY
        : Math.max(limit - used, 0),
  }
}

/**
 * Normaliza o JSONB de `get_quotas` para as chaves curtas da UI.
 * Aceita também as chaves curtas (defensivo) e descarta entradas
 * malformadas em vez de quebrar o render.
 */
export function normalizeQuotas(raw: unknown): NormalizedQuotas {
  const out: NormalizedQuotas = {}
  if (!raw || typeof raw !== 'object') return out
  const record = raw as Record<string, unknown>

  for (const [limitKey, quotaKey] of Object.entries(QUOTA_KEY_MAP) as Array<
    [keyof typeof QUOTA_KEY_MAP, QuotaKey]
  >) {
    const info = toQuotaInfo(record[limitKey] ?? record[quotaKey])
    if (info) out[quotaKey] = info
  }
  return out
}

export function isUnlimited(limit: number | null | undefined): boolean {
  return limit === -1
}
