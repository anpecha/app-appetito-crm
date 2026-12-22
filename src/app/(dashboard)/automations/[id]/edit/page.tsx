"use client"

import { use, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { useTranslations } from "next-intl"

import {
  AutomationBuilder,
  fromServerSteps,
  type BuilderInitial,
  type ServerStepNode,
} from "@/components/automations/automation-builder"
import type { AutomationTriggerType } from "@/types"

export default function EditAutomationPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = use(params)
  const router = useRouter()
  const t = useTranslations()
  const [initial, setInitial] = useState<BuilderInitial | null>(null)
  const [error, setError] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    async function load() {
      // try/catch: falha de rede também vira estado de erro com retry,
      // nunca spinner eterno (BUG-025).
      try {
        const res = await fetch(`/api/automations/${id}`)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const body = await res.json()
        if (cancelled) return
        setInitial({
          id: body.automation.id,
          name: body.automation.name ?? "",
          description: body.automation.description ?? "",
          trigger_type: body.automation.trigger_type as AutomationTriggerType,
          trigger_config: body.automation.trigger_config ?? {},
          is_active: !!body.automation.is_active,
          steps: fromServerSteps((body.steps ?? []) as ServerStepNode[]),
        })
      } catch {
        if (!cancelled) setError(true)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [id, reloadToken])

  if (error) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3">
        <p className="text-sm text-red-400">{t("common.loadError")}</p>
        <div className="flex items-center gap-4">
          <button
            onClick={() => {
              setError(false)
              setReloadToken((n) => n + 1)
            }}
            className="text-sm text-primary hover:text-primary/80"
          >
            {t("common.retry")}
          </button>
          <button
            onClick={() => router.push("/automations")}
            className="text-sm text-slate-400 hover:text-slate-300"
          >
            {t("automations.backToList")}
          </button>
        </div>
      </div>
    )
  }

  if (!initial) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    )
  }

  return <AutomationBuilder initial={initial} />
}
