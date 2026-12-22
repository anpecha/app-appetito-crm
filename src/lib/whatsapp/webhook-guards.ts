/**
 * Idempotency guards for the WhatsApp webhook (BUG-008).
 *
 * Meta delivers webhooks at-least-once, so every write the webhook
 * makes must tolerate a replay of the same event:
 *   - message inserts rely on the partial unique index on
 *     `messages(message_id)` (migration 018): a unique-violation on
 *     insert means "already processed", not an error;
 *   - contact creation relies on unique `(user_id, phone)`
 *     (migration 018): a unique-violation means a concurrent
 *     delivery created the row first — re-read it;
 *   - status updates must only move a message forward along its
 *     status ladder, never regress it on replay.
 */

/** Postgres unique_violation SQLSTATE, surfaced by PostgREST as `code`. */
export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  return (error as { code?: unknown }).code === '23505'
}

// messages.status CHECK: ('sending', 'sent', 'delivered', 'read',
// 'failed'). 'failed' is a terminal side branch reachable only from
// the pre-delivery states, mirroring the broadcast_recipients ladder
// in the webhook route.
const MESSAGE_STATUS_LADDER = ['sending', 'sent', 'delivered', 'read'] as const

/**
 * Current statuses from which a message may transition to `incoming`.
 * Empty when `incoming` is unknown (e.g. a future Meta status the
 * CHECK constraint would reject anyway) — callers should skip the
 * update entirely in that case.
 */
export function messageStatusPreviousStates(incoming: string): string[] {
  if (incoming === 'failed') return ['sending', 'sent']
  const idx = (MESSAGE_STATUS_LADDER as readonly string[]).indexOf(incoming)
  if (idx <= 0) return []
  return MESSAGE_STATUS_LADDER.slice(0, idx) as unknown as string[]
}
