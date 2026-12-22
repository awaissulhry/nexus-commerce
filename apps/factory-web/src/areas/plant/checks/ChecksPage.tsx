'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { tabsFor } from '../_tabs/MachineTabs'
import { readPlans, recordResult, uploadReport, type CheckPlan } from '../preventive/api'
import { ChecksView } from './ChecksView'
import { problemOf, type CheckDialog, type ChecksAction, type ChecksModel } from './model'

/**
 * `/w/<company>/plant/preventive/due`: the checks that are due, the next one first. "Done…" writes the result and its paper in one press; a check
 * that found the machine not good locks it and makes its repair in the same step (as the register always did).
 */
export function ChecksPage() {
  return (
    <WithMessages namespaces={['plant-repairs', 'ds-words']}>
      <Container />
    </WithMessages>
  )
}

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const { siteId } = useOfficeScope()
  const t = useT('plant-repairs')
  const locale = useLocale()
  const { toast } = useToast()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const [plans, setPlans] = useState<readonly CheckPlan[] | null>(null)
  const [today, setToday] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [dialog, setDialog] = useState<CheckDialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const pressKey = useRef(newIdempotencyKey())

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const answer = await readPlans(api, { siteId, status: 'ACTIVE', limit: 100 }, signal)
        setPlans(answer.plans)
        setToday(answer.today)
        setProblem(null)
      } catch (error) {
        if (!signal?.aborted) setProblem(isApiError(error) && error.kind === 'forbidden' ? 'problem.forbidden' : 'checks.problem.read')
      }
    },
    [api, siteId],
  )
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const send = async () => {
    if (!dialog) return
    setBusy(true)
    setDialogProblem(null)
    try {
      const failed = dialog.outcome === 'FAILED'
      const answer = await recordResult(
        api,
        {
          planId: dialog.plan.id,
          performedOn: dialog.performedOn,
          outcome: dialog.outcome,
          remarks: dialog.remarks.trim() || null,
          performedBy: dialog.performedBy.trim(),
          outsideBodyPartyId: dialog.plan.outsideBody?.id ?? null,
          nextDueOn: null,
          ...(failed ? { job: {}, lock: {} } : {}),
        },
        pressKey.current,
      )
      let lost = false
      if (dialog.paper) await uploadReport(api, answer.result.id, dialog.paper, newIdempotencyKey).catch(() => (lost = true))
      setDialog(null)
      const next = answer.result.nextDueOn
      void toast(lost ? t('checks.saidPaperLost') : next ? t('checks.said', { day: formatDate(`${next}T12:00:00Z`, { locale }) }) : t('checks.saidPlain'), { tone: lost ? 'danger' : 'success' })
      await load()
    } catch (error) {
      setDialogProblem(problemOf(error))
    } finally {
      setBusy(false)
    }
  }

  const onAction = (action: ChecksAction) => {
    if (action.type === 'done') {
      pressKey.current = newIdempotencyKey()
      setDialogProblem(null)
      setDialog({ plan: action.plan, performedOn: today ?? '', outcome: 'PASSED', performedBy: action.plan.outsideBody?.name ?? session.user.displayName, remarks: '', paper: null })
    }
    if (action.type === 'dialog') setDialog(action.dialog)
    if (action.type === 'close') setDialog(null)
    if (action.type === 'retry') void load()
    if (action.type === 'send') void send()
  }

  const model: ChecksModel = {
    plans,
    today,
    problem,
    prefix: companyPrefix(session.company?.code ?? ''),
    tabs: tabsFor(session.permissions),
    mayRecord: held.has('plant.checks.manage'),
    mayLock: held.has('plant.jobs.manage') && held.has('plant.report'),
    dialog,
    busy,
    dialogProblem,
  }
  return <ChecksView model={model} onAction={onAction} />
}
