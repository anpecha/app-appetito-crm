/**
 * Workers Cron Trigger runner (BUG-014).
 *
 * OpenNext's generated worker only exports a `fetch` handler, so
 * `custom-worker.ts` wraps it and adds `scheduled`, delegating to
 * this helper. It invokes the existing HTTP cron endpoints through
 * the WORKER_SELF_REFERENCE service binding (the same worker), so
 * the scheduled path and an external pinger run exactly the same
 * code, protected by the same AUTOMATION_CRON_SECRET header check.
 *
 * This module must stay free of Next.js imports: custom-worker.ts
 * is bundled by wrangler outside the Next build.
 */

export interface CronEndpointResult {
  path: string
  ok: boolean
  status: number | null
  error?: string
}

export const CRON_ENDPOINT_PATHS = [
  '/api/automations/cron',
  '/api/flows/cron',
  '/api/broadcasts/cron',
] as const

interface SelfReferenceBinding {
  fetch: (request: Request) => Promise<Response>
}

export interface ScheduledCronEnv {
  AUTOMATION_CRON_SECRET?: string
  WORKER_SELF_REFERENCE?: SelfReferenceBinding
}

export async function runScheduledCrons(
  env: ScheduledCronEnv,
): Promise<CronEndpointResult[]> {
  const secret = env.AUTOMATION_CRON_SECRET
  if (!secret) {
    // Never call the endpoints unauthenticated (they would 503
    // anyway); surface the misconfiguration in the worker logs.
    console.error(
      '[cron] AUTOMATION_CRON_SECRET is not set; scheduled crons skipped. ' +
        'Configure it as a Worker secret (see docs/DEPLOY-CLOUDFLARE.md).',
    )
    return CRON_ENDPOINT_PATHS.map((path) => ({
      path,
      ok: false,
      status: null,
      error: 'AUTOMATION_CRON_SECRET not configured',
    }))
  }

  const self = env.WORKER_SELF_REFERENCE
  if (!self) {
    console.error(
      '[cron] WORKER_SELF_REFERENCE service binding missing; scheduled crons skipped.',
    )
    return CRON_ENDPOINT_PATHS.map((path) => ({
      path,
      ok: false,
      status: null,
      error: 'WORKER_SELF_REFERENCE binding missing',
    }))
  }

  // Host is irrelevant for a service binding (the request goes
  // straight to this worker); a reserved .invalid name makes it
  // obvious in logs that this never leaves Cloudflare.
  const results = await Promise.all(
    CRON_ENDPOINT_PATHS.map(async (path): Promise<CronEndpointResult> => {
      try {
        const response = await self.fetch(
          new Request(`https://cron.invalid${path}`, {
            method: 'GET',
            headers: { 'x-cron-secret': secret },
          }),
        )
        if (!response.ok) {
          console.error(`[cron] ${path} responded ${response.status}`)
        }
        return { path, ok: response.ok, status: response.status }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error(`[cron] ${path} failed:`, message)
        return { path, ok: false, status: null, error: message }
      }
    }),
  )
  return results
}
