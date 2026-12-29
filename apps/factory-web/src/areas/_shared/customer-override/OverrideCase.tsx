'use client'

import { questionIn } from '@nexus/factory-domain/approvals-out/own-questions'
import { useState } from 'react'
import { Gavel, Undo2 } from 'lucide-react'
import { KIND_RULES } from '@nexus/factory-domain/approvals-out/kinds'
import { Card } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import type { OverrideRequest } from './api'
import { DecideDialog, ReverseDialog, type Dialog } from './CustomerOverride'
import { overrideHeld, NS, type DecideDraft, type Phrase } from './model'
import { TakeBackYesWindow, type OutlookRead } from './TakeBackYes'
import './customer-override.css'

/**
 * F-PR-16 (the browser walk) — "Decide for <customer>…" and "Reverse…" as a case of the design review: the act's button and THE
 * dialog the part opens (F-PR-09), with a made-up request. The button opens it, Esc or Cancel closes it and the focus goes back to
 * the button; the draft changes as typed. Nothing is sent from here (the step-up and the API stay with the live part).
 */
export interface OverrideCaseModel {
  readonly request: OverrideRequest
  readonly customer: string
  /** The dialog as it opens (and whether it is open at first). */
  readonly dialog: Dialog
  readonly open: boolean
}

export function OverrideCase({ model }: { model: OverrideCaseModel }) {
  return (
    <WithMessages namespaces={[NS, 'ds-words']}>
      <CaseState model={model} />
    </WithMessages>
  )
}

function CaseState({ model }: { model: OverrideCaseModel }) {
  const t = useT(NS)
  const locale = useLocale()
  const [open, setOpen] = useState(model.open)
  const [dialog, setDialog] = useState<Dialog>(model.dialog)
  const close = () => setOpen(false)
  const held = overrideHeld(model.request, dialog.act, { can: true, offline: false, busy: false, locale })
  return (
    // Where the part is mounted (a round's Approval tab, a gate, a new date): the request it acts on, then the act.
    <Card padded>
      <p className="fw-cov-text">{`${KIND_RULES[model.request.kind].name[locale]} · ${model.request.record.words[locale]}`}</p>
      {model.request.question ? <p className="fw-cov-hint">{questionIn(model.request.question, locale)}</p> : model.request.moneyHeld ? <p className="fw-cov-hint">{t('moneyHeld')}</p> : null}
      <Button size="sm" heldReason={held ? t(held.key, held.params) : null} onClick={() => setOpen(true)}>
        {dialog.act === 'decide' ? <Gavel size={13} aria-hidden /> : <Undo2 size={13} aria-hidden />} {dialog.act === 'decide' ? t('act.decide', { customer: model.customer }) : t('act.reverse')}
      </Button>
      {open && dialog.act === 'decide' && (
        <DecideDialog
          request={model.request}
          customer={model.customer}
          dialog={dialog}
          busy={false}
          onDraft={(patch: Partial<DecideDraft>) => setDialog((current) => (current.act === 'decide' ? { ...current, draft: { ...current.draft, ...patch } } : current))}
          onSend={() => undefined}
          onClose={close}
        />
      )}
      {open && dialog.act === 'reverse' && (
        <ReverseDialog
          request={model.request}
          customer={model.customer}
          dialog={dialog}
          busy={false}
          onReason={(reason) => setDialog((current) => (current.act === 'reverse' ? { ...current, reason } : current))}
          onSend={() => undefined}
          onClose={close}
        />
      )}
    </Card>
  )
}

/** "Take back…" beside a customer's yes to the design of an order, and its window; a yes that was taken back has "Undo". */
export interface TakeBackCaseModel {
  readonly request: OverrideRequest
  readonly customer: string
  readonly outlook: OutlookRead
  readonly reason: string
  readonly problem?: Phrase
  readonly open: boolean
}

export function TakeBackCase({ model }: { readonly model: TakeBackCaseModel }) {
  return (
    <WithMessages namespaces={[NS, 'ds-words']}>
      <TakeBackState model={model} />
    </WithMessages>
  )
}

function TakeBackState({ model }: { readonly model: TakeBackCaseModel }) {
  const t = useT(NS)
  const [open, setOpen] = useState(model.open)
  const [reason, setReason] = useState(model.reason)
  return (
    <span className="fw-cov-row">
      <Button size="sm" variant="secondary" onClick={() => setOpen(!model.request.may.undoReverse)}>
        <Undo2 size={13} aria-hidden /> {t(model.request.may.undoReverse ? 'takeBack.undo' : 'takeBack.act')}
      </Button>
      {open && (
        <TakeBackYesWindow
          request={model.request}
          customer={model.customer}
          outlook={model.outlook}
          reason={reason}
          problem={model.problem ?? null}
          reasonProblem={null}
          busy={false}
          onReason={setReason}
          onRetry={() => undefined}
          onSend={() => setOpen(false)}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  )
}
