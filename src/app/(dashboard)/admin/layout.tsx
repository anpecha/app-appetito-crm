'use client'

import { useEffect, useState } from 'react'
import { useRouter } from '@/i18n/navigation'
import { Loader2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const [authorized, setAuthorized] = useState(false)

  useEffect(() => {
    async function check() {
      try {
        // Direct role check on the caller's own profile (RLS allows
        // viewing it). The previous version downloaded the entire
        // admin user list just to decide authorization (BUG-010).
        const supabase = createClient()
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (!user) {
          router.push('/dashboard')
          return
        }
        const { data: profile, error } = await supabase
          .from('profiles')
          .select('role')
          .eq('user_id', user.id)
          .maybeSingle()
        if (!error && profile?.role === 'admin') setAuthorized(true)
        else router.push('/dashboard')
      } catch {
        router.push('/dashboard')
      }
    }
    check()
  }, [router])

  if (!authorized) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return <>{children}</>
}
