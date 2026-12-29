'use client'

import { useId, type ReactNode } from 'react'
import { ArrowLeft, Check, Printer, RotateCcw, Tag, Undo2 } from 'lucide-react'
import { ELSEWHERE_REASONS, elsewhereWords, NOT_GOOD_REASONS } from '@nexus/factory-domain/production/serials/owed'
import { REASON_MAX } from '@nexus/factory-domain/production/serials/rules'
import { Field } from '@nexus/ui/components'
import { FloorButton, PinPad } from '@nexus/ui/floor'
import { Modal, Textarea } from '../../../lib/i18n/ds-parts'
import { formatDayTime } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useStateOf } from '../../../lib/use-state-of'
import type { LabelsOwedRead, OwedLine, OwedWait } from '../../../record-panels/labels-owed/api'
import { reasonHeld } from '../../../record-panels/labels-owed/model'
import { useFloorWindowLabels } from '../../basket/parts'
import type { PinProblem } from '../../tasks/shared/view/TaskParts'
import { sized } from '../../../lib/size'
import './owed-card.css'

/**
 * "2 suits have no label yet" on the phone and the tablet: print them now, or they have one from elsewhere, with a reason and the PIN of
 * whoever may release. It holds nothing: the box is packed on. Nothing to say draws nothing. View only.
 */
export const FLOOR_OWED_NS = 'floor-owed'

/** "It has one from elsewhere": the reason first, then the PIN that signs it. "Not good": the reason prints it again, no PIN. */
export interface OwedSheet {
  readonly act: 'elsewhere' | 'notGood'
  readonly line: OwedLine
  readonly quantity: number
  /** Of garments with a number of their own: the ones whose label is not good. */
  readonly serialIds: readonly string[]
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
  readonly said: { readonly key: 'printed' | 'pdf' | 'again' | 'printer' | 'changed' | 'held' | 'offline' | 'failed' | 'forbidden'; readonly count: number } | null
  /** This card's labels were made as a PDF a moment ago: it did not come, or it can be printed again. */
  readonly file?: { readonly came: boolean; readonly name: string; readonly count: number } | null
  /** "Print without them": a textile part has no fibres. */
  readonly fibresAct?: (line: OwedLine) => ReactNode
  readonly sheet: OwedSheet | null
}

export type OwedCardAction =
  | { readonly type: 'print'; readonly line: OwedLine }
  /** The PDF of labels that were made did not come: it is brought again. */
  | { readonly type: 'file' }
  | { readonly type: 'open'; readonly line: OwedLine; readonly act: OwedSheet['act'] }
  | { readonly type: 'garment'; readonly serialId: string }
  | { readonly type: 'quantity'; readonly quantity: number }
  | { readonly type: 'reason'; readonly reason: string }
  | { readonly type: 'pin'; readonly pin: string }
  | { readonly type: 'close' }
  | { readonly type: 'undo'; readonly noteId: string }
  /** "The label is on and good": one tap, and its undo. */
  | { readonly type: 'look'; readonly line: OwedLine }
  | { readonly type: 'lookBack'; readonly line: OwedLine; readonly at: string }

/** What it is, of an order only for named people without its names: the size is left, and nothing stands before it. */
const nameOf = (line: OwedLine): string => [line.style.name || line.style.code, `${line.colourway.name || line.colourway.code} ${sized(line.size)}`.trim()].filter(Boolean).join(' · ')

export function OwedCard({ model, onAction }: { readonly model: OwedCardModel; readonly onAction: (action: OwedCardAction) => void }) {
  const t = useT('floor-owed')
  const lines = model.read.lines.filter((line) => line.owed > 0 || line.elsewhere.length > 0 || line.toLook > 0 || line.looked.length > 0)
  if (lines.length === 0 && !model.said && (!model.file || model.file.came)) return null
  const held = model.busy ? t('busy') : null
  return (
    <section className="fw-fo-card" aria-label={t('label')}>
      {model.file ? (
        <div role={!model.file.came ? 'alert' : 'status'} className="fw-fo-line">
          <span className="fw-fo-sub">{t(!model.file.came ? 'file.lost' : 'file.made')}</span>
          <FloorButton size={!model.file.came ? 'lg' : 'md'} variant={!model.file.came ? 'primary' : 'secondary'} block icon={<Printer />} heldReason={held} onClick={() => onAction({ type: 'file' })}>
            {t(!model.file.came ? 'file.again' : 'file.once', { count: model.file.count, name: model.file.name })}
          </FloorButton>
        </div>
      ) : null}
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
                {wait ? <Wait wait={wait} size={line.size} /> : null}
                {wait?.label === 'NO_FIBRES' && line.may.print ? (model.fibresAct?.(line) ?? null) : null}
                {line.may.print ? (
                  <FloorButton size="md" variant="primary" block icon={<Printer />} heldReason={held} onClick={() => onAction({ type: 'print', line })}>
                    {t(model.busy === line.workOrderSizeId ? 'printing' : 'print')}
                  </FloorButton>
                ) : null}
                {line.may.elsewhere ? (
                  <FloorButton size="md" variant="secondary" block icon={<Tag />} aria-haspopup="dialog" heldReason={held} onClick={() => onAction({ type: 'open', line, act: 'elsewhere' })}>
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
                {wait && line.owed === 0 ? <Wait wait={wait} size={line.size} /> : null}
                {wait?.label === 'NO_FIBRES' && line.owed === 0 && line.may.print ? (model.fibresAct?.(line) ?? null) : null}
                {line.may.look ? (
                  <FloorButton size="lg" variant="success" block icon={<Check />} heldReason={held} onClick={() => onAction({ type: 'look', line })}>
                    {t('look', { count: line.toLook })}
                  </FloorButton>
                ) : null}
                {line.may.look && line.may.print ? (
                  <FloorButton size="md" variant="secondary" block icon={<RotateCcw className="fw-bk-mirror" />} aria-haspopup="dialog" heldReason={held} onClick={() => onAction({ type: 'open', line, act: 'notGood' })}>
                    {t('notGood')}
                  </FloorButton>
                ) : null}
              </>
            ) : null}
            {line.looked.map((look) => (
              <div key={look.at} className="fw-fo-note">
                <span className="fw-fo-sub">
                  {t('looked', { count: look.quantity })} <bdi>{[look.mine ? t('byYou') : look.by, formatDayTime(look.at, { locale: model.language === 'it' ? 'it' : 'en' })].filter(Boolean).join(', ')}</bdi>
                </span>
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
      <WhySheet sheet={model.sheet} language={model.language} onAction={onAction} />
    </section>
  )
}

function Wait({ wait, size }: { readonly wait: OwedWait; readonly size: string }) {
  const t = useT('floor-owed')
  const parts = new Intl.ListFormat(useLocale(), { type: 'conjunction' }).format((wait.labelWhy?.parts ?? []).map((part) => t(`part.${part}`)))
  return (
    <span role="alert" className="fw-fo-sub">
      {t(`wait.${wait.label}`, { size, parts })}
    </span>
  )
}

function WhySheet({ sheet, language, onAction }: { readonly sheet: OwedSheet | null; readonly language: string; readonly onAction: (action: OwedCardAction) => void }) {
  const t = useT('floor-owed')
  const shared = useT('floor-tasks')
  const labels = useFloorWindowLabels()
  const id = useId()
  const open = sheet !== null
  const [own, setOwn] = useStateOf([open], '')
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  const problem = sheet?.pinProblem ?? null
  const again = sheet?.act === 'notGood'
  const most = again ? (sheet?.line.toLook ?? 0) : (sheet?.line.owed ?? 0)
  const numbers = again && sheet?.line.tracking === 'SERIAL' ? sheet.line.looks : []
  const held = sheet?.busy ? t('busy') : numbers.length > 0 && sheet?.serialIds.length === 0 ? t('whichHeld') : null
  return (
    <Modal open={open} onClose={() => (sheet?.busy ? undefined : onAction({ type: 'close' }))} title={t(sheet?.stage === 'pin' ? 'pinTitle' : again ? 'notGoodTitle' : 'whyTitle')} size="md" sheet className="fw-floor-dialog" labels={labels}>
      {sheet?.stage === 'reason' ? (
        <div className="fw-floor-dialog-body">
          {numbers.length > 1
            ? numbers.map(({ id: serialId, serial }) => (
                <FloorButton key={serialId} size="md" variant="secondary" block aria-pressed={sheet.serialIds.includes(serialId)} icon={sheet.serialIds.includes(serialId) ? <Check /> : <Tag />} onClick={() => onAction({ type: 'garment', serialId })}>
                  <bdi>{serial}</bdi>
                </FloorButton>
              ))
            : null}
          {numbers.length === 0 && most > 1 ? (
            <div className="fw-fo-count" role="group" aria-label={t('howMany')}>
              <FloorButton size="md" variant="secondary" aria-label={t('less')} heldReason={sheet.quantity <= 1 ? t('least') : null} onClick={() => onAction({ type: 'quantity', quantity: sheet.quantity - 1 })}>
                −
              </FloorButton>
              <b aria-live="polite">{t('garments', { count: sheet.quantity })}</b>
              <FloorButton size="md" variant="secondary" aria-label={t('more')} heldReason={sheet.quantity >= most ? t('most', { count: most }) : null} onClick={() => onAction({ type: 'quantity', quantity: sheet.quantity + 1 })}>
                +
              </FloorButton>
            </div>
          ) : null}
          {(again ? NOT_GOOD_REASONS : ELSEWHERE_REASONS).map(({ code, words }) => (
            <FloorButton key={code} size="lg" variant="secondary" block icon={again ? <Printer /> : <Tag />} heldReason={held} onClick={() => onAction({ type: 'reason', reason: words.en })}>
              {words[lang]}
            </FloorButton>
          ))}
          <Field label={t('own')} htmlFor={id}>
            <Textarea id={id} value={own} rows={2} maxLength={REASON_MAX} onChange={(event) => setOwn(event.target.value)} />
          </Field>
          <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={held ?? (reasonHeld(own) ? t('reasonHeld') : null)} onClick={() => onAction({ type: 'reason', reason: own.trim() })}>
            {t(again ? 'printAgain' : 'take')}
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
