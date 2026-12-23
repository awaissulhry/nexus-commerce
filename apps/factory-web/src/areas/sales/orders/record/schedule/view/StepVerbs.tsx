'use client'

import { useState } from 'react'
import { Field } from '@nexus/ui/components'
import { Radio } from '@nexus/ui/primitives'
import { DateField, Textarea } from '../../../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../../../lib/i18n/format'
import { INTL_LOCALE } from '../../../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Milestone } from '../../../api'
import { dayInstant, type Phrase } from '../../../model'
import { Frame } from '../../view/Dialogs'
import type { WaiveTarget } from '../api'
import { dayProblem, waiveReasonProblem, type StepAbilities } from '../model'

/** B-W2b-16: what "Waive…" is about to waive: a step (and its request), or a request no step names. */
export interface Waiving {
  target: WaiveTarget
  /** The step's words ("Deposit 30 %"), for the title and the notice. */
  label: string
  stepKind: 'DEPOSIT' | 'BEFORE_SHIPPING'
  /** Another step before the goods leave is still open: the money can go there, or on the invoice (the person says which). */
  stepLeft?: boolean
}

/** Who asks the waived money now. */
export type WaivedGoes = 'STEPS' | 'INVOICE'

/** The schedule's verbs' view model (OrderRecord holds it; F-OM-103: Money's plan rows draw the verbs, MoneyDialogs the windows). */
export interface ScheduleStepsModel {
  can: StepAbilities
  /** "Open for payment" of a step without a day: the dialog asks one. */
  opening: Milestone | null
  /** B-W2b-16: "Waive…" open (the reason, then a fresh code). */
  waiving?: Waiving | null
  busy: boolean
  problem: Phrase | null
}

export interface ScheduleStepsActions {
  onOpen?: (step: Milestone | null) => void
  onConfirmOpen?: (step: Milestone, dueDate: string | null) => void
  onInvoice?: (step: Milestone) => void
  onWaive?: (waiving: Waiving | null) => void
  onConfirmWaive?: (waiving: Waiving, reason: string, goes: WaivedGoes) => void
}

/** "Open for payment" of a step that has no day: the day its request falls due (today or later). */
export function OpenStepDialog({ step, model, today, actions }: { step: Milestone; model: ScheduleStepsModel; today: string; actions?: ScheduleStepsActions }) {
  const t = useT('orders')
  const locale = useLocale()
  const [day, setDay] = useState(step.dueDate ?? today)
  const problem = dayProblem(day, today)
  const held = model.busy ? t('schedule.verbs.held.busy') : problem ? t(problem) : null
  return (
    <Frame
      title={t('schedule.verbs.openTitle', { step: step.label })}
      held={held}
      go={() => actions?.onConfirmOpen?.(step, day)}
      goLabel={t('schedule.verbs.openGo', { date: /^\d{4}-\d{2}-\d{2}$/.test(day) ? formatDate(dayInstant(day), { locale }) : '—' })}
      onClose={() => actions?.onOpen?.(null)}
      problem={model.problem ? t(model.problem.key, model.problem.params) : null}
      size="sm"
    >
      <p className="fw-so-hint">{t('schedule.verbs.openBody')}</p>
      <Field label={t('schedule.verbs.day')} error={problem ? t(problem) : undefined}>
        <DateField value={day} onChange={setDay} min={today} locale={INTL_LOCALE[locale]} ariaLabel={t('schedule.verbs.day')} />
      </Field>
    </Frame>
  )
}

/**
 * B-W2b-16 "Waive…" (design orders.depositRequest "Waive… (Owner)", quote.docs.deposit "Waive (Owner, reason)"): the
 * customer need not pay this advance — a waived deposit lets production start, a waived balance is billed on the goods'
 * invoice. The reason stays on the step and its request; the owner confirms with a fresh code (step-up) after Waive.
 */
export function WaiveDialog({ waiving, model, actions }: { waiving: Waiving; model: ScheduleStepsModel; actions?: ScheduleStepsActions }) {
  const t = useT('orders')
  const [reason, setReason] = useState('')
  const [goes, setGoes] = useState<WaivedGoes>('STEPS')
  const problem = waiveReasonProblem(reason)
  const held = model.busy ? t('schedule.verbs.held.busy') : problem ? t(problem) : null
  return (
    <Frame
      title={t('schedule.verbs.waiveTitle', { step: waiving.label })}
      held={held}
      go={() => actions?.onConfirmWaive?.(waiving, reason, goes)}
      goLabel={model.busy ? t('common.working') : t('schedule.verbs.waiveGo')}
      tone="danger"
      onClose={() => actions?.onWaive?.(null)}
      problem={model.problem ? t(model.problem.key, model.problem.params) : null}
      size="sm"
    >
      <p className="fw-so-hint">{t(`schedule.verbs.waiveBody.${waiving.stepKind}`)}</p>
      {waiving.stepLeft ? (
        <div role="radiogroup" className="fw-so-stack" aria-label={t('schedule.verbs.waiveGoes.title')}>
          <b>{t('schedule.verbs.waiveGoes.title')}</b>
          {(['STEPS', 'INVOICE'] as const).map((choice) => (
            <Radio key={choice} name="waived-goes" checked={goes === choice} onChange={() => setGoes(choice)} label={t(`schedule.verbs.waiveGoes.${choice}`)} />
          ))}
        </div>
      ) : (
        <p className="fw-so-hint">{t('schedule.verbs.waiveGoes.only')}</p>
      )}
      <Field label={t('schedule.verbs.waiveReason')} hint={t('schedule.verbs.waiveHint')} required>
        <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={500} />
      </Field>
    </Frame>
  )
}
