'use client'

import { Plus } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Select, Spinner } from '@nexus/ui/primitives'
import { Modal } from '../../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../../lib/i18n/provider'
import { useLinesWords } from '../../../../../../lib/order-lines'
import { customerNameOf } from '../../../../../../lib/order-cells/customer-name'
import type { Order } from '../../../api'
import { activeColourwaysOf, addLineHeldOf, colourwayOf, type AddLineState } from '../../add-line'
import { haveLinesOf, type LinesDraft } from '../../lines-draft'
import type { LinesTabActions } from '../../lines-tab-model'
import { useFlowWords } from '../../flow-words'

/**
 * owr-s2-f2b (finish audit OFFICE-ORDERS row 6; prototype oplus.js:112-118 `laddModal`) — "Add a line": The model (Your designs · The
 * factory's range), Material ("Not decided yet" + the model's leathers; "—" when it has none) | Pieces, "Sizes — they can come later";
 * the app's one extra: Colour, only when the model has several. "Add the line" lands ONE new row in the table (Review and save writes
 * it). Left out, named: "A new design: New: <kind>", "As in my message" and "made to measure" (no app write makes such a confirmed
 * line). Draws its props; fetches nothing (the container reads: use-lines-draft.ts).
 */
export function AddLineDialog({ order, draft, state, seesPrices, actions }: { order: Order; draft: LinesDraft; state: AddLineState; seesPrices: boolean; actions?: LinesTabActions }) {
  const t = useT('orders')
  const f = useFlowWords()
  const lines = useLinesWords()
  const customer = order.party ? customerNameOf(order.party) : ''
  const held = addLineHeldOf(state, { have: haveLinesOf(order, draft), seesPrices, customer })
  const styles = state.styles ?? []
  const own = styles.filter((style) => style.brand != null)
  const range = styles.filter((style) => style.brand == null)
  const colours = activeColourwaysOf(state.style)
  const reading = state.styles === null
  const field = (name: 'leatherId' | 'colourwayId' | 'pieces' | 'sizes') => (value: string) => actions?.onAddLineField?.(name, value)
  return (
    <Modal
      open
      onClose={() => actions?.onAddLineClose?.()}
      icon={Plus}
      tone="orange"
      title={f('lm.lines.add')}
      subtitle={customer ? `${order.number} · ${customer}` : order.number}
      size="md"
      footer={
        <>
          <span className="grow" />
          <Button size="sm" onClick={() => actions?.onAddLineClose?.()}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={held ? f(held.key, held.params) : null} onClick={() => actions?.onAddLineAdd?.()}>
            <Plus size={14} aria-hidden /> {f('lm.addLine.go')}
          </Button>
        </>
      }
    >
      <div className="fw-so-dialog">
        {state.problem ? <Banner tone="danger" title={t(state.problem.key, state.problem.params)} /> : null}
        <Field label={f('lm.addLine.model')}>
          <Select value={state.styleId ?? ''} disabled={reading} autoFocus onChange={(event) => actions?.onAddLinePick?.(event.target.value || null)}>
            <option value="">{reading ? f('lm.addLine.reading') : lines.t('model.choose')}</option>
            {own.length > 0 ? (
              <optgroup label={lines.t('model.group.own')}>
                {own.map((style) => (
                  <option key={style.id} value={style.id}>
                    {style.code} · {style.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {range.length > 0 ? (
              <optgroup label={lines.t('model.group.range')}>
                {range.map((style) => (
                  <option key={style.id} value={style.id}>
                    {style.code} · {style.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </Select>
        </Field>
        {state.styleId && (!state.style || state.leathers === null) && !state.problem ? (
          <p className="fw-so-hint" role="status">
            <Spinner size={12} /> {t('editor.styleReading')}
          </p>
        ) : null}
        {colours.length > 1 ? (
          <Field label={f('lm.addLine.colour')}>
            <Select value={colourwayOf(state) ?? ''} onChange={(event) => field('colourwayId')(event.target.value)}>
              <option value="">{f('lm.addLine.colourChoose')}</option>
              {colours.map((colourway) => (
                <option key={colourway.id} value={colourway.id}>
                  {colourway.code} · {colourway.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <div className="fw-so-two">
          <Field label={f('lm.addLine.material')}>
            {state.leathers && state.leathers.length > 0 ? (
              <Select value={state.leatherId} onChange={(event) => field('leatherId')(event.target.value)}>
                <option value="">{lines.t('material.open')}</option>
                {state.leathers.map((leather) => (
                  <option key={leather.valueId} value={leather.valueId}>
                    {leather.name}
                  </option>
                ))}
              </Select>
            ) : (
              <Input value="—" readOnly disabled />
            )}
          </Field>
          <Field label={f('lm.addLine.pieces')}>
            <Input value={state.pieces} inputMode="numeric" maxLength={12} onChange={(event) => field('pieces')(event.target.value)} />
          </Field>
        </div>
        <Field label={f('lm.addLine.sizes')} hint={f('lm.addLine.sizesHint')}>
          <Input value={state.sizes} placeholder={f('lm.addLine.sizesPh')} maxLength={120} onChange={(event) => field('sizes')(event.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}
