'use client'

import { useId } from 'react'
import { Check, Shirt } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { FilterChip, Input } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { NEW_DESIGN_KINDS, NEW_DESIGN_NAME_MAX, type NewDesignKind } from '../model'

/**
 * owr-s4-6b (P8; prototype `prod.js:153-158` productModal 'pnew', the customer's side) — "A new design": ONE centred window (THE window
 * frame, lib/window-shell; a sheet on a phone): a pink shirt tile, "A new design", "The factory makes a product of
 * it. You can then order it."; "Its name" (60 characters, "For example: Race suit 2027, blue"), "Type" as six chips (Race suit ·
 * Jacket · Gloves · Hoodie · T-shirt · Molded part), one note on the mockup; the foot Cancel · "Ask the factory". Draws its model; the page sends it
 * through today's new-design path (CataloguePage). Words: `portal-product`.
 * owr-s4-11 (look SP-P8, prototype prod.js:156-159 + :165 prodNew): six types (Molded part too), the chips the design's 34 px pills
 * (catalogue.css), and "Ask the factory" SOLID from the start: a press without a name says why at the name field (the design's
 * `sayBad('Type the name of the product first.', 'pname')`); only a running ask holds it.
 * owr-s4-17 (BASE owr-b-18): the design's own width — prototype prod.js:156 `modal paymodal` = 520 px (css/v2.css:852), no DS size.
 */

export interface NewDesignModel {
  readonly name: string
  readonly kind: NewDesignKind
  /** "Ask the factory" runs. */
  readonly busy: boolean
  /** What went wrong (a `portal-product` key), or null. */
  readonly problem: string | null
  /** owr-s4-f8: the window's ONE Idempotency-Key — a double press of "Ask the factory" makes one design. */
  readonly key?: string
}

export interface NewDesignActions {
  readonly onName?: (text: string) => void
  readonly onKind?: (kind: NewDesignKind) => void
  readonly onAsk?: () => void
  readonly onClose?: () => void
}

/** Why "Ask the factory" refuses a press (a `portal-product` key), or null: a name is needed first (said at the name field). */
export const newDesignHeld = (model: Pick<NewDesignModel, 'name'>): string | null => (model.name.trim() === '' ? 'newDesign.nameFirst' : null)

export function NewDesignWindow({ model, actions }: { model: NewDesignModel; actions?: NewDesignActions }) {
  const t = useT('portal-product')
  return (
    <WindowShell
      open
      onClose={() => actions?.onClose?.()}
      width={520}
      icon={Shirt}
      tone="pink"
      title={t('newDesign.title')}
      subtitle={t('newDesign.subtitle')}
      act={{ words: t('newDesign.ask'), onAct: () => actions?.onAsk?.(), busy: model.busy, icon: <Check size={14} /> }}
    >
      <NewDesignBody model={model} actions={actions} />
    </WindowShell>
  )
}

/** The window's body (the frame draws its name and its foot): drawn alone by the tests, which have no browser for the dialog. */
export function NewDesignBody({ model, actions }: { model: NewDesignModel; actions?: NewDesignActions }) {
  const t = useT('portal-product')
  const nameId = useId()
  const typeId = useId()
  // owr-s4-11: a press without a name says why at the name field; any other problem stays the window's banner.
  const nameProblem = model.problem === 'newDesign.nameFirst'
  return (
    <div className="fw-pcat-new">
      <Field label={t('newDesign.name')} htmlFor={nameId} error={nameProblem ? t('newDesign.nameFirst') : undefined}>
        <Input
          id={nameId}
          value={model.name}
          maxLength={NEW_DESIGN_NAME_MAX}
          placeholder={t('newDesign.namePlaceholder')}
          aria-label={t('newDesign.nameLabel')}
          disabled={model.busy}
          autoFocus
          onChange={(event) => actions?.onName?.(event.target.value)}
        />
      </Field>
      <div className="fw-pcat-new-type" role="group" aria-labelledby={typeId}>
        <span id={typeId} className="fw-pcat-new-label">
          {t('newDesign.type')}
        </span>
        <span className="fw-pcat-new-chips">
          {NEW_DESIGN_KINDS.map((kind) => (
            <FilterChip key={kind} pressed={model.kind === kind} disabled={model.busy} onClick={() => actions?.onKind?.(kind)}>
              {t(`newDesign.kind.${kind}`)}
            </FilterChip>
          ))}
        </span>
      </div>
      <p className="fw-pcat-new-note">{t('newDesign.note')}</p>
      {model.problem && !nameProblem ? <Banner tone="danger" title={t(model.problem)} /> : null}
    </div>
  )
}
