"use client"

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import {
  MessageSquare,
  UserPlus,
  DollarSign,
  Send,
} from 'lucide-react'

import {
  loadActivity,
  loadConversationsSeries,
  loadMetrics,
  loadPipelineDonut,
  loadResponseTime,
} from '@/lib/dashboard/queries'
import type {
  ActivityItem,
  ConversationsSeriesPoint,
  MetricsBundle,
  PipelineDonutData,
  ResponseTimeSummary,
} from '@/lib/dashboard/types'

import { MetricCard } from '@/components/dashboard/metric-card'
import { SkeletonCard } from '@/components/dashboard/skeleton'
import { QuickActions } from '@/components/dashboard/quick-actions'
import { ConversationsChart } from '@/components/dashboard/conversations-chart'
import { PipelineDonut } from '@/components/dashboard/pipeline-donut'
import { ResponseTimeChart } from '@/components/dashboard/response-time-chart'
import { ActivityFeed } from '@/components/dashboard/activity-feed'
import { Button } from '@/components/ui/button'

type RangeDays = 7 | 30 | 90

export default function DashboardPage() {
  const t = useTranslations();
  const [metrics, setMetrics] = useState<MetricsBundle | null>(null)
  const [metricsLoading, setMetricsLoading] = useState(true)

  const [range, setRange] = useState<RangeDays>(30)
  // Keep a cache per range so switching tabs doesn't re-fetch what we
  // already have. Ranges the user hasn't opened yet stay null and
  // trigger a fetch on first view.
  const [series, setSeries] = useState<Record<RangeDays, ConversationsSeriesPoint[] | null>>({
    7: null,
    30: null,
    90: null,
  })
  const [seriesLoading, setSeriesLoading] = useState(true)

  const [pipeline, setPipeline] = useState<PipelineDonutData | null>(null)
  const [pipelineLoading, setPipelineLoading] = useState(true)

  const [responseTime, setResponseTime] = useState<ResponseTimeSummary | null>(null)
  const [responseTimeLoading, setResponseTimeLoading] = useState(true)

  const [activity, setActivity] = useState<ActivityItem[] | null>(null)
  const [activityLoading, setActivityLoading] = useState(true)

  // Erro por seção (BUG-025): sem isso, falha virava skeleton eterno
  // ou zeros. Cada seção mostra erro + retry no lugar do conteúdo.
  const [errors, setErrors] = useState({
    metrics: false,
    series: false,
    pipeline: false,
    responseTime: false,
    activity: false,
  })

  const loadAll = useCallback(() => {
    const db = createClient()

    // Kick everything off in parallel. Each block has its own
    // setState + finally so a slow query doesn't hold up faster
    // sections — each widget shows its own skeleton independently.
    void loadMetrics(db)
      .then((m) => {
        setMetrics(m)
        setErrors((e) => ({ ...e, metrics: false }))
      })
      .catch((err) => {
        console.error('[dashboard] metrics failed:', err)
        setErrors((e) => ({ ...e, metrics: true }))
      })
      .finally(() => setMetricsLoading(false))

    void loadConversationsSeries(db, 30)
      .then((s) => {
        setSeries((prev) => ({ ...prev, 30: s }))
        setErrors((e) => ({ ...e, series: false }))
      })
      .catch((err) => {
        console.error('[dashboard] series failed:', err)
        setErrors((e) => ({ ...e, series: true }))
      })
      .finally(() => setSeriesLoading(false))

    void loadPipelineDonut(db)
      .then((p) => {
        setPipeline(p)
        setErrors((e) => ({ ...e, pipeline: false }))
      })
      .catch((err) => {
        console.error('[dashboard] pipeline failed:', err)
        setErrors((e) => ({ ...e, pipeline: true }))
      })
      .finally(() => setPipelineLoading(false))

    void loadResponseTime(db)
      .then((r) => {
        setResponseTime(r)
        setErrors((e) => ({ ...e, responseTime: false }))
      })
      .catch((err) => {
        console.error('[dashboard] response time failed:', err)
        setErrors((e) => ({ ...e, responseTime: true }))
      })
      .finally(() => setResponseTimeLoading(false))

    // Fetch up to 50 so the biggest page-size option in the feed
    // (50 rows) is already in memory — switching sizes then becomes
    // a pure client-side slice with no extra round trip.
    void loadActivity(db, 50)
      .then((a) => {
        setActivity(a)
        setErrors((e) => ({ ...e, activity: false }))
      })
      .catch((err) => {
        console.error('[dashboard] activity failed:', err)
        setErrors((e) => ({ ...e, activity: true }))
      })
      .finally(() => setActivityLoading(false))
  }, [])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  const retryAll = useCallback(() => {
    setMetricsLoading(true)
    setSeriesLoading(true)
    setPipelineLoading(true)
    setResponseTimeLoading(true)
    setActivityLoading(true)
    loadAll()
  }, [loadAll])

  const sectionError = (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-3 rounded-xl border border-slate-800 bg-slate-900 px-4 py-6">
      <p className="text-sm text-red-400">{t('common.loadError')}</p>
      <Button variant="outline" size="sm" onClick={retryAll}>
        {t('common.retry')}
      </Button>
    </div>
  )

  // Range switch handler — kept in an event callback (not an effect)
  // so the setState calls stay out of the react-hooks/set-state-in-effect
  // rule's way. The cached bucket check means switching back to a
  // previously-viewed range is instant and doesn't re-fetch.
  const handleRangeChange = useCallback(
    (r: RangeDays) => {
      setRange(r)
      if (series[r] !== null) return
      setSeriesLoading(true)
      const db = createClient()
      loadConversationsSeries(db, r)
        .then((s) => {
          setSeries((prev) => ({ ...prev, [r]: s }))
          setErrors((e) => ({ ...e, series: false }))
        })
        .catch((err) => {
          console.error('[dashboard] series failed:', err)
          setErrors((e) => ({ ...e, series: true }))
        })
        .finally(() => setSeriesLoading(false))
    },
    [series],
  )

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-white">{t("dashboard.title")}</h1>
        <p className="mt-1 text-sm text-slate-400">
          {t("dashboard.description")}
        </p>
      </div>

      {/* Metric cards */}
      {errors.metrics && !metrics ? (
        sectionError
      ) : (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {metricsLoading || !metrics ? (
          Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
        ) : (
          <>
            <MetricCard
              title={t("dashboard.activeConversations")}
              value={metrics.activeConversations.current.toLocaleString()}
              icon={MessageSquare}
              delta={{
                sign: metrics.activeConversations.previous,
                label: deltaLabel(metrics.activeConversations.previous, t, "dashboard.newTodayVsYesterday"),
              }}
            />
            <MetricCard
              title={t("dashboard.newContactsToday")}
              value={metrics.newContactsToday.current.toLocaleString()}
              icon={UserPlus}
              delta={{
                sign:
                  metrics.newContactsToday.current - metrics.newContactsToday.previous,
                label: deltaLabel(
                  metrics.newContactsToday.current - metrics.newContactsToday.previous,
                  t,
                  "dashboard.vsYesterday",
                ),
              }}
            />
            <MetricCard
              title={t("dashboard.openDealsValue")}
              value={formatCurrency(metrics.openDealsValue)}
              icon={DollarSign}
              subtitle={t("dashboard.openDealsCount", { count: metrics.openDealsCount })}
            />
            <MetricCard
              title={t("dashboard.messagesSentToday")}
              value={metrics.messagesSentToday.current.toLocaleString()}
              icon={Send}
              delta={{
                sign:
                  metrics.messagesSentToday.current - metrics.messagesSentToday.previous,
                label: deltaLabel(
                  metrics.messagesSentToday.current - metrics.messagesSentToday.previous,
                  t,
                  "dashboard.vsYesterday",
                ),
              }}
            />
          </>
        )}
      </div>
      )}

      {/* Quick actions */}
      <QuickActions />

      {/* Charts row */}
      {/* items-stretch (the grid default) stretches the two columns to
          match the tallest sibling; adding h-full on each wrapper and
          on the inner panels makes both cards actually fill that
          stretched height so their rounded borders line up. Without
          this, the pipeline card rendered at its natural (shorter)
          height while the line chart drove the row height. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="h-full lg:col-span-3">
          {errors.series && series[range] === null ? (
            sectionError
          ) : (
            <ConversationsChart
              series={series}
              loading={seriesLoading}
              range={range}
              onRangeChange={handleRangeChange}
            />
          )}
        </div>
        <div className="h-full lg:col-span-2">
          {errors.pipeline && !pipeline ? (
            sectionError
          ) : (
            <PipelineDonut data={pipeline} loading={pipelineLoading} />
          )}
        </div>
      </div>

      {/* Response time */}
      {errors.responseTime && !responseTime ? (
        sectionError
      ) : (
        <ResponseTimeChart data={responseTime} loading={responseTimeLoading} />
      )}

      {/* Activity feed */}
      {errors.activity && !activity ? (
        sectionError
      ) : (
        <ActivityFeed items={activity} loading={activityLoading} />
      )}
    </div>
  )
}

// ------------------------------------------------------------

function formatCurrency(v: number, locale?: string): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(v)
}

function deltaLabel(delta: number, t: ReturnType<typeof useTranslations>, suffixTKey: string): string {
  if (delta === 0) return t("dashboard.noChange")
  const sign = delta > 0 ? '+' : ''
  return `${sign}${delta.toLocaleString()} ${t(suffixTKey)}`
}
