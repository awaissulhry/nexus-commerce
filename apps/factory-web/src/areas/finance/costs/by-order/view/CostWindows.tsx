'use client'

import { useState } from 'react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import { costHeld, goalOf, type CostDraft } from '../model'

interface Common {
  readonly number: string
  readonly busy: boolean
  readonly problem: string | null
  readonly onClose?: () => void
}

/** "Add a cost": what it is and how much. Fetches nothing. */
export function AddCostWindow({ number, currency, busy, problem, onGo, onClose }: Common & { readonly currency: string; readonly onGo?: (draft: CostDraft) => void }) {
  const t = useT('finance-costs')
  const [draft, setDraft] = useState<CostDraft>({ name: '', amount: '' })
  const need = costHeld(draft)
  const held = busy ? t('busy') : need ? t(need) : null
  const go = () => {
    if (!held) onGo?.(draft)
  }
  return (
    <Modal
      open
      onClose={() => onClose?.()}
      title={t('add.title', { number })}
      size="sm"
      footer={
        <>
          <span className="grow" />
          <Button onClick={() => onClose?.()}>{t('cancel')}</Button>
          <Button variant="primary" heldReason={held} aria-busy={busy || undefined} onClick={go}>
            {t('add.go')}
          </Button>
        </>
      }
    >
      <form
        className="fw-fin-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          go()
        }}
      >
        {problem && <Banner tone="danger" title={t(problem)} />}
        <Field label={t('add.name')} hint={t('add.nameHint')}>
          <Input value={draft.name} maxLength={500} autoComplete="off" onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </Field>
        <Field label={t('add.amount')} hint={t('add.amountHint')}>
          <Input value={draft.amount} inputMode="decimal" prefix={currency} className="fw-money-input" autoComplete="off" onChange={(event) => setDraft({ ...draft, amount: event.target.value })} />
        </Field>
        {/* Enter in a field presses the button of the foot. */}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

/** "Goal": what we want to earn on this order, in percent of its price; empty: the goal of the company again. Fetches nothing. */
export function GoalWindow({ number, now, floor, busy, problem, onGo, onClose }: Common & { readonly now: string | null; readonly floor: string | null; readonly onGo?: (pct: string | null) => void }) {
  const t = useT('finance-costs')
  const [text, setText] = useState(now === null ? '' : String(Number(now)))
  const goal = goalOf(text)
  const held = busy ? t('busy') : goal === undefined ? t('goal.need') : null
  const go = () => {
    if (!held) onGo?.(goal ?? null)
  }
  return (
    <Modal
      open
      onClose={() => onClose?.()}
      title={t('goal.title', { number })}
      size="sm"
      footer={
        <>
          <span className="grow" />
          <Button onClick={() => onClose?.()}>{t('cancel')}</Button>
          <Button variant="primary" heldReason={held} aria-busy={busy || undefined} onClick={go}>
            {t('goal.go')}
          </Button>
        </>
      }
    >
      <form
        className="fw-fin-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          go()
        }}
      >
        {problem && <Banner tone="danger" title={t(problem)} />}
        <Field label={t('goal.label')} hint={floor === null ? t('goal.hint') : t('goal.hintFloor', { pct: floor })}>
          <Input value={text} inputMode="decimal" suffix="%" autoComplete="off" onChange={(event) => setText(event.target.value)} />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
