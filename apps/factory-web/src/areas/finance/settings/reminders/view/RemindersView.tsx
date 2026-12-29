'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Info, Plus, X } from 'lucide-react'
import { Banner, Card, Field } from '@nexus/ui/components'
import { Button, Input, Pill, SegmentedControl, Select, Skeleton } from '@nexus/ui/primitives'
import { Textarea } from '../../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { NumberStepper } from '../../../../../lib/number-field/NumberField'
import { money, type Phrase } from '../../../_shared/model'
import { DialogFrame } from '../../../_shared/parts'
import { REMINDER_ACTIONS, type ReminderAction } from '../../../receivables/api'
import type { ReminderRules } from '../api'
import { appOpening, changed, draftProblem, isProposal, MAX_LADDER_STEPS, MAX_OFFSET_DAYS, MIN_OFFSET_DAYS, openingOf, withChange, withoutStep, withStep, type Interest, type RemindersDraft } from '../model'
import '../../topics/topics.css'

export interface RemindersModel {
  readonly rules: ReminderRules | null
  /** A failed read (a `finance` key). */
  readonly problem: string | null
  readonly draft: RemindersDraft | null
  /** May change the steps (and reads the amounts the same save carries). */
  readonly mayManage: boolean
  readonly busy: boolean
  /** A refused save or switch (a `finance` key). */
  readonly actionProblem: Phrase | null
  readonly currency: string
  /** The customers' page, where one customer's reminders can be let go by themselves; null: not the reader's. */
  readonly customersHref: string | null
  /** Design cases: the words of this step are open. */
  readonly wordsOpen?: number
}
export interface RemindersActions {
  readonly onRetry?: () => void
  readonly onDraft?: (draft: RemindersDraft) => void
  readonly onSave?: () => void
  readonly onSwitch?: (on: boolean) => void
  readonly onDismissProblem?: () => void
}

/**
 * Settings › Money › Reminders: when a late customer hears something, how, and in which words; whether they pay more when they are
 * late; who sends it. The ready steps are shown before anything is stored: a person looks, changes or not, and switches on.
 */
export function RemindersView({ model, actions }: { model: RemindersModel; actions?: RemindersActions }) {
  const t = useT('finance-setup')
  const f = useT('finance')
  const locale = useLocale()
  const [wordsOf, setWordsOf] = useState<number | null>(model.wordsOpen ?? null)
  const { rules, draft } = model
  if (model.problem)
    return (
      <Card padded className="fw-fin-card">
        <h2 className="fw-fin-h2">{t('reminders.title')}</h2>
        <Banner tone="danger" title={f(model.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{f('common.retry')}</Button>} />
      </Card>
    )
  if (!rules || !draft)
    return (
      <Card padded className="fw-fin-card" aria-busy="true">
        <h2 className="fw-fin-h2">{t('reminders.title')}</h2>
        <Skeleton height={36} />
        <Skeleton height={36} />
        <Skeleton height={36} />
      </Card>
    )
  const on = rules.switch.on
  const problem = draftProblem(draft)
  const dirty = changed(rules, draft)
  const held = model.busy ? f('held.busy') : problem ? t(problem.key, problem.params) : null
  const set = (next: RemindersDraft) => actions?.onDraft?.(next)
  const read = !model.mayManage
  const mayOn = rules.switch.mayChange && (model.mayManage || !isProposal(rules))
  return (
    <Card padded className="fw-fin-card">
      <div className="fw-fin-card-head">
        <span className="fw-fin-stack-tight">
          <span className="fw-fin-inline">
            <h2 className="fw-fin-h2">{t('reminders.title')}</h2>
            <Pill tone={on ? 'success' : 'warning'}>{t(on ? 'topics.word.on' : 'topics.word.off')}</Pill>
          </span>
          <p className="fw-fin-hint">{t('reminders.explain')}</p>
        </span>
        <span className="fw-fin-actions">
          {model.mayManage && dirty && (on || !mayOn) && (
            <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onSave?.()}>
              {t('reminders.save')}
            </Button>
          )}
          {model.mayManage && dirty && !on && mayOn && (
            <Button size="sm" heldReason={held} onClick={() => actions?.onSave?.()}>
              {t('reminders.saveOnly')}
            </Button>
          )}
          {mayOn && !on && (
            <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onSwitch?.(true)}>
              {t('reminders.switchOn')}
            </Button>
          )}
          {rules.switch.mayChange && on && (
            <Button size="sm" heldReason={model.busy ? f('held.busy') : null} onClick={() => actions?.onSwitch?.(false)}>
              {t('reminders.switchOff')}
            </Button>
          )}
        </span>
      </div>
      {model.actionProblem && <Banner tone="danger" title={f(model.actionProblem.key, model.actionProblem.params)} />}
      {!rules.switch.mayChange && !on && <Banner tone="info" title={t('reminders.ownerOnly')} />}
      {isProposal(rules) && model.mayManage && <p className="fw-fin-hint">{t('reminders.proposal')}</p>}

      <ol className="fw-frs-steps" aria-label={t('reminders.steps')}>
        {draft.steps.map((step, index) => (
          <li key={index} className="fw-frs-step">
            <b>{index + 1}</b>
            <span className="fw-frs-controls">
              <NumberStepper
                size="sm"
                value={step.offsetDays}
                min={MIN_OFFSET_DAYS}
                max={MAX_OFFSET_DAYS}
                disabled={read}
                suffix={t(step.offsetDays < 0 ? 'reminders.daysBefore' : 'reminders.daysLate', { count: Math.abs(step.offsetDays) })}
                aria-label={t('reminders.whenOf', { step: index + 1 })}
                decrementLabel={t('reminders.earlier')}
                incrementLabel={t('reminders.later')}
                onChange={(offsetDays) => set(withChange(draft, index, { offsetDays }))}
              />
              <Select size="sm" aria-label={t('reminders.howOf', { step: index + 1 })} value={step.action} disabled={read} onChange={(event) => set(withChange(draft, index, { action: event.target.value as ReminderAction }))}>
                {REMINDER_ACTIONS.map((action) => (
                  <option key={action} value={action}>
                    {t(`reminders.how.${action}`)}
                  </option>
                ))}
              </Select>
            </span>
            <span className="fw-frs-words">
              <span className="fw-fin-hint">{step.action === 'CALL' ? t('reminders.callWords') : openingOf(step, locale)}</span>
              {step.action !== 'CALL' && !read && (
                <Button size="sm" variant="link" onClick={() => setWordsOf(index)}>
                  {t('reminders.changeWords')}
                </Button>
              )}
            </span>
            {!read && draft.steps.length > 1 && (
              <Button size="sm" variant="quiet" aria-label={t('reminders.remove', { step: index + 1 })} onClick={() => set(withoutStep(draft, index))}>
                <X size={14} aria-hidden />
              </Button>
            )}
          </li>
        ))}
      </ol>
      {!read && draft.steps.length < MAX_LADDER_STEPS && (
        <span>
          <Button size="sm" variant="link" onClick={() => set(withStep(draft))}>
            <Plus size={14} aria-hidden /> {t('reminders.addStep')}
          </Button>
        </span>
      )}

      <div className="fw-frs-choices">
        <div className="fw-fin-stack-tight">
          <b>{t('reminders.interest.question')}</b>
          <SegmentedControl
            size="sm"
            wrap
            ariaLabel={t('reminders.interest.question')}
            disabled={read}
            value={draft.interest}
            onChange={(interest) => set({ ...draft, interest: interest as Interest })}
            options={(['NONE', 'STATUTORY', 'AGREED'] as const).map((value) => ({ value, label: t(`reminders.interest.${value}`) }))}
          />
          {draft.interest === 'AGREED' && (
            <Field label={t('reminders.interest.pct')} error={draftProblem({ ...draft, steps: [draft.steps[0]!] }) ? t('reminders.problem.pct') : undefined}>
              <Input value={draft.pct} inputMode="decimal" disabled={read} onChange={(event) => set({ ...draft, pct: event.target.value })} />
            </Field>
          )}
          {draft.interest === 'STATUTORY' && rules.interest.statutory.ratePct === null && <p className="fw-fin-hint">{t('reminders.interest.noRate')}</p>}
        </div>
        <div className="fw-fin-stack-tight">
          <b>{t('reminders.who.question')}</b>
          <span className="fw-fin-inline">
            <Pill tone="info">{t('reminders.who.person')}</Pill>
            {model.customersHref && (
              <Button size="sm" variant="link" asChild>
                <Link href={model.customersHref}>{t('reminders.who.itself')}</Link>
              </Button>
            )}
          </span>
        </div>
      </div>
      {(rules.effective?.minimumAmount ?? 0) > 0 && <p className="fw-fin-hint">{t('reminders.minimum', { amount: money(rules.effective!.minimumAmount, model.currency, locale) })}</p>}
      {(rules.effective?.recoveryChargeAmount ?? 0) > 0 && <p className="fw-fin-hint">{t('reminders.recovery', { amount: money(rules.effective!.recoveryChargeAmount, model.currency, locale) })}</p>}
      <p className="fw-fin-hint">
        <Info size={14} aria-hidden /> {t('reminders.note')}
      </p>
      {wordsOf !== null && draft.steps[wordsOf] && <WordsDialog step={draft.steps[wordsOf]!} number={wordsOf + 1} onClose={() => setWordsOf(null)} onSave={(words) => {
        set(withChange(draft, wordsOf, words))
        setWordsOf(null)
      }} />}
    </Card>
  )
}

/** The company's own opening sentence of a step, in the two languages a mail can have. Empty: the app's words. */
function WordsDialog({ step, number, onClose, onSave }: { step: RemindersDraft['steps'][number]; number: number; onClose: () => void; onSave: (words: { en: string; it: string }) => void }) {
  const t = useT('finance-setup')
  const [en, setEn] = useState(step.en)
  const [it, setIt] = useState(step.it)
  return (
    <DialogFrame title={t('reminders.words.title', { step: number })} held={null} go={() => onSave({ en, it })} goLabel={t('reminders.words.use')} onClose={onClose}>
      <p className="fw-fin-hint">{t('reminders.words.explain')}</p>
      <Field label={t('reminders.words.it')}>
        <Textarea value={it} rows={3} maxLength={1000} placeholder={appOpening(step, 'it')} onChange={(event) => setIt(event.target.value)} />
      </Field>
      <Field label={t('reminders.words.en')}>
        <Textarea value={en} rows={3} maxLength={1000} placeholder={appOpening(step, 'en')} onChange={(event) => setEn(event.target.value)} />
      </Field>
      <p className="fw-fin-hint">{t('reminders.words.empty')}</p>
    </DialogFrame>
  )
}
