'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useT } from '../../../../lib/i18n/provider'
import { useUndo } from '../../../../lib/undo/use-undo'
import { StepUpModal } from '../../../../lib/i18n/ds-parts'
import { isStepUpCancelled, useCoalesced, useLive, useStepUp } from '../../_shared/hooks'
import { readProblem, writeProblem, type Phrase } from '../../_shared/model'
import { getReminderCounts } from '../../receivables/api'
import { getReminderRules, putReminderRules, switchReminders, type ReminderRules } from './api'
import { bodyOf, changed, draftOf, isProposal, type RemindersDraft } from './model'
import { RemindersView } from './view/RemindersView'

/**
 * Reminders' container: reads the company's rules, keeps what the person changes as a draft until they save it or switch the reminders
 * on, and says an act with its Undo (a switch is taken back by the other switch: a mail that went stays sent). Switching on saves the
 * steps on the page first, so what is switched on is what the person looked at.
 */
export function Reminders({ companyId, currency, prefix, onChanged }: { companyId: string; currency: string; prefix: string; onChanged: () => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT('finance-setup')
  const f = useT('finance')
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, ensureFresh, submitStepUp, cancelStepUp } = useStepUp(api)
  const [rules, setRules] = useState<ReminderRules | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [draft, setDraft] = useState<RemindersDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionProblem, setActionProblem] = useState<Phrase | null>(null)
  const current = useRef({ rules, draft })
  current.current = { rules, draft }

  /** The rules as the server has them now; what the person is changing is kept while it still differs from what they started from. */
  const take = useCallback((next: ReminderRules, keep: boolean) => {
    const { rules: before, draft: typed } = current.current
    setRules(next)
    setDraft(keep && before && typed && changed(before, typed) ? typed : draftOf(next))
  }, [])
  const read = useCallback(async () => {
    try {
      take(await getReminderRules(api, companyId), true)
      setProblem(null)
    } catch (error) {
      setProblem(readProblem(error))
    }
  }, [api, companyId, take])
  useEffect(() => {
    setRules(null)
    setDraft(null)
    current.current = { rules: null, draft: null }
    void read()
  }, [read])
  const reread = useCoalesced(() => void read(), 700)
  useLive(
    (change) => {
      if (change.type === 'receivables_settings.changed') reread()
    },
    () => reread(),
  )

  const act = async (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setActionProblem(null)
    try {
      await work()
    } catch (error) {
      if (isStepUpCancelled(error)) return
      const words = writeProblem(error)
      setActionProblem(words)
      if (words.reload) void read()
    } finally {
      setBusy(false)
    }
  }

  const save = () =>
    act(async () => {
      if (!rules || !draft) return
      take(await putReminderRules(api, bodyOf(rules, companyId, draft), newIdempotencyKey()), false)
      onChanged()
    })

  const move = (on: boolean) =>
    act(async () => {
      if (!rules || !draft) return
      let now = rules
      const saveKey = newIdempotencyKey()
      const switchKey = newIdempotencyKey()
      if (on) await ensureFresh('stepUp.sentence.reminders')
      if (on && rules.mayManage && (changed(rules, draft) || isProposal(rules))) {
        now = await putReminderRules(api, bodyOf(rules, companyId, draft), saveKey)
        take(now, false)
      }
      const flip = (to: boolean, from: ReminderRules, key: string) => switchReminders(api, { companyId, on: to, ...(from.company ? { version: from.company.version } : {}) }, key)
      const after = await guard('stepUp.sentence.reminders', () => flip(on, now, switchKey))
      take(after, false)
      onChanged()
      const waiting = on ? await getReminderCounts(api, companyId).then((counts) => counts.toApprove).catch(() => null) : 0
      doneWithUndo({
        message: on ? (waiting === null ? t('reminders.done.onUncounted') : waiting > 0 ? t('reminders.done.onWaiting', { count: waiting }) : t('reminders.done.on')) : t('reminders.done.off'),
        // Off again needs no code; on again does, and the session has a fresh one from a moment ago or asks.
        undo: async (key) => {
          const latest = await getReminderRules(api, companyId)
          take(await guard('stepUp.sentence.reminders', () => flip(!on, latest, key)), false)
        },
        onAnswer: () => {
          void read()
          onChanged()
        },
      })
    })

  const price = session.permissions.includes('money.price')
  return (
    <>
      <RemindersView
        model={{ rules, problem, draft, mayManage: !!rules?.mayManage && price, busy, actionProblem, currency, customersHref: session.permissions.includes('receivables.reminders.trust') ? `${prefix}/finance/receivables` : null }}
        actions={{ onRetry: () => void read(), onDraft: setDraft, onSave: () => void save(), onSwitch: (on) => void move(on), onDismissProblem: () => setActionProblem(null) }}
      />
      <StepUpModal open={stepUp.open} title={f('stepUp.title')} sentence={stepUp.sentence ? f(stepUp.sentence) : ''} busy={stepUp.busy} error={stepUp.problem ? f(stepUp.problem) : null} onSubmit={(code) => void submitStepUp(code)} onClose={cancelStepUp} confirmLabel={f('stepUp.confirm')} />
    </>
  )
}
