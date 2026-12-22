import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { mergeAdminUsers } from '@/lib/admin/users'

export async function GET() {
  const cookieStore = await cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll() },
        setAll() {},
      },
    }
  )
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  if (profileError) {
    console.error('[admin/users] profile lookup failed:', profileError.message)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
  if (profile?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  // Separate queries merged by user_id/plan_id: profiles and
  // subscriptions have no FK between them, so the old PostgREST
  // embed always failed and this route returned { users: null }
  // with a 200 (BUG-010). Errors are propagated as 500 instead of
  // being masked as an empty list.
  const [profilesResult, subscriptionsResult, plansResult] = await Promise.all([
    supabaseAdmin
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: false }),
    supabaseAdmin.from('subscriptions').select('*'),
    supabaseAdmin.from('plans').select('*'),
  ])

  const queryError =
    profilesResult.error ?? subscriptionsResult.error ?? plansResult.error
  if (queryError) {
    console.error('[admin/users] list query failed:', queryError.message)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }

  const users = mergeAdminUsers(
    profilesResult.data ?? [],
    subscriptionsResult.data ?? [],
    plansResult.data ?? [],
  )

  return NextResponse.json({ users })
}
