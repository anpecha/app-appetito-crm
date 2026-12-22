import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { cancelBroadcast } from '@/lib/broadcasts/server'

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    await cancelBroadcast(user.id, id)
    return NextResponse.json({ id, status: 'failed', cancelled: true })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to cancel broadcast' },
      { status: 422 },
    )
  }
}
