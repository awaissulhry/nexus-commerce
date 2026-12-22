'use client'

import { useEffect, useId, useState } from 'react'
import { ArrowLeft, Check, Printer, Tag, Undo2 } from 'lucide-react'
import { ELSEWHERE_REASONS, elsewhereWords } from '@nexus/factory-domain/production/serials/owed'
import { REASON_MAX } from '@nexus/factory-domain/production/serials/rules'
import { Field } from '@nexus/ui/components'
import { FloorButton, PinPad } from '@nexus/ui/floor'
import { Modal, Textarea } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import type { LabelsOwedRead, OwedLine, OwedWait } from '../../../record-panels/labels-owed/api'
import { reasonHeld } from '../../../record-panels/labels-owed/model'
import { useFloorWindowLabels } from '../../basket/parts'
import type { PinProblem } from '../../tasks/shared/view/TaskParts'
import './owed-card.css'

/**
 * "2 suits have no label yet" on the phone and the tablet: print them now, or they have one from elsewhere, with a reason and the PIN of
 * whoever may release. It holds nothing: the box is packed on. Nothing to say draws nothing. View only.
 */
export const FLOOR_OWED_NS = 'floor-owed'

/** "It has one from elsewhere": the reason first, then the PIN that signs it. */
export interface OwedSheet {
  readonly line: OwedLine
  readonly quantity: number
  readonly stage: 'reason' | 'pin'
  readonly busy: boolean
  readonly pinProblem: PinProblem
}

export interface OwedCardModel {
  readonly read: LabelsOwedRead
  readonly language: string
  /** The line whose labels are printed now. */
  readonly busy: string | null
  readonly waits: readonly OwedWait[]
  readonly said: { readonly key: 'printed' | 'printer' | 'changed' | 'held' | 'offline' | 'failed' | 'forbidden'; readonly count: number } | null
  readonly sheet: OwedSheet | null
}

export type OwedCardAction =
  | { readonly type: 'print'; readonly line: OwedLine }
  | { readonly type: 'open'; readonly line: OwedLine }
  | { readonly type: 'quantity'; readonly quantity: number }
  | { readonly type: 'reason'; readonly reason: string }
  | { readonly type: 'pin'; readonly pin: string }
  | { readonly type: 'close' }
  | { readonly type: 'undo'; readonly noteId: string }
  /** "The label is on and good": one tap, and its undo. */
  | { readonly type: 'look'; readonly line: OwedLine }
  | { readonly type: 'lookBack'; readonly line: OwedLine; readonly at: string }

const nameOf = (line: OwedLine): string => `${line.style.name || line.style.code} · ${line.colourway.name || line.colourway.code} ${line.size}`

export function OwedCard({ model, onAction }: { readonly model: OwedCardModel; readonly onAction: (action: OwedCardAction) => void }) {
  const t = useT(FLOOR_OWED_NS)
  const lines = model.read.lines.filter((line) => line.owed > 0 || line.elsewhere.length > 0 || line.toLook > 0 || line.looked.length > 0)
  if (lines.length === 0 && !model.said) return null
  const held = model.busy ? t('busy') : null
  return (
    <section className="fw-fo-card" aria-label={t('label')}>
      {lines.map((line) => {
        const wait = model.waits.find((one) => one.workOrderSizeId === line.workOrderSizeId)
        return (
          <div key={line.workOrderSizeId} className="fw-fo-line">
            {line.owed > 0 ? (
              <>
                <b className="fw-fo-title">
                  <Tag aria-hidden="true" /> {t('owed', { count: line.owed })}
                </b>
                <span className="fw-fo-sub">
                  <bdi>{nameOf(line)}</bdi>
                </span>
                {line.printerFailed ? <span className="fw-fo-sub">{t('printerFailed', { count: line.owed })}</span> : null}
                {wait ? (
                  <span role="alert" className="fw-fo-sub">
                    {t(`wait.${wait.label}`, { size: line.size })}
                  </span>
                ) : null}
                {line.may.print ? (
                  <FloorButton size="md" variant="primary" block icon={<Printer />} heldReason={held} onClick={() => onAction({ type: 'print', line })}>
                    {t(model.busy === line.workOrderSizeId ? 'printing' : 'print')}
                  </FloorButton>
                ) : null}
                {line.may.elsewhere ? (
                  <FloorButton size="md" variant="secondary" block icon={<Tag />} aria-haspopup="dialog" heldReason={held} onClick={() => onAction({ type: 'open', line })}>
                    {t('elsewhere', { count: line.owed })}
                  </FloorButton>
                ) : null}
                {!line.may.print && !line.may.elsewhere ? <span className="fw-fo-sub">{t('ask')}</span> : null}
              </>
            ) : null}
            {line.toLook > 0 ? (
              <>
                <b className="fw-fo-title">
                  <Tag aria-hidden="true" /> {t('toLook', { count: line.toLook })}
                </b>
                {line.owed > 0 ? null : (
                  <span className="fw-fo-sub">
                    <bdi>{nameOf(line)}</bdi>
                  </span>
                )}
                {line.may.look ? (
                  <FloorButton size="lg" variant="success" block icon={<Check />} heldReason={held} onClick={() => onAction({ type: 'look', line })}>
                    {t('look', { count: line.toLook })}
                  </FloorButton>
                ) : null}
              </>
            ) : null}
            {line.looked.map((look) => (
              <div key={look.at} className="fw-fo-note">
                <span className="fw-fo-sub">{t('looked', { count: look.quantity })}</span>
                {line.may.look ? (
                  <FloorButton size="md" variant="secondary" icon={<Undo2 className="fw-bk-mirror" />} heldReason={held} onClick={() => onAction({ type: 'lookBack', line, at: look.at })}>
                    {t('undo')}
                  </FloorButton>
                ) : null}
              </div>
            ))}
            {line.elsewhere.map((note) => (
              <div key={note.id} className="fw-fo-note">
                <span className="fw-fo-sub">{t('from', { count: note.quantity, reason: elsewhereWords(note.reason, model.language) })}</span>
                {line.may.elsewhere ? (
                  <FloorButton size="md" variant="secondary" icon={<Undo2 className="fw-bk-mirror" />} heldReason={held} onClick={() => onAction({ type: 'undo', noteId: note.id })}>
                    {t('undo')}
                  </FloorButton>
                ) : null}
              </div>
            ))}
          </div>
        )
      })}
      {model.said ? (
        <p role="status" className="fw-fo-sub">
          {t(`said.${model.said.key}`, { count: model.said.count })}
        </p>
      ) : null}
      <ElsewhereSheet sheet={model.sheet} language={model.language} onAction={onAction} />
    </section>
  )
}

function ElsewhereSheet({ sheet, language, onAction }: { readonly sheet: OwedSheet | null; readonly language: string; readonly onAction: (action: OwedCardAction) => void }) {
  const t = useT(FLOOR_OWED_NS)
  const shared = useT('floor-tasks')
  const labels = useFloorWindowLabels()
  const id = useId()
  const [own, setOwn] = useState('')
  const open = sheet !== null
  useEffect(() => {
    if (open) setOwn('')
  }, [open])
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  const problem = sheet?.pinProblem ?? null
  return (
    <Modal open={open} onClose={() => (sheet?.busy ? undefined : onAction({ type: 'close' }))} title={t(sheet?.stage === 'pin' ? 'pinTitle' : 'whyTitle')} size="md" sheet className="fw-floor-dialog" labels={labels}>
      {sheet?.stage === 'reason' ? (
        <div className="fw-floor-dialog-body">
          {sheet.line.owed > 1 ? (
            <div className="fw-fo-count" role="group" aria-label={t('howMany')}>
              <FloorButton size="md" variant="secondary" aria-label={t('less')} heldReason={sheet.quantity <= 1 ? t('least') : null} onClick={() => onAction({ type: 'quantity', quantity: sheet.quantity - 1 })}>
                −
              </FloorButton>
              <b aria-live="polite">{t('garments', { count: sheet.quantity })}</b>
              <FloorButton size="md" variant="secondary" aria-label={t('more')} heldReason={sheet.quantity >= sheet.line.owed ? t('most', { count: sheet.line.owed }) : null} onClick={() => onAction({ type: 'quantity', quantity: sheet.quantity + 1 })}>
                +
              </FloorButton>
            </div>
          ) : null}
          {ELSEWHERE_REASONS.map(({ code, words }) => (
            <FloorButton key={code} size="lg" variant="secondary" block icon={<Tag />} heldReason={sheet.busy ? t('busy') : null} onClick={() => onAction({ type: 'reason', reason: words.en })}>
              {words[lang]}
            </FloorButton>
          ))}
          <Field label={t('own')} htmlFor={id}>
            <Textarea id={id} value={own} rows={2} maxLength={REASON_MAX} onChange={(event) => setOwn(event.target.value)} />
          </Field>
          <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={sheet.busy ? t('busy') : reasonHeld(own) ? t('reasonHeld') : null} onClick={() => onAction({ type: 'reason', reason: own.trim() })}>
            {t('take')}
          </FloorButton>
        </div>
      ) : sheet?.stage === 'pin' ? (
        <div className="fw-floor-dialog-body">
          <p className="fw-floor-dialog-line">{t('pinMeaning', { count: sheet.quantity })}</p>
          <PinPad
            label={shared('pin.label')}
            enteredLabel={(entered, total) => shared('pin.entered', { entered, total })}
            clearLabel={shared('pin.clear')}
            backLabel={shared('pin.back')}
            busy={sheet.busy}
            locked={problem === 'locked' || problem === 'offline'}
            message={problem ? shared(`pin.problem.${problem}`) : sheet.busy ? shared('pin.busy') : undefined}
            messageTone={problem === 'wrong' || problem === 'locked' ? 'danger' : problem ? 'warning' : 'info'}
            onSubmit={(pin) => onAction({ type: 'pin', pin })}
            autoFocus
          />
          <FloorButton size="lg" variant="secondary" icon={<ArrowLeft className="fw-bk-mirror" />} heldReason={sheet.busy ? shared('pin.busy') : null} onClick={() => onAction({ type: 'close' })}>
            {t('cancel')}
          </FloorButton>
        </div>
      ) : null}
    </Modal>
  )
}
