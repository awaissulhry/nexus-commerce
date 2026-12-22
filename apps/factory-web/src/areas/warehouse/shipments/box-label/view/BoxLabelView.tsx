'use client'

import type { FormEvent } from 'react'
import { Printer } from 'lucide-react'
import { Banner, Card, Field } from '@nexus/ui/components'
import { Button, Input, Spinner } from '@nexus/ui/primitives'
import { MARK_VALUE_MAX } from '@nexus/factory-domain/shipping/packaging/rules'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { DEPTH_NS, type Words } from '../../queue/shared/depth'
import { allOutdated, pdfHeld, printHeld, saveHeld, shownValue, type BoxLabelActions, type BoxLabelModel } from '../model'
import '../../shipments.css'
import '../box-label.css'

export const BOX_LABEL_NS = 'shipment-box-label'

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
  const boxes = new Intl.ListFormat(locale, { type: 'conjunction' }).format(label.due.map((box) => String(box.number)))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!saveHeld(model)) actions?.onSave?.()
  }
  return (
    <Card padded>
      <form className="fw-sbl-form" onSubmit={submit}>
        <div className="fw-sh-card-head">
          <h2 className="fw-sh-h2">{t('title')}</h2>
        </div>
        <div className="fw-sbl-rows">
          {label.values.map((row) => (
            <Field key={row.rowId} label={row.name}>
              <Input disabled={!label.editable} maxLength={MARK_VALUE_MAX} value={shownValue(model, row.rowId)} placeholder={t('empty')} onChange={(event) => actions?.onType?.(row.rowId, event.target.value)} />
            </Field>
          ))}
        </div>
        <p className="fw-sh-hint">{label.editable ? t('hint') : t('held.left')}</p>
        {label.due.length > 0 && <Banner tone="warning" title={t(allOutdated(model) ? 'due.before' : 'due.other', { count: label.due.length, boxes })} />}
        {model.noPrinter && (
          <Banner
            tone="warning"
            title={t('noPrinter')}
            action={
              <Button size="sm" heldReason={say(pdfHeld(model))} onClick={() => actions?.onPdf?.()}>
                {t('pdf')}
              </Button>
            }
          />
        )}
        {model.problem && <Banner tone="danger" title={depth(model.problem.key, model.problem.params)} />}
        <div className="fw-sbl-foot">
          <span role="status" className="fw-sh-hint">
            {say(model.done)}
          </span>
          {label.due.length > 0 && (
            <Button heldReason={say(printHeld(model))} onClick={() => actions?.onPrint?.()}>
              {model.busy === 'print' ? <Spinner size={14} /> : <Printer size={14} aria-hidden />} {t(allOutdated(model) ? 'printAgain' : 'print')}
            </Button>
          )}
          <Button type="submit" variant="primary" heldReason={say(saveHeld(model))}>
            {model.busy === 'save' && <Spinner size={14} />} {t('save')}
          </Button>
        </div>
      </form>
    </Card>
  )
}
