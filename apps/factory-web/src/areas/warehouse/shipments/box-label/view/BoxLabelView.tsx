'use client'

import type { FormEvent } from 'react'
import { Printer } from 'lucide-react'
import { Banner, Card, Field } from '@nexus/ui/components'
import { Button, Input, Spinner } from '@nexus/ui/primitives'
import { MARK_VALUE_MAX } from '@nexus/factory-domain/shipping/packaging/rules'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { useKeptFocus } from '../../../box-labels/use-kept-focus'
import { DEPTH_NS, type Words } from '../../queue/shared/depth'
import { againOf, allOutdated, dueKind, nothingToPrint, pdfHeld, printHeld, saveHeld, shownValue, type BoxLabelActions, type BoxLabelModel } from '../model'
import '../../shipments.css'
import '../box-label.css'

export const BOX_LABEL_NS = 'shipment-box-label'
const TITLE_ID = 'fw-sbl-title'
const SAVE_ID = 'fw-sbl-save'
const PRINT_ID = 'fw-sbl-print'
const PDF_ID = 'fw-sbl-pdf'
const DONE_ID = 'fw-sbl-done'

/** The rows could not be read: said, with Try again (never a panel that is silently missing). */
export function BoxLabelUnread({ why, onRead }: { why: Words; onRead?: () => void }) {
  const t = useT(BOX_LABEL_NS)
  return (
    <Card padded>
      <div className="fw-sbl-form">
        <div className="fw-sh-card-head">
          <h2 className="fw-sh-h2">{t('title')}</h2>
        </div>
        <Unread why={why} {...(onRead ? { onRead } : {})} />
      </div>
    </Card>
  )
}

function Unread({ why, onRead }: { why: Words; onRead?: () => void }) {
  const t = useT(BOX_LABEL_NS)
  const depth = useT(DEPTH_NS)
  return (
    <Banner
      tone="danger"
      title={t('unread')}
      action={
        <Button size="sm" onClick={() => onRead?.()}>
          {t('again')}
        </Button>
      }
    >
      {depth(why.key, why.params)}
    </Banner>
  )
}

/**
 * A shipment's "Box label" (preview.html 3b): one box of text per row of its label that is typed on each shipment; empty = left off the
 * label. When closed boxes' labels no longer say what is kept here, it says which and offers Print again.
 */
export function BoxLabelView({ model, actions }: { model: BoxLabelModel; actions?: BoxLabelActions }) {
  const t = useT(BOX_LABEL_NS)
  const depth = useT(DEPTH_NS)
  const locale = useLocale()
  const say = (value: Words | null): string | null => (value ? t(value.key, value.params) : null)
  const { label } = model
  const listed = (numbers: readonly number[]): string => new Intl.ListFormat(locale, { type: 'conjunction' }).format(numbers.map(String))
  const boxes = listed(label.due.map((box) => box.number))
  const nothing = nothingToPrint(model)
  const again = label.due.length === 0 ? againOf(model) : []
  // A printed label takes its button away: the focus goes to the message, or without one to the panel's title.
  const kept = useKeptFocus([PRINT_ID, DONE_ID, TITLE_ID])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!saveHeld(model)) actions?.onSave?.()
  }
  return (
    <Card padded>
      <form className="fw-sbl-form" onSubmit={submit} {...kept}>
        <div className="fw-sh-card-head">
          <h2 id={TITLE_ID} tabIndex={-1} className="fw-sh-h2">{t('title')}</h2>
        </div>
        {model.unread && <Unread why={model.unread} {...(actions?.onRead ? { onRead: actions.onRead } : {})} />}
        {label.values.length > 0 && (
        <div className="fw-sbl-rows">
          {label.values.map((row) => (
            <Field key={row.rowId} label={row.name}>
              <Input disabled={!label.editable} maxLength={MARK_VALUE_MAX} value={shownValue(model, row.rowId)} placeholder={t('empty')} onChange={(event) => actions?.onType?.(row.rowId, event.target.value)} />
            </Field>
          ))}
        </div>
        )}
        {label.values.length > 0 && <p className="fw-sh-hint">{label.editable ? t('hint') : t('held.left')}</p>}
        {label.due.length > 0 && <Banner tone={dueKind(model) === 'draft' ? 'info' : dueKind(model) === 'before' ? 'danger' : 'warning'} title={t(`due.${dueKind(model)}`, { count: label.due.length, boxes })} />}
        {nothing && <p className="fw-sh-hint">{t(`nothing.${nothing.key}`, { count: nothing.boxes.length, boxes: listed(nothing.boxes) })}</p>}
        {again.length > 1 && (
          <div className="fw-sbl-again" role="group" aria-label={t('onlyOne')}>
            <span className="fw-sh-hint">{t('onlyOne')}</span>
            {again.map((box) => (
              <Button key={box.parcelId} size="sm" variant="quiet" heldReason={say(printHeld(model))} onClick={() => actions?.onPrintAgain?.([box.parcelId])} aria-label={t('printOneAgain', { box: box.number })}>
                <Printer size={14} aria-hidden /> {t('box', { box: box.number })}
              </Button>
            ))}
          </div>
        )}
        {model.noPrinter && (
          <Banner
            tone="warning"
            title={t('noPrinter')}
            action={
              <Button id={PDF_ID} size="sm" heldReason={say(pdfHeld(model))} onClick={() => actions?.onPdf?.()}>
                {t('pdf')}
              </Button>
            }
          />
        )}
        {model.problem && <Banner tone="danger" title={depth(model.problem.key, model.problem.params)} />}
        <div className="fw-sbl-foot">
          <span role="status" id={model.done ? DONE_ID : undefined} tabIndex={-1} className="fw-sh-hint">
            {say(model.done)}
          </span>
          {label.due.length > 0 && (
            <Button id={PRINT_ID} heldReason={say(printHeld(model))} onClick={() => actions?.onPrint?.()}>
              {model.busy === 'print' ? <Spinner size={14} /> : <Printer size={14} aria-hidden />} {t(allOutdated(model) ? 'printAgain' : 'print')}
            </Button>
          )}
          {again.length > 0 && (
            <Button id={PRINT_ID} heldReason={say(printHeld(model))} onClick={() => actions?.onPrintAgain?.(again.map((box) => box.parcelId))}>
              {model.busy === 'print' ? <Spinner size={14} /> : <Printer size={14} aria-hidden />} {t(again.length === 1 ? 'printAgain' : 'printAllAgain', { count: again.length })}
            </Button>
          )}
          {label.values.length > 0 && (
          <Button id={SAVE_ID} type="submit" variant="primary" heldReason={say(saveHeld(model))}>
            {model.busy === 'save' && <Spinner size={14} />} {t('save')}
          </Button>
          )}
        </div>
      </form>
    </Card>
  )
}
