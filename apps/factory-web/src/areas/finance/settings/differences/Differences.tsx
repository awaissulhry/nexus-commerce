'use client'

import { useCallback, useEffect, useState } from 'react'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useOfficeApi } from '../../../../lib/session/context'
import { useT, useLocale } from '../../../../lib/i18n/provider'
import { useUndo } from '../../../../lib/undo/use-undo'
import { money, readProblem, writeProblem, type Phrase } from '../../_shared/model'
import { getTolerance, putTolerance, type Tolerance } from './api'
import { DifferencesView } from './view/DifferencesView'

/** Settings › Money › Small differences: up to how much a payment may be short or over and still be closed with one press. */
export function Differences({ companyId, currency, onChanged }: { companyId: string; currency: string; onChanged: () => void }) {
  const api = useOfficeApi()
  const t = useT('finance-setup')
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const [value, setValue] = useState<Tolerance | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<Phrase | null>(null)
  const read = useCallback(async () => {
    try {
      setValue(await getTolerance(api, companyId))
      setProblem(null)
    } catch (error) {
      setProblem(readProblem(error))
    }
  }, [api, companyId])
  useEffect(() => {
    setValue(null)
    void read()
  }, [read])

  const save = async (amount: number | null) => {
    if (busy || !value) return
    const before = value.inForce.amount ?? null
    setBusy(true)
    setRefused(null)
    try {
      const next = await putTolerance(api, { companyId, amount, ...(value.company ? { version: value.company.version } : {}) }, newIdempotencyKey())
      setValue(next)
      onChanged()
      doneWithUndo({
        message: amount === null ? t('differences.done.none') : t('differences.done.set', { amount: money(amount, currency, locale) }),
        undo: async (key) => {
          const latest = await getTolerance(api, companyId)
          setValue(await putTolerance(api, { companyId, amount: before, ...(latest.company ? { version: latest.company.version } : {}) }, key))
        },
        onAnswer: () => {
          void read()
          onChanged()
        },
      })
    } catch (error) {
      const words = writeProblem(error)
      setRefused(words)
      if (words.reload) void read()
    } finally {
      setBusy(false)
    }
  }
  return <DifferencesView key={`${value?.companyId}-${value?.company?.version ?? 0}`} model={{ value, problem, busy, refused, currency }} actions={{ onRetry: () => void read(), onSave: (amount) => void save(amount) }} />
}
