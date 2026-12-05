'use client'

import { useEffect, useRef } from 'react'
import { Check, Plus } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Select, Spinner } from '@nexus/ui/primitives'
import { Modal } from '../../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../../lib/i18n/provider'
import { modelChoiceOf, modelValueOf, useLinesWords } from '../../../../../../lib/order-lines'
import { activeColourwaysOf, colourwayOf, materialsOf, type AddLineRequest, type AddLineState } from '../../add-line'
import { useFlowWords } from '../../flow-words'

/** owr-s2-addline: the window's acts, door-neutral (the confirmed order's LinesTab maps F2b's onto them; the Draft / Sent page its own). */
export interface AddLineDialogActions {
  readonly onClose?: () => void
  /** The Model select's value (lib/order-lines `modelValueOf`; '' = not chosen). */
  readonly onPick?: (model: string) => void
  readonly onField?: (field: 'leatherId' | 'colourwayId' | 'pieces' | 'sizes', value: string) => void
  readonly onAdd?: () => void
}

/**
 * owr-s2-f2b (finish audit OFFICE-ORDERS row 6; prototype oplus.js:112-118 `laddModal`) — "Add a line": The model (Your designs · The
 * factory's range), Material ("Not decided yet" + the model's leathers; "—" when it has none) | Pieces, "Sizes — they can come later";
 * the app's one extra: Colour, only when the model has several. On a confirmed order "Add the line" lands ONE new row in the table
 * (Review and save writes it). Draws its props; fetches nothing (the containers read: use-lines-draft.ts, draft/use-request-add-line.ts).
 *
 * owr-s2-addline (plan-S2-addline; P core.js:705 `sheetAddLine`): ONE window for both hosts, its props neutral — `subtitle` (P's
 * "number · subject"), `held` and `refused` in words, `request` (null: the confirmed order, as before). A Draft / Sent order (`request`)
 * adds P's "A new design" ("New: <kind>") and "As in my message"; Material for a new design is the request's materials, "—" as in the
 * message; Colour is optional there (the Confirm window asks it). Left out, named: P's 72 px picture, its preset model and "— or: made to
 * measure".
 */
export function AddLineDialog({ subtitle, state, held, refused, request = null, actions }: { subtitle: string; state: AddLineState; held: string | null; refused: string | null; request?: AddLineRequest | null; actions?: AddLineDialogActions }) {
  const t = useT('orders')
  const f = useFlowWords()
  const lines = useLinesWords()
  const styles = state.styles ?? []
  const own = styles.filter((style) => style.brand != null)
  const range = styles.filter((style) => style.brand == null)
  const choice = modelChoiceOf(state.model)
  const colours = choice?.kind === 'STYLE' ? activeColourwaysOf(state.style) : []
  const leathers = materialsOf(state, request)
  const reading = state.styles === null
  // owr-s2-waits2 (look L-2; P: the window opens on The model): opened by a link (`&add=1`) the list is still read and its select held,
  // so the window's first focus fell on Close — once the list is read, The model takes the focus unless the person is already in a field.
  const modelRef = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (reading) return
    const now = typeof document === 'undefined' ? null : document.activeElement
    if (!(now instanceof HTMLInputElement || now instanceof HTMLSelectElement || now instanceof HTMLTextAreaElement)) modelRef.current?.focus()
  }, [reading])
  const field = (name: 'leatherId' | 'colourwayId' | 'pieces' | 'sizes') => (value: string) => actions?.onField?.(name, value)
  const styleOption = (style: { id: string; code: string; name: string }) => (
    <option key={style.id} value={modelValueOf({ kind: 'STYLE', styleId: style.id })}>
      {style.code} · {style.name}
    </option>
  )
  return (
    <Modal
      open
      onClose={() => actions?.onClose?.()}
      icon={Plus}
      tone="orange"
      title={f('lm.lines.add')}
      subtitle={subtitle}
      size="md"
      footer={
        <>
          <span className="grow" />
          <Button size="sm" onClick={() => actions?.onClose?.()}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onAdd?.()}>
            <Check size={14} aria-hidden /> {f('lm.addLine.go')}
          </Button>
        </>
      }
    >
      <div className="fw-so-dialog">
        {refused ? <Banner tone="danger" title={refused} /> : null}
        <Field label={f('lm.addLine.model')}>
          <Select ref={modelRef} value={state.model} disabled={reading} autoFocus onChange={(event) => actions?.onPick?.(event.target.value)}>
            <option value="">{reading ? f('lm.addLine.reading') : lines.t('model.choose')}</option>
            {own.length > 0 ? <optgroup label={lines.t('model.group.own')}>{own.map(styleOption)}</optgroup> : null}
            {range.length > 0 ? <optgroup label={lines.t('model.group.range')}>{range.map(styleOption)}</optgroup> : null}
            {/* owr-s2-addline (P oplus.js:46 modelOptions): "A new design" — "New: <kind>" — then the option "As in my message". */}
            {request && request.kinds.length > 0 ? (
              <optgroup label={lines.t('model.group.new')}>
                {request.kinds.map((kind) => (
                  <option key={kind.code} value={modelValueOf({ kind: 'NEW', garmentType: kind.code })}>
                    {lines.t('model.new', { kind: kind.words })}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {request ? <option value={modelValueOf({ kind: 'TEXT' })}>{lines.t('model.text')}</option> : null}
          </Select>
        </Field>
        {choice?.kind === 'STYLE' && (!state.style || state.leathers === null) && !refused ? (
          <p className="fw-so-hint" role="status">
            <Spinner size={12} /> {t('editor.styleReading')}
          </p>
        ) : null}
        {colours.length > 1 ? (
          <Field label={f('lm.addLine.colour')}>
            <Select value={colourwayOf(state) ?? ''} onChange={(event) => field('colourwayId')(event.target.value)}>
              {/* owr-s2-addline: on a request the colour is optional ("Not decided yet": the Confirm window asks it). */}
              <option value="">{request ? lines.t('material.open') : f('lm.addLine.colourChoose')}</option>
              {colours.map((colourway) => (
                <option key={colourway.id} value={colourway.id}>
                  {colourway.code} · {colourway.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {/* owr-s2-waits2 (look L-1; P q-portal.css:103 `.mgrid2.laddg`): Material wide, Pieces 140 px — one row on the phone too. */}
        <div className="fw-so-two is-addline">
          <Field label={f('lm.addLine.material')}>
            {leathers.length > 0 ? (
              <Select value={state.leatherId} onChange={(event) => field('leatherId')(event.target.value)}>
                <option value="">{lines.t('material.open')}</option>
                {leathers.map((leather) => (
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
        {/* owr-s2-waits2 (look L-1; P oplus.js:117): the field's own placeholder only — no hint line under it. */}
        <Field label={f('lm.addLine.sizes')}>
          <Input value={state.sizes} placeholder={f('lm.addLine.sizesPh')} maxLength={120} onChange={(event) => field('sizes')(event.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}
