'use client'

import { useCallback, useEffect, useState } from 'react'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useOfficeApi } from '../../../../lib/session/context'
import { StepUpModal } from '../../../../lib/i18n/ds-parts'
import { useT, useLocale } from '../../../../lib/i18n/provider'
import { useUndo } from '../../../../lib/undo/use-undo'
import { isStepUpCancelled, useStepUp } from '../../_shared/hooks'
import { money, readProblem, writeProblem, type Phrase } from '../../_shared/model'
import { getDifferencesMonth, getTolerance, putTolerance, type DifferencesMonth, type Tolerance } from './api'
import { DifferencesView } from './view/DifferencesView'

/**
 * Settings › Money › Small differences: up to how much a payment may be short or over and still be closed with one press (the Owner's word,
 * with a fresh code), and what was closed this month by whom.
 */
export function Differences({ companyId, currency, onChanged }: { companyId: string; currency: string; onChanged: () => void }) {
  const api = useOfficeApi()
  const t = useT('finance-setup')
  const f = useT('finance')
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, ensureFresh, submitStepUp, cancelStepUp } = useStepUp(api)
  const [month, setMonth] = useState<DifferencesMonth | null>(null)
  const [value, setValue] = useState<Tolerance | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<Phrase | null>(null)
  const read = useCallback(async () => {
    try {
      setValue(await getTolerance(api, companyId))
      setProblem(null)
      setMonth(await getDifferencesMonth(api, companyId).catch(() => null))
    } catch (error) {
      setProblem(readProblem(error))
    }
  }, [api, companyId])
  useEffect(() => {
    setValue(null)
    setMonth(null)
    void read()
  }, [read])

  /** True: saved. */
  const save = async (amount: number): Promise<boolean> => {
    if (busy || !value) return false
    // Back to what this company had: a rule of its own, or none (then the rule for all companies counts again).
    const before = value.company ? (value.company.amount ?? null) : null
    const key = newIdempotencyKey()
    setBusy(true)
    setRefused(null)
    try {
      await ensureFresh('stepUp.sentence.differences')
      const next = await guard('stepUp.sentence.differences', () => putTolerance(api, { companyId, amount, ...(value.company ? { version: value.company.version } : {}) }, key))
      setValue(next)
      onChanged()
      doneWithUndo({
        message: amount === 0 ? t('differences.done.none') : t('differences.done.set', { amount: money(amount, currency, locale) }),
        undo: async (undoKey) => {
          const latest = await getTolerance(api, companyId)
          setValue(await guard('stepUp.sentence.differences', () => putTolerance(api, { companyId, amount: before, ...(latest.company ? { version: latest.company.version } : {}) }, undoKey)))
        },
        onAnswer: () => {
          void read()
          onChanged()
        },
      })
      return true
    } catch (error) {
      if (isStepUpCancelled(error)) return false
      const words = writeProblem(error)
      setRefused(words)
      if (words.reload) void read()
      return false
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <DifferencesView key={companyId} model={{ value, month, problem, busy, refused, currency }} actions={{ onRetry: () => void read(), onSave: save }} />
      <StepUpModal open={stepUp.open} title={f('stepUp.title')} sentence={stepUp.sentence ? f(stepUp.sentence) : ''} busy={stepUp.busy} error={stepUp.problem ? f(stepUp.problem) : null} onSubmit={(code) => void submitStepUp(code)} onClose={cancelStepUp} confirmLabel={f('stepUp.confirm')} />
    </>
  )
}
