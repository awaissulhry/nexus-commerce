'use client'

import type { ReactElement, ReactNode } from 'react'
import Link from 'next/link'
import { Boxes, MapPin, Package, Plus, Truck, Warehouse } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Button, FilterChip } from '@nexus/ui/primitives'
import { useDsLabels } from '../../../../../../../lib/i18n/ds-labels'
import { useT } from '../../../../../../../lib/i18n/provider'
import type { ReadPictures } from '../../../../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../../../../lib/record-picture/view/RecordPicture'
import { PartReading } from '../../../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../../../lib/window-shell/view/WindowShell'
import { useWindowWords } from '../../../../../../../lib/window-shell/words'
import type { Said, ShipWay, TogetherRow, WarehouseChoice, WaysChoice, WayModel } from '../model'
import type { WhereChoice } from '../where'
import '../../legs/legs.css'

/**
 * owb-ss3 step 3.1, look-matched in owb-ss-lm1b (office.js modal 'ship' "How do you ship it?"; core.js SHIP_WAYS; design plan walk 8) —
 * the window "Ship the whole order", drawn as the prototype with the ONE window frame: the head's truck tile and "How do you ship it?";
 * the order (its picture, "**NUMBER · what it is**", "customer · pieces ready"); the three ways as big tiles side by side (a phone: one
 * under the other) — a toned icon tile, the way's name, its line ("With SO-… (ready now)."); a press on a way makes the shipment at once.
 * A way that cannot be taken stays, focusable, and says why. With several warehouses of our own, the one "To our warehouse first" takes
 * can be pressed under the ways. Made: the DRAFT's number and **Open it in Warehouse to pack and send** (settle L4: the weights, the
 * DDT and the holds stay there). Draws its model; fetches nothing (the picture: the host's reader).
 */

export interface ShipWaysViewModel {
  readonly open: boolean
  readonly state: 'reading' | 'failed' | 'ready' | 'made'
  /** Why it could not be read (a `shipments` word). */
  readonly readProblem: string | null
  /** owb-ss-lm1b: the order's id (its picture) and "what it is" (its styles in a few words). */
  readonly order: { readonly id?: string; readonly number: string; readonly title?: string; readonly customer: string; readonly pieces: number } | null
  readonly ways: readonly WayModel[]
  readonly rows: readonly TogetherRow[]
  readonly warehouses: readonly WarehouseChoice[] | null
  readonly choice: WaysChoice
  /** owb-ss-lm1b: why each way's tile waits (null: a press makes the shipment). */
  readonly held: Readonly<Partial<Record<ShipWay, Said | null>>>
  readonly busy: boolean
  /** A refused create, in the Warehouse's words (`shipments`: problem.write.*), with the API's sentence. */
  readonly writeProblem: { readonly key: string; readonly detail: string | null } | null
  /** The order has no delivery address yet: where it goes is asked here, in the place of the ways (null: not asked). */
  readonly where?: { readonly choices: readonly WhereChoice[] | null; /** This person may add an address to a customer. */ readonly mayAdd: boolean; readonly failed: boolean } | null
  /** The draft made: its number and its home in Warehouse. */
  readonly made: { readonly number: string; readonly href: string; readonly way: ShipWay } | null
  /** owb-ss-lm1b: the host's picture reader; none: the placeholder. */
  readonly pictures?: ReadPictures | null
}

export interface ShipWaysViewActions {
  readonly onClose: () => void
  readonly onChoice?: (choice: WaysChoice) => void
  /** owb-ss-lm1b: a way pressed — the shipment is made at once. */
  readonly onMake?: (way: ShipWay) => void
  /** It goes to this address of the customer. */
  readonly onWhere?: (addressId: string) => void
  readonly onAddWhere?: () => void
}

const WAY_ICON: Readonly<Record<ShipWay, ReactNode>> = Object.freeze({
  ALONE: <Package size={20} aria-hidden />,
  TOGETHER: <Boxes size={20} aria-hidden />,
  OUR_WAREHOUSE: <Warehouse size={20} aria-hidden />,
})
/** The prototype's tones of the three ways: emerald · blue · slate. */
const WAY_TONE: Readonly<Record<ShipWay, string>> = Object.freeze({ ALONE: 'is-emerald', TOGETHER: 'is-blue', OUR_WAREHOUSE: 'is-slate' })
const WAY_KEY: Readonly<Record<ShipWay, string>> = Object.freeze({ ALONE: 'ways.alone.name', TOGETHER: 'ways.together.name', OUR_WAREHOUSE: 'ways.warehouse.name' })

/** The design index draws the window without a host: Close then does nothing. */
const NO_ACTIONS: ShipWaysViewActions = Object.freeze({ onClose: () => undefined })

export function ShipWaysView({ model, actions = NO_ACTIONS }: { model: ShipWaysViewModel; actions?: ShipWaysViewActions }): ReactElement {
  const t = useT('ship-ways')
  const s = useT('shipments')
  const d = useT('warehouse-shipments-depth')
  const ds = useDsLabels()
  const w = useWindowWords()
  const say = (said: Said): string => (said.ns === 'depth' ? d(said.key, said.params) : t(said.key, said.params))
  const { choice, order } = model
  const more =
    model.state === 'made' && model.made ? (
      <Button size="sm" variant="primary" asChild>
        <Link href={model.made.href}>{t('ways.made.open')}</Link>
      </Button>
    ) : undefined
  return (
    // owb-ss-lm1e: the head's tile is the window frame's own (WindowShell icon/tone, #2132); the way out says Cancel as the prototype
    // (a window whose act is a press on a way, before anything is made), Close once the draft is made.
    <WindowShell open={model.open} onClose={actions.onClose} icon={Truck} tone="emerald" title={t('ways.title')} act={null} more={more} size="xl" width={860 /* owr-s2-24: P/office.js:169 modalShell(…, true) `.modal.wide` */} leave={model.state === 'made' ? undefined : w('cancel')}>
      <div className="fw-ways">
        {model.state === 'reading' ? <PartReading rows={3} height={64} /> : null}
        {model.state === 'failed' ? <Banner tone="danger" title={t('ways.readFailed')}>{model.readProblem ? s(model.readProblem) : null}</Banner> : null}
        {model.state === 'made' && model.made ? (
          <Banner tone="success" title={t('ways.made.title', { number: model.made.number })}>
            {model.made.way === 'OUR_WAREHOUSE' ? t('ways.made.warehouse') : t('ways.made.next')}
          </Banner>
        ) : null}
        {model.state === 'ready' ? (
          <>
            {order && order.number ? (
              <div className="fw-ways-order-row">
                <RecordPicture source="order" recordId={order.id ?? order.number} number={order.number} size="board" read={order.id ? (model.pictures ?? null) : null} />
                <div className="fw-ways-order-txt">
                  <b className="fw-ways-ot">{order.title ? `${order.number} · ${order.title}` : order.number}</b>
                  <span className="fw-ways-os">{t('ways.orderLine', { customer: order.customer, count: order.pieces })}</span>
                </div>
              </div>
            ) : null}
            {model.where ? <WhereStep where={model.where} busy={model.busy} actions={actions} /> : null}
            {order && order.pieces === 0 ? <p className="fw-ways-line">{t('ways.held.nothing')}</p> : null}
            {model.where ? null : <div className="fw-ways-tiles" role="group" aria-label={t('ways.question')}>
              {model.ways.map((way) => {
                const held = model.held[way.id] ?? null
                return (
                  <SelectableCard
                    key={way.id}
                    className="fw-ways-tile"
                    labels={ds.selectableCard}
                    selected={model.busy && choice.way === way.id}
                    heldReason={held && !(model.busy && choice.way === way.id) ? say(held) : null}
                    onSelect={() => actions.onMake?.(way.id)}
                    title={
                      <span className="fw-ways-tt">
                        <span className={`fw-ways-wi ${WAY_TONE[way.id]}`}>{WAY_ICON[way.id]}</span>
                        <span>{t(WAY_KEY[way.id])}</span>
                      </span>
                    }
                  >
                    {held && !model.busy ? say(held) : say(way.sub)}
                  </SelectableCard>
                )
              })}
            </div>}
            {!model.where && model.warehouses && model.warehouses.length > 1 ? (
              <div className="fw-ways-which" role="group" aria-label={t('ways.warehouse.pick')}>
                <span className="fw-ways-hint">{t('ways.warehouse.pick')}</span>
                {model.warehouses.map((warehouse) => (
                  <FilterChip key={warehouse.siteId} pressed={choice.siteId === warehouse.siteId} onClick={() => actions.onChoice?.({ ...choice, siteId: warehouse.siteId })}>
                    {warehouse.name}
                  </FilterChip>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
        {model.writeProblem ? (
          <Banner tone="danger" title={s(model.writeProblem.key)}>
            {model.writeProblem.detail}
          </Banner>
        ) : null}
      </div>
    </WindowShell>
  )
}

/** "Where does it go?": the customer's addresses, or a new one. What is chosen stays with the order. */
export function WhereStep({ where, busy, actions }: { readonly where: NonNullable<ShipWaysViewModel['where']>; readonly busy: boolean; readonly actions: ShipWaysViewActions }): ReactElement {
  const t = useT('ship-ways')
  const ds = useDsLabels()
  if (where.failed) return <Banner tone="warning" title={t('ways.where.ask')}>{t('ways.where.askWho')}</Banner>
  if (where.choices === null) return <PartReading rows={1} height={64} />
  const none = where.choices.length === 0
  return (
    <div className="fw-ways-where">
      <h3 className="fw-ways-ot">{t('ways.where.title')}</h3>
      <p className="fw-ways-os">{t(none ? 'ways.where.none' : 'ways.where.pick')}</p>
      {none ? null : (
        <div className="fw-ways-tiles" role="group" aria-label={t('ways.where.title')}>
          {where.choices.map((choice) => (
            <SelectableCard
              key={choice.id}
              className="fw-ways-tile"
              labels={ds.selectableCard}
              selected={false}
              heldReason={busy ? t('ways.held.busy') : null}
              onSelect={() => actions.onWhere?.(choice.id)}
              title={
                <span className="fw-ways-tt">
                  <span className="fw-ways-wi is-emerald">
                    <MapPin size={20} aria-hidden />
                  </span>
                  <span>{choice.name ?? choice.line}</span>
                </span>
              }
            >
              {choice.name ? choice.line : null}
            </SelectableCard>
          ))}
        </div>
      )}
      <span>
        <Button size="sm" variant={none ? 'primary' : undefined} heldReason={busy ? t('ways.held.busy') : where.mayAdd ? null : t('ways.where.askWho')} onClick={() => actions.onAddWhere?.()}>
          <Plus size={14} aria-hidden /> {t(none ? 'ways.where.write' : 'ways.where.other')}
        </Button>
      </span>
    </div>
  )
}
