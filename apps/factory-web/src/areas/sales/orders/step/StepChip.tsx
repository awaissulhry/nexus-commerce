'use client'

import { useState } from 'react'
import { Hand, Undo2 } from 'lucide-react'
import { Button, Pill } from '@nexus/ui/primitives'
import { useOfficeApi } from '../../../../lib/session/context'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { isApiError } from '../../../../lib/api/errors'
import { formatDateTime } from '../../../../lib/i18n/format'
import { undoOrderStep, undoStepGroup } from './api'
import { handChipOf, sayText, stepKey, type HandChip, type StandingHand } from './model'
import './step.css'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3): the order page's header chip while a hand step stands — "✋ set by hand" (the
 * band's own state chip beside it already says the step shown), "The facts say: Ready to ship", Undo (orders.step: one order, or its
 * whole group). It sits in the page's own meta part of Session 1's header row (no header part changed). `line`: the Where line —
 * "Shipped · set by hand. The facts say: Ready to ship." and "Sam Sales · 16 Dec 2026, 09:10 · why: “…” · Undo".
 */
export interface StepChipProps {
  readonly order: { readonly id: string; readonly version: number; readonly stepByHand?: StandingHand | null }
  /** orders.step: Undo is drawn. */
  readonly may: boolean
  /** It was undone: the page reads the order again and says these words. */
  readonly onUndone: (words: string) => void
  /** The Where line (two lines, who, when, why) instead of the header chip. */
  readonly line?: boolean
}

/** Nothing stands: nothing is drawn and nothing is asked of the session (the page's view draws outside the office layout too). */
export function StepChip(props: StepChipProps) {
  const chip = handChipOf(props.order.stepByHand, props.may)
  return chip ? <StandingStep {...props} chip={chip} /> : null
}

function StandingStep({ order, chip, onUndone, line = false }: StepChipProps & { readonly chip: HandChip }) {
  const t = useT('orders')
  const locale = useLocale()
  const api = useOfficeApi()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const say = (key: string, params?: Record<string, string | number>) => t(key, params)
  const facts = t(chip.facts)
  const undo = async () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      const group = order.stepByHand?.group
      if (group && group.standing > 1) await undoStepGroup(api, group.id)
      else await undoOrderStep(api, order.id, { version: order.version })
      onUndone(t('stepByHand.done.undone'))
    } catch (error) {
      setProblem(isApiError(error) && error.kind === 'conflict' ? t('stepByHand.stale') : t('stepByHand.undoFailed', { why: isApiError(error) ? error.message : t('stepByHand.refusedOther') }))
    } finally {
      setBusy(false)
    }
  }
  const undoButton = chip.undo ? (
    <Button size="sm" variant="quiet" onClick={() => void undo()} disabled={busy} aria-busy={busy}>
      <Undo2 size={14} aria-hidden /> {busy ? t('stepByHand.undoing') : sayText(chip.undo, say)}
    </Button>
  ) : null
  if (line) {
    const when = formatDateTime(chip.at, { locale })
    return (
      <div className="fw-step-where" role="note">
        <b>{t('stepByHand.line', { step: t(stepKey(chip.step)), facts })}</b>
        <span className="fw-step-where-by">
          {chip.by ? t('stepByHand.by', { who: chip.by, when, reason: chip.reason }) : t('stepByHand.byNoOne', { when, reason: chip.reason })}
          {chip.hidden ? <Pill tone="neutral">{t('stepByHand.hidden')}</Pill> : null}
          {undoButton}
        </span>
        {problem ? <span role="alert">{problem}</span> : null}
      </div>
    )
  }
  return (
    <span className="fw-step-chip">
      <Pill tone="warning" icon={<Hand size={12} aria-hidden />} title={t('stepByHand.chipHint', { facts })}>
        {t(stepKey(chip.step))} · {t('stepByHand.chip')}
      </Pill>
      <span className="fw-step-facts">{t('stepByHand.factsSay', { facts })}</span>
      {chip.hidden ? <Pill tone="neutral">{t('stepByHand.hidden')}</Pill> : null}
      {undoButton}
      {problem ? <span role="alert">{problem}</span> : null}
    </span>
  )
}
