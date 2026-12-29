'use client'

import { Printer } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Input } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { AgainReason } from '../../../sales/orders/record/print/api'
import { AGAIN_REASON_KEYS, NOTE_MAX } from '../../../sales/orders/record/print/model'
import { NOW_NS } from '../model'
import { Pane } from './Pane'

/** "Print again…" in the panel: the cards of the ticked baskets, the design pages of what they are, why, and the one button. */
export interface PrintPaneModel {
  /** none: nothing of these baskets was printed yet. */
  readonly state: 'reading' | 'failed' | 'none' | 'ready'
  readonly cards: number
  readonly pages: number
  readonly withCards: boolean
  readonly withPages: boolean
  readonly reason: AgainReason | null
  readonly note: string
  /** Why the button waits. */
  readonly held: string | null
  readonly busy: boolean
  readonly problem: string | null
}

export interface PrintPaneActions {
  readonly onCards: (on: boolean) => void
  readonly onPages: (on: boolean) => void
  readonly onReason: (reason: AgainReason) => void
  readonly onNote: (note: string) => void
  readonly onPrint: () => void
}

export function PrintPane({ model, actions }: { readonly model: PrintPaneModel; readonly actions: PrintPaneActions }) {
  const t = useT(NOW_NS)
  const p = useT('print-start')
  if (model.state === 'reading') return <p className="fw-pn-muted">{t('print.reading')}</p>
  if (model.state === 'failed') return <Banner tone="danger" title={model.problem ?? t('read.failed')} />
  if (model.state === 'none') return <p className="fw-pn-muted">{t('print.none')}</p>
  return (
    <Pane>
      <div className="fw-pn-choices">
        <label className="fw-pn-choice">
          <span className="fw-pn-what">
            <b>{t('print.cards', { count: model.cards })}</b>
            <span className="fw-pn-muted">{t('print.sameCode')}</span>
          </span>
          <Checkbox checked={model.withCards} onChange={(event) => actions.onCards(event.target.checked)} />
        </label>
        {model.pages > 0 ? (
          <label className="fw-pn-choice">
            <span className="fw-pn-what">
              <b>{t('print.pages', { count: model.pages })}</b>
              <span className="fw-pn-muted">{t('print.sameCode')}</span>
            </span>
            <Checkbox checked={model.withPages} onChange={(event) => actions.onPages(event.target.checked)} />
          </label>
        ) : null}
      </div>
      <div role="group" aria-label={t('why.label')}>
        <h4>{t('why.label')}</h4>
        <div className="fw-pn-chips">
          {AGAIN_REASON_KEYS.map(({ reason, key }) => (
            <FilterChip key={reason} pressed={model.reason === reason} onClick={() => actions.onReason(reason)}>
              {p(key)}
            </FilterChip>
          ))}
        </div>
      </div>
      {model.reason === 'SMALL_CHANGE' ? (
        <Field label={p('again.note')}>
          <Input value={model.note} maxLength={NOTE_MAX} placeholder={p('again.notePlaceholder')} onChange={(event) => actions.onNote(event.target.value)} />
        </Field>
      ) : null}
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
      <div className="fw-pn-foot">
        <Button variant="primary" heldReason={model.held} disabled={model.busy} onClick={actions.onPrint}>
          <Printer size={14} aria-hidden /> {t('print.act')}
        </Button>
      </div>
    </Pane>
  )
}
