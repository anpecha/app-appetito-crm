import { timingSafeEqual } from 'node:crypto'

/**
 * Shared-secret guard for the HTTP cron endpoints
 * (/api/automations/cron, /api/flows/cron).
 *
 * The Workers Cron Trigger reaches these endpoints through the
 * self-reference service binding with the same header (see
 * custom-worker.ts), and external pingers can still call them
 * directly — both must present `x-cron-secret` matching
 * `AUTOMATION_CRON_SECRET`. When the secret is not configured the
 * endpoints stay closed (503) rather than running unauthenticated.
 */
export type CronAuthResult = 'ok' | 'not-configured' | 'unauthorized'

export function checkCronSecret(request: Request): CronAuthResult {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return 'not-configured'

  // Constant-time compare so an attacker who can hit the endpoint
  // can't recover the secret byte-by-byte from response-time deltas.
  // Length pre-check is required by timingSafeEqual (throws otherwise)
  // and leaks only the length itself, which isn't sensitive.
  const supplied = request.headers.get('x-cron-secret') ?? ''
  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return 'unauthorized'
  }
  return 'ok'
}
