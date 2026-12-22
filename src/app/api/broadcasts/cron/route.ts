import { NextResponse } from 'next/server'
import { checkCronSecret } from '@/lib/cron/auth'
import { processPendingBroadcasts } from '@/lib/broadcasts/server'

/**
 * Start due scheduled broadcasts and resume stale `sending` ones
 * (BUG-018/023). Hit every 5 minutes by the Workers Cron Trigger
 * through the self-reference binding; same secret guard as the
 * other cron endpoints.
 */
export async function GET(request: Request) {
  const auth = checkCronSecret(request)
  if (auth === 'not-configured') {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (auth !== 'ok') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await processPendingBroadcasts()
    return NextResponse.json(result)
  } catch (err) {
    console.error('[broadcasts-cron] failed:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'broadcast cron failed' },
      { status: 500 },
    )
  }
}
