'use client'

import { useState } from 'react'
import { Hand } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { useOfficeApi } from '../../../../lib/session/context'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { isApiError } from '../../../../lib/api/errors'
import { formatDateTime } from '../../../../lib/i18n/format'
import { undoOrderStep, undoStepGroup } from './api'
import { handChipOf, sayText, stepKey, type HandChip, type StandingHand } from './model'
import './step.css'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3; pictures 01–03) — what the order page says while a hand step stands:
 *   the band  ONE chip in the place of the state chip — "✋ Shipped · set by hand" (blue, dashed) — then Undo (a link, orders.step: one
 *             order, or its whole group) and "The facts say: Ready to ship" in plain words.
 *   `line`    the head of "Where it is now": "Shipped · set by hand. The facts say: Ready to ship.", under it who · when · why · Undo
 *             (in a narrow card: "The facts say: Ready to ship · Undo").
 * Nothing stands: nothing is drawn and nothing is asked of the session (the page's view draws outside the office layout too).
 */
export interface StepChipProps {
  readonly order: { readonly id: string; readonly version: number; readonly stepByHand?: StandingHand | null }
  /** orders.step: Undo is drawn. */
  readonly may: boolean
  /** It was undone: the page reads the order again. */
  readonly onUndone: () => void
  /** The head of "Where it is now" (two lines, who, when, why) instead of the band's chip. */
  readonly line?: boolean
}

export function StepChip(props: StepChipProps) {
  const chip = handChipOf(props.order.stepByHand, props.may)
  return chip ? <StandingStep {...props} chip={chip} /> : null
}

function StandingStep({ order, chip, onUndone, line = false }: StepChipProps & { readonly chip: HandChip }) {
  const t = useT('orders')
  const locale = useLocale()
  const api = useOfficeApi()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const say = (key: string, params?: Record<string, string | number>) => t(key, params)
  const shown = t('stepByHand.shown', { step: t(stepKey(chip.step)) })
  const facts = t('stepByHand.factsSay', { facts: t(chip.facts) })
  const undo = async () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      const group = order.stepByHand?.group
      if (group && group.standing > 1) await undoStepGroup(api, group.id)
      else await undoOrderStep(api, order.id, { version: order.version })
      toast(t('stepByHand.done.undone'), 'success')
      onUndone()
    } catch (error) {
      setProblem(isApiError(error) && error.kind === 'conflict' ? t('stepByHand.stale') : t('stepByHand.undoFailed', { why: isApiError(error) ? error.message : t('stepByHand.refusedOther') }))
    } finally {
      setBusy(false)
    }
  }
  const undoLink = chip.undo ? (
    <Button variant="link" inline className="fw-step-undo" onClick={() => void undo()} disabled={busy} aria-busy={busy}>
      {busy ? t('stepByHand.undoing') : sayText(chip.undo, say)}
    </Button>
  ) : null
  const refused = problem ? (
    <span className="fw-step-problem" role="alert">
      {problem}
    </span>
  ) : null
  if (line) {
    const when = formatDateTime(chip.at, { locale })
    const by = chip.by ? t('stepByHand.by', { who: chip.by, when, reason: chip.reason }) : t('stepByHand.byNoOne', { when, reason: chip.reason })
    return (
      <div className="fw-step-said">
        <p className="fw-step-said-h">
          {shown}.<span className="fw-step-wide"> {facts}.</span>
        </p>
        <p className="fw-step-said-by">
          <span className="fw-step-wide">{chip.hidden ? `${by} · ${t('stepByHand.hidden')}` : by}</span>
          <span className="fw-step-narrow">{facts}</span>
          {undoLink ? <> · {undoLink}</> : null}
        </p>
        {refused}
      </div>
    )
  }
  return (
    <span className="fw-step-chip">
      <Pill tone="neutral" className="fw-step-hand" icon={<Hand size={14} aria-hidden />} title={t('stepByHand.chipHint', { facts: t(chip.facts) })}>
        {shown}
      </Pill>
      {undoLink}
      <span className="fw-step-facts">{facts}</span>
      {refused}
    </span>
  )
}
