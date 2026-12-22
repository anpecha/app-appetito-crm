'use client'

import { useTranslations } from 'next-intl'
import { useCallback, useEffect, useState } from 'react'
import { Link, useRouter } from '@/i18n/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { AlertCircle, Check, Loader2 } from 'lucide-react'
import type { PublicPlan } from '@/types/billing'

type PlansState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; plans: PublicPlan[] }

export default function PricingPage() {
  const t = useTranslations('pricing')
  const router = useRouter()
  const [plansState, setPlansState] = useState<PlansState>({ status: 'loading' })
  const [checkoutLoading, setCheckoutLoading] = useState<string | null>(null)
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null)
  // null = ainda não sabemos; string = e-mail do usuário logado; '' = deslogado
  const [userEmail, setUserEmail] = useState<string | null>(null)

  const loadPlans = useCallback(async () => {
    setPlansState({ status: 'loading' })
    try {
      const r = await fetch('/api/billing/plans')
      if (!r.ok) throw new Error(`plans ${r.status}`)
      const d = await r.json()
      setPlansState({ status: 'ready', plans: Array.isArray(d.plans) ? d.plans : [] })
    } catch {
      setPlansState({ status: 'error' })
    }
  }, [])

  useEffect(() => {
    void loadPlans()
  }, [loadPlans])

  useEffect(() => {
    const supabase = createClient()
    supabase.auth
      .getUser()
      .then(({ data }) => setUserEmail(data.user?.email ?? ''))
      .catch(() => setUserEmail(''))
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user?.email ?? '')
    })
    return () => subscription.unsubscribe()
  }, [])

  const isLoggedIn = Boolean(userEmail)

  async function handleCheckout(plan: PublicPlan) {
    setCheckoutNotice(null)
    if (userEmail === '') {
      router.push('/login?next=/pricing')
      return
    }
    setCheckoutLoading(plan.slug)
    try {
      const r = await fetch('/api/billing/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planSlug: plan.slug }),
      })
      const d = await r.json().catch(() => ({}))
      if (r.status === 401) {
        router.push('/login?next=/pricing')
        return
      }
      if (d.url) {
        window.location.href = d.url
        return
      }
      if (d.code === 'payment_not_configured') {
        setCheckoutNotice(t('paymentNotConfigured'))
      } else if (d.code === 'already_subscribed') {
        setCheckoutNotice(t('alreadySubscribed'))
      } else {
        setCheckoutNotice(t('checkoutError'))
      }
    } catch {
      setCheckoutNotice(t('checkoutError'))
    } finally {
      setCheckoutLoading(null)
    }
  }

  function formatPrice(plan: PublicPlan) {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: plan.currency || 'BRL',
    }).format(plan.price_cents / 100)
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-50 border-b border-border bg-background/80 backdrop-blur-lg">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
          <Link href="/" className="flex items-center gap-2 text-lg font-bold text-foreground"><span className="flex size-7 items-center justify-center rounded-lg bg-primary text-sm font-black text-primary-foreground" aria-hidden="true">Z</span>Zapiloto</Link>
          <div className="flex items-center gap-3">
            {isLoggedIn ? (
              <>
                <span className="hidden max-w-48 truncate text-sm text-muted-foreground sm:block">
                  {userEmail}
                </span>
                <Link href="/billing">
                  <Button variant="ghost" size="sm">{t('billing')}</Button>
                </Link>
                <Link href="/dashboard">
                  <Button size="sm">{t('dashboard')}</Button>
                </Link>
              </>
            ) : (
              <>
                <Link href="/login">
                  <Button variant="ghost" size="sm">{t('login')}</Button>
                </Link>
                <Link href="/signup">
                  <Button size="sm">{t('signup')}</Button>
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        <section className="border-b border-border py-20">
          <div className="mx-auto max-w-6xl px-4 text-center">
            <Badge variant="outline" className="mb-4 border-primary/30 bg-primary/10 text-primary">
              {t('badge')}
            </Badge>
            <h1 className="text-4xl font-bold md:text-5xl">{t('title')}</h1>
            <p className="mt-4 text-lg text-muted-foreground">{t('subtitle')}</p>
          </div>
        </section>

        <section className="py-16">
          <div className="mx-auto max-w-6xl px-4">
            {checkoutNotice && (
              <div
                role="alert"
                className="mx-auto mb-8 flex max-w-2xl items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>{checkoutNotice}</span>
              </div>
            )}

            {plansState.status === 'loading' && (
              <div className="flex flex-col items-center justify-center gap-3 py-16 text-muted-foreground">
                <Loader2 className="size-8 animate-spin" />
                <p className="text-sm">{t('loading')}</p>
              </div>
            )}

            {plansState.status === 'error' && (
              <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
                <AlertCircle className="size-8 text-destructive" />
                <p className="text-sm text-muted-foreground">{t('loadError')}</p>
                <Button variant="outline" onClick={() => void loadPlans()}>
                  {t('retry')}
                </Button>
              </div>
            )}

            {plansState.status === 'ready' && plansState.plans.length === 0 && (
              <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
                <p className="text-sm text-muted-foreground">{t('empty')}</p>
                <Button variant="outline" onClick={() => void loadPlans()}>
                  {t('retry')}
                </Button>
              </div>
            )}

            {plansState.status === 'ready' && plansState.plans.length > 0 && (
              <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
                {plansState.plans.map((plan) => {
                  const isFree = plan.price_cents === 0
                  const isPopular = plan.slug === 'pro'
                  const paymentConfigured = isFree || plan.has_price
                  return (
                    <Card
                      key={plan.id}
                      className={`relative flex flex-col ${isPopular ? 'border-primary shadow-[0_0_20px_-8px_var(--primary)]' : ''}`}
                    >
                      {isPopular && (
                        <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                          <Badge>{t('popular')}</Badge>
                        </div>
                      )}
                      <CardHeader>
                        <CardTitle className="text-xl">{plan.name}</CardTitle>
                        <CardDescription>{plan.description}</CardDescription>
                        <div className="mt-4">
                          <span className="text-3xl font-bold">{isFree ? t('free') : formatPrice(plan)}</span>
                          {!isFree && <span className="text-sm text-muted-foreground">/{t('month')}</span>}
                        </div>
                      </CardHeader>
                      <CardContent className="flex-1">
                        <ul className="space-y-3">
                          {(Array.isArray(plan.features) ? plan.features : []).map((f, i) => (
                            <li key={i} className="flex items-start gap-2 text-sm">
                              <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                              <span>{f}</span>
                            </li>
                          ))}
                        </ul>
                      </CardContent>
                      <CardFooter className="flex-col gap-2">
                        {isFree ? (
                          <Link href={isLoggedIn ? '/dashboard' : '/signup'} className="w-full">
                            <Button className="w-full" variant="outline">{t('ctaFree')}</Button>
                          </Link>
                        ) : (
                          <>
                            <Button
                              className="w-full"
                              disabled={!paymentConfigured || checkoutLoading === plan.slug}
                              onClick={() => void handleCheckout(plan)}
                            >
                              {checkoutLoading === plan.slug ? (
                                <Loader2 className="size-4 animate-spin" />
                              ) : (
                                t('ctaPaid')
                              )}
                            </Button>
                            {!paymentConfigured && (
                              <p className="text-center text-xs text-amber-700 dark:text-amber-300">
                                {t('paymentNotConfigured')}
                              </p>
                            )}
                          </>
                        )}
                      </CardFooter>
                    </Card>
                  )
                })}
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-border py-6">
        <div className="mx-auto text-center text-sm text-muted-foreground">
          {t('footer')}
        </div>
      </footer>
    </div>
  )
}
