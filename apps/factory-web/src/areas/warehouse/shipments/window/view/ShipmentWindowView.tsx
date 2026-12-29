'use client'

import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { OpenPoints } from '../../../leaving/view/OpenPoints'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import Link from 'next/link'
import { Boxes, Check, CheckCheck, FileText, Landmark, Package, Pause, Play, Plus, Route, Truck, Undo2, Warehouse, X, XCircle, type LucideIcon } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { TypedInput } from '../../../../../lib/typed-cell/TypedInput'
import { Note } from '../../../../../lib/note/Note'
import { StateChip } from '../../../../../lib/order-cells/view/StateChip'
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture'
import { PartReading, Section } from '../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import type { MoveTargets } from '../../queue/move/api'
import type { CreditYes } from '../../holds/api'
import { CREDIT_NS, CreditYesPart, leadOf, type CreditYesActions, type CreditYesState } from '../../holds/view/CreditYes'
import type { CollectionModel } from '../../collection/model'
import { CollectionPart, type CollectionActions } from '../../collection/view/CollectionPart'
import { cancelReasonOf, CARRIER_CHIPS, splitOk, type CarrierChip, type FootAct, type FootMore, type MoreOrder, type ParcelBox, type ShipmentLife } from '../model'
import '../window.css'

/**
 * owr-s3-5 step 2 (prototype `ship.js:173-187` shipModal; plan.md § 1 "a second door"; PL-review OVR B4) — the shipment window as the
 * design draws it: the head (state tile, "Shipment SH-…", the customer · pieces · orders · parcels · dates, the state chip), the notes
 * (on hold · a payment that is due · no carrier yet · a refused step with the link to Warehouse), "How it travels" (where it goes, the
 * carrier, the expected arrival), "Parcels" (each parcel: its tracking number that saves itself, its pieces, the parcel chips to move a
 * piece, × to take it off; Add a parcel; Move to a new shipment; "Put more on this shipment"), the hold row and Cancel the shipment, and
 * the foot's ONE next step. Draws its model; fetches nothing. Every act is a Warehouse command (the container).
 * owr-s3-13: on the window frame's design options (owr-b-18) — 760 wide, the state chip in the head, a foot of acts only.
 * owr-s3-15 (D1; ship.js:29 shChip): the head chip is the design's chip — a shipment that left wears the order's life chip (S2's
 * StateChip, used as it is), any other state a line chip in the head tile's tone (window.css).
 * owr-s3-17 (honest UI): a read that failed is SAID in its own place by the window's ONE failed-read part (`ReadFailed`: the words,
 * the reason, Try again) — never drawn as the empty or the negative state. The leg to our warehouse: "Where it goes" (not "the
 * customer's address"). How it travels: the carrier and the expected arrival (no unpressed chips, no "No carrier yet"), and no
 * tracking field in a parcel. The holds: over the hold row (the row and every act stay: the server refuses a held shipment in its own
 * words). What may still go on it: the group's place (not "nothing to add").
 */

export interface ShipmentWindowModel {
  readonly open: boolean
  readonly state: 'reading' | 'failed' | 'ready'
  readonly readProblem: string | null
  readonly number: string
  /** "Seed Racing · 6 pieces · 2 orders · 1 parcel · Left 25/11". */
  readonly subtitle: string
  readonly head: { readonly tone: 'slate' | 'violet' | 'emerald'; readonly icon: 'draft' | 'packed' | 'shipped' | 'delivered' | 'warehouse' | 'cancelled' | 'returned' }
  /**
   * The head's state chip: a shipment that left wears the order's life (Shipped · At our warehouse · Delivered); any other state says
   * its own words (Draft · Packed · Returned · Cancelled) on a line chip in the head tile's tone.
   */
  readonly chip: { readonly life: ShipmentLife } | { readonly words: string }
  readonly hold: { readonly by: string | null; readonly why: string | null; readonly mayLift: boolean; /** The app's own for the credit: who asked, who says yes, and the press. */ readonly yes?: { readonly of: CreditYes; readonly state: CreditYesState } | null } | null
  /** The orders with a payment that is due (after a 409 of warnings): "for SO-…". */
  readonly owing: readonly string[] | null
  /** All that leaving asks about it; what is no payment stands under it. */
  readonly asked?: readonly OrderWarningKind[]
  readonly shipmentId?: string
  readonly noCarrier: 'before' | 'after' | null
  /** A refused step, in the Warehouse's words, and the link to the shipment's page (its DDT and papers). */
  readonly problem: { readonly key: string; readonly detail: string | null } | null
  /** Where it goes: the place it goes to now (a draft cannot change it here: its page says the address). */
  readonly place: string
  readonly carrier: { readonly chip: CarrierChip | null; readonly other: string | null }
  readonly eta: string
  readonly parcels: readonly ParcelBox[]
  readonly more: readonly MoreOrder[]
  /** owr-s3-fin2 (audit row 27; ship.js:180 `orderPic(o, 28)`): reads the order pictures of "Put more on this shipment"; absent: placeholders. */
  readonly pictures?: ReadPictures | null
  readonly drafts: MoveTargets['targets']
  /**
   * A read behind "Put more on this shipment" failed (the ready orders or the other drafts): its reason, a key of `shipments`. The
   * group's place then says it with Try again; what the other read gave is still drawn. null: both were read (or the reader may not plan).
   */
  readonly moreFailed: string | null
  /** The read of how it travels failed (the carrier, the expected arrival, the parcels' tracking numbers): its reason; null: read. */
  readonly travelFailed: string | null
  /** The read of the holds failed: its reason. The window then does not know whether the shipment is on hold; null: read. */
  readonly holdsFailed: string | null
  /** The read of the leg to our warehouse failed: its reason. The window then does not know where it goes; null: read. */
  readonly legFailed: string | null
  /**
   * owr-s2-collect (no-stops § 1 S4): the customer's own carrier collects — who collected, the plate, the signed DDT, drawn in "How it
   * travels"; null or absent: the customer does not collect (or the collection was not asked).
   */
  readonly collection?: CollectionModel | null
  /** The read of the collection failed: its reason (a key of `shipments`); null or absent: read. */
  readonly collectionFailed?: string | null
  readonly may: { readonly edit: boolean; readonly open: boolean; readonly track: boolean; /** Parcels are made and filled; left out: as `edit`. */ readonly boxes?: boolean }
  readonly foot: { readonly act: FootAct; readonly more: FootMore; readonly planner: boolean }
  /** The shipment's page in Warehouse (the DDT, the labels, the papers: one path) and its Documents tab. */
  readonly href: string | null
  readonly docsHref: string | null
  readonly busy: boolean
}

export interface ShipmentWindowActions {
  readonly onClose: () => void
  readonly onRetry?: () => void
  readonly onCarrier?: (chip: CarrierChip) => void
  readonly onEta?: (day: string) => Promise<boolean>
  readonly onTracking?: (parcelId: string, number: string) => void
  readonly onAddParcel?: () => void
  readonly onMoveLine?: (lineId: string, parcelId: string) => void
  readonly onTakeOff?: (lineId: string) => void
  readonly onSplit?: (lineIds: readonly string[]) => void
  readonly onAdd?: (order: MoreOrder) => void
  readonly onMerge?: (draftId: string) => void
  readonly onHold?: (why: string) => void
  readonly onLift?: (why: string) => void
  readonly onCancel?: (why: string) => void
  readonly onPack?: () => void
  readonly onUnpack?: () => void
  /** owr-b-69 (BLOCKS D47): Undo delivered… / Undo returned… — the API asks why ("Do it anyway…"). */
  readonly onUndo?: () => void
  /** "Yes, let it go" and "Ask for a yes" on goods held for credit. */
  readonly credit?: CreditYesActions
  readonly onAct?: () => void
  /** owr-s2-collect: the collection's writes (a typed part, the signed DDT) and its Open. */
  readonly collect?: CollectionActions
}

const NO_ACTIONS: ShipmentWindowActions = Object.freeze({ onClose: () => undefined })

const HEAD_ICON: Readonly<Record<ShipmentWindowModel['head']['icon'], LucideIcon>> = Object.freeze({ draft: FileText, packed: Package, shipped: Truck, delivered: CheckCheck, warehouse: Warehouse, cancelled: XCircle, returned: Undo2 })

const WHY_MAX = 200

export function ShipmentWindowView({ model, actions = NO_ACTIONS }: { model: ShipmentWindowModel; actions?: ShipmentWindowActions }): ReactElement {
  const t = useT('shipment-window')
  const s = useT('shipments')
  const c = useT(CREDIT_NS)
  // A refusal stands at the top of the window; whoever pressed further down is brought to it.
  const refused = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (model.problem) refused.current?.scrollIntoView({ block: 'center' })
  }, [model.problem])
  const [why, setWhy] = useState('')
  const [liftWhy, setLiftWhy] = useState('')
  const [ticked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const ready = model.state === 'ready'
  const ChipIcon = HEAD_ICON[model.head.icon]
  const boxes = model.may.boxes ?? model.may.edit
  const pieces = model.parcels.reduce((n, box) => n + box.rows.length, 0)
  // Only what is on it still: a piece that moved away is ticked no more.
  const picked = new Set(model.parcels.flatMap((box) => box.rows.map((row) => row.lineId)).filter((id) => ticked.has(id)))
  const toggle = (lineId: string) =>
    setPicked((now) => {
      const next = new Set(now)
      if (next.has(lineId)) next.delete(lineId)
      else next.add(lineId)
      return next
    })
  const act = ready && model.foot.act ? footActOf(model.foot.act, t, model.busy, () => actions.onAct?.()) : null
  // owr-s3-13 (owr-b-18 18.3 + 18.4; prototype ship.js:186, `.mfoot` with no `.grow`): the foot holds its acts only. A draft: Mark as
  // packed · Ship it now; packed: Unpack · Ship it — the door RIGHT beside the act, no Cancel. Shipped: Close · It arrived at the warehouse /
  // Mark delivered. Anything else (delivered, cancelled, held, a planner, reading): Close alone, the window's primary; a planner's line
  // "The shipping person packs and sends it." stands right beside it. Escape, the head's × and the backdrop still close the window.
  // owr-b-69 (BLOCKS D47): delivered or returned — Close · Undo delivered… / Undo returned… beside it (for who may).
  const beside = ready && model.foot.more ? (
    <Button size="sm" onClick={model.foot.more === 'pack' ? actions.onPack : model.foot.more === 'unpack' ? actions.onUnpack : actions.onUndo} disabled={model.busy}>
      {model.foot.more === 'pack' ? <Package size={14} aria-hidden /> : <Undo2 size={14} aria-hidden />}
      {t(`foot.${model.foot.more}`)}
    </Button>
  ) : ready && model.foot.planner ? (
    <span className="fw-sw-muted">{t('foot.planner')}</span>
  ) : undefined
  const left = act !== null && model.foot.act !== null && model.foot.act.kind !== 'ship'
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      title={t('title', { number: model.number })}
      subtitle={ready ? model.subtitle : undefined}
      icon={HEAD_ICON[model.head.icon]}
      tone={model.head.tone}
      // owr-s3-13 (owr-b-18 18.1; prototype ship.js:181 `.modal.wide.sendmodal`, v2.css:869 after :408): the design's 760.
      width={760}
      // owr-s3-13 (owr-b-18 18.2; ship.js:181 `</div>${shChip(sh, false)}${ibtn('closeModal' …)}`): the state chip in the head, with its icon.
      // owr-s3-15 (D1; ship.js:29 shChip → ui.js:29 lifeChip / rec.js:30 qline): the order's life chip once it left, else the line chip.
      headChip={
        !ready ? null : 'life' in model.chip ? (
          <span className="fw-sw-hchip">
            <StateChip life={model.chip.life} />
          </span>
        ) : (
          <span className="fw-sw-hchip fw-sw-lchip" data-tone={model.head.tone}>
            <ChipIcon size={13} aria-hidden />
            {model.chip.words}
          </span>
        )
      }
      act={act ?? { words: t('foot.close'), onAct: actions.onClose, held: model.busy ? t('busy') : null }}
      beside={beside}
      // owr-s3-10 (ship.js:186): a shipment that left says Close beside its act (It arrived at the warehouse / Mark delivered), not Cancel.
      leave={left ? t('foot.close') : false}
      closeHeld={model.busy ? t('busy') : null}
    >
      <div className="fw-sw">
        {model.state === 'reading' ? <PartReading rows={4} /> : null}
        {model.state === 'failed' ? <ReadFailed title={t('readFailed')} problem={model.readProblem ? s(model.readProblem) : null} retry={t('retry')} onRetry={actions.onRetry} /> : null}
        {ready ? (
          <>
            {/* owr-s3-10 (owr-b-13 13.2; prototype ship.js:182 `.note.warn`): the window's notes are the design's note — its icon, the bold
                first sentence, the rest in one paragraph. */}
            {model.hold?.yes ? (
              <Note tone="warn" icon={<Pause aria-hidden />} lead={c(leadOf(model.hold.yes.of))}>
                <CreditYesPart yes={model.hold.yes.of} state={{ ...model.hold.yes.state, busy: model.busy || model.hold.yes.state.busy }} actions={actions.credit} />
              </Note>
            ) : model.hold ? (
              <Note tone="warn" icon={<Pause aria-hidden />} lead={t('hold.on')}>
                {[model.hold.by, model.hold.why].filter(Boolean).join(': ')}
                {model.hold.mayLift && model.may.open ? (
                  <span className="fw-sw-lift">
                    <Input size="sm" value={liftWhy} maxLength={WHY_MAX} placeholder={t('hold.liftWhy')} aria-label={t('hold.liftWhy')} onChange={(event) => setLiftWhy(event.target.value)} />
                    <Button size="sm" disabled={model.busy} heldReason={liftWhy.trim() ? null : t('hold.liftHeld')} onClick={() => actions.onLift?.(liftWhy.trim())}>
                      <Play size={14} aria-hidden />
                      {t('hold.lift')}
                    </Button>
                  </span>
                ) : null}
              </Note>
            ) : null}
            {model.owing && model.owing.length > 0 ? (
              <Note tone="warn" icon={<Landmark aria-hidden />} lead={t('owing.title')}>
                {t('owing.body', { orders: model.owing.join(', ') })}
              </Note>
            ) : null}
            <OpenPoints kinds={model.asked ?? []} shipmentIds={model.shipmentId ? [model.shipmentId] : []} />
            {model.noCarrier ? (
              <Note tone="warn" icon={<Truck aria-hidden />} lead={t('noCarrier.title')}>
                {t(model.noCarrier === 'after' ? 'noCarrier.after' : 'noCarrier.before')}
              </Note>
            ) : null}
            {model.problem ? (
              <div ref={refused} role="alert">
                <Note tone="stop" icon={<XCircle aria-hidden />} lead={s(model.problem.key)}>
                  {model.problem.detail}{' '}
                  {model.docsHref ? (
                    <Link className="fw-sw-link" href={model.docsHref}>
                      {t('problem.link', { number: model.number })}
                    </Link>
                  ) : null}
                </Note>
              </div>
            ) : null}

            <Section id="fw-sw-travel" title={t('travel.title')} icon={<Route />} tone="blue" info={<p>{t('travel.info')}</p>}>
              {/* owr-s3-17 (honest UI): the leg to our warehouse could not be read — the place is not known, so none is named */}
              {model.legFailed ? (
                <ReadFailed title={t('travel.whereFailed')} problem={s(model.legFailed)} retry={t('retry')} onRetry={actions.onRetry} held={model.busy} />
              ) : (
                <div className="fw-sw-field">
                  <span className="fw-sw-label">{t('travel.where')}</span>
                  <span className="fw-sw-chips">
                    <Button size="sm" className="fw-sw-pchip" variant="tonal" aria-pressed disabled>
                      {model.place}
                    </Button>
                  </span>
                </div>
              )}
              {/* owr-s3-17 (honest UI): how it travels could not be read — no carrier chips (unpressed chips read "none chosen"), no day */}
              {model.travelFailed ? (
                <ReadFailed title={t('travel.failed')} problem={s(model.travelFailed)} retry={t('retry')} onRetry={actions.onRetry} held={model.busy} />
              ) : (
                <>
                  <div className="fw-sw-field">
                    <span className="fw-sw-label">{t('travel.carrier')}</span>
                    <span className="fw-sw-chips" role="group" aria-label={t('travel.carrier')}>
                      {CARRIER_CHIPS.map((chip) => {
                        const on = model.carrier.chip === chip
                        return (
                          <Button key={chip} size="sm" className="fw-sw-pchip" variant={on ? 'tonal' : 'secondary'} aria-pressed={on} disabled={!(model.may.open || model.may.track) || model.busy} onClick={() => (on ? undefined : actions.onCarrier?.(chip))}>
                            {t(`carrier.${chip}`)}
                          </Button>
                        )
                      })}
                      {model.carrier.other ? (
                        <Button size="sm" className="fw-sw-pchip" variant="tonal" aria-pressed disabled>
                          {model.carrier.other}
                        </Button>
                      ) : null}
                    </span>
                  </div>
                  <Field label={t('travel.eta')}>
                    <TypedInput of="eta" size="sm" type="date" fieldClassName="fw-sw-inp" says={model.eta} disabled={!model.may.track || model.busy} what={t('travel.eta')} onWrite={async (text) => (await actions.onEta?.(text)) ?? true} />
                  </Field>
                </>
              )}
              {/* owr-s2-collect (no-stops § 1 S4; BLOCKS D43 + D43b): the customer's own carrier collects — its record, here */}
              {model.collectionFailed ? (
                <ReadFailed title={t('collect.failed')} problem={s(model.collectionFailed)} retry={t('retry')} onRetry={actions.onRetry} held={model.busy} />
              ) : model.collection ? (
                <CollectionPart model={model.collection} busy={model.busy} actions={actions.collect ?? {}} />
              ) : null}
            </Section>

            <Section
              id="fw-sw-parcels"
              title={t('parcels.title')}
              icon={<Package />}
              tone="violet"
              count={model.parcels.filter((box) => box.id !== null).length}
              info={<p>{t('parcels.info')}</p>}
              buttons={
                boxes
                  ? [
                      <Button key="add" size="sm" onClick={actions.onAddParcel} disabled={model.busy}>
                        <Plus size={14} aria-hidden />
                        {t('parcels.add')}
                      </Button>,
                    ]
                  : []
              }
            >
              {model.may.edit && picked.size > 0 ? (
                <div className="fw-sw-bulk" role="toolbar" aria-label={t('parcels.picked', { count: picked.size })}>
                  <span className="fw-sw-muted">{t('parcels.picked', { count: picked.size })}</span>
                  <Button size="sm" disabled={model.busy} heldReason={splitOk(picked, pieces) ? null : t('parcels.splitHeld')} onClick={() => actions.onSplit?.([...picked])}>
                    <Boxes size={14} aria-hidden />
                    {t('parcels.split')}
                  </Button>
                </div>
              ) : null}
              {model.parcels.map((box) => (
                <div key={box.id ?? 'loose'} className="fw-sw-pcl">
                  <div className="fw-sw-pcl-h">
                    <Package size={16} aria-hidden />
                    <b>{box.seq !== null ? t('parcel.name', { n: box.seq }) : t('parcel.loose')}</b>
                    <span className="fw-sw-muted">
                      {t('parcel.pieces', { count: box.pieces })}
                      {box.orders > 1 ? ` · ${t('parcel.orders', { count: box.orders })}` : ''}
                    </span>
                    {/* owr-s3-17 (honest UI): the numbers come with how it travels — that read failed: no field (an empty one reads "no number") */}
                    {box.id !== null && !model.travelFailed ? (
                      <Input
                        size="sm"
                        fieldClassName="fw-sw-trk"
                        value={typed[box.id] ?? box.tracking}
                        placeholder={t('parcel.tracking')}
                        aria-label={t('parcel.trackingOf', { n: box.seq ?? '' })}
                        disabled={!model.may.track || !box.trackingMay || model.busy}
                        onChange={(event) => setTyped((now) => ({ ...now, [box.id as string]: event.target.value }))}
                        onBlur={(event) => {
                          const value = event.target.value.trim()
                          if (box.id && value !== box.tracking) actions.onTracking?.(box.id, value)
                        }}
                      />
                    ) : null}
                  </div>
                  {box.rows.length === 0 && boxes ? <p className="fw-sw-empty">{t('parcel.empty')}</p> : null}
                  {box.rows.map((row) => (
                    <div key={row.lineId} className="fw-sw-row">
                      {model.may.edit && pieces > 1 ? <Checkbox checked={picked.has(row.lineId)} onChange={() => toggle(row.lineId)} aria-label={t('parcel.pick', { label: row.label })} /> : null}
                      <span className="fw-sw-grow">
                        {row.order ? <b>{row.order}</b> : null}
                        {row.order ? ' · ' : ''}
                        {row.label}
                        {row.quantity > 1 ? ` · ${t('parcel.pieces', { count: row.quantity })}` : ''}
                      </span>
                      {/* a loose piece goes into the only parcel too */}
                      {boxes && model.parcels.some((other) => other.id !== null && other.id !== box.id) ? (
                        <span className="fw-sw-pmove" role="group" aria-label={t('parcel.moveTo')}>
                          {model.parcels
                            .filter((other) => other.id !== null)
                            .map((other) => (
                              <Button key={other.id} size="xs" className="fw-sw-pchip" variant={other.id === box.id ? 'tonal' : 'secondary'} aria-pressed={other.id === box.id} aria-label={t('parcel.name', { n: other.seq ?? '' })} disabled={model.busy} onClick={() => (other.id && other.id !== box.id ? actions.onMoveLine?.(row.lineId, other.id) : undefined)}>
                                {other.seq}
                              </Button>
                            ))}
                        </span>
                      ) : null}
                      {model.may.edit ? (
                        <Button size="xs" variant="quiet" aria-label={t('parcel.takeOff')} title={t('parcel.takeOff')} disabled={model.busy} onClick={() => actions.onTakeOff?.(row.lineId)}>
                          <X size={14} aria-hidden />
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ))}
              {model.may.edit && model.more.length + model.drafts.length > 0 ? (
                <div className="fw-sw-group">
                  <div className="fw-sw-group-h">
                    {t('more.title')}
                    <span className="fw-sw-n">{model.more.length + model.drafts.length}</span>
                  </div>
                  {model.more.map((order) => (
                    <div key={order.salesOrderId} className="fw-sw-row">
                      {/* owr-s3-fin2 (audit row 27; ship.js:180): the order's picture, then "SO · subject" */}
                      <RecordPicture source="order" recordId={order.salesOrderId} number={order.number} size="log" read={model.pictures ?? null} />
                      <span className="fw-sw-grow">
                        <b>{order.number}</b>
                        {order.title ? ` · ${order.title}` : ''}
                        <small className="fw-sw-small">
                          {t('more.ready', { count: order.pieces })}
                          {order.onIt ? ` · ${t('more.onIt')}` : ''}
                        </small>
                      </span>
                      <Button size="sm" disabled={model.busy} onClick={() => actions.onAdd?.(order)}>
                        <Plus size={14} aria-hidden />
                        {t('more.add', { count: order.pieces })}
                      </Button>
                    </div>
                  ))}
                  {model.drafts.map((draft) => (
                    <div key={draft.id} className="fw-sw-row">
                      <Boxes size={16} aria-hidden />
                      <span className="fw-sw-grow">
                        <b>{draft.number}</b> · {t('more.draft', { count: draft.garments })}
                        <small className="fw-sw-small">{draft.orders.map((order) => order.number).join(', ')}</small>
                      </span>
                      <Button size="sm" disabled={model.busy} onClick={() => actions.onMerge?.(draft.id)}>
                        <Boxes size={14} aria-hidden />
                        {t('more.merge')}
                      </Button>
                    </div>
                  ))}
                </div>
              ) : null}
              {/* owr-s3-17 (honest UI): a failed read is said here, where the group stands — never drawn as "nothing to add" */}
              {model.may.edit && model.moreFailed ? <ReadFailed title={t('more.failed')} problem={s(model.moreFailed)} retry={t('retry')} onRetry={actions.onRetry} held={model.busy} /> : null}
            </Section>

            {/* owr-s3-17 (honest UI): the holds could not be read — said where the hold row stands, for every reader. The row and the
                acts stay as they are: the window does not know, and the server refuses a held shipment in its own words. */}
            {model.holdsFailed ? <ReadFailed title={t('hold.failed')} problem={s(model.holdsFailed)} retry={t('retry')} onRetry={actions.onRetry} held={model.busy} /> : null}
            {model.may.open ? (
              <div className="fw-sw-holdrow">
                {model.hold ? (
                  <span className="fw-sw-grow" />
                ) : (
                  <>
                    <Field label={t('hold.why')} className="fw-sw-grow">
                      <Input size="sm" fieldClassName="fw-sw-inp" value={why} maxLength={WHY_MAX} placeholder={t('hold.whyHint')} onChange={(event) => setWhy(event.target.value)} />
                    </Field>
                    <Button size="sm" disabled={model.busy} heldReason={why.trim() ? null : t('hold.whyHeld')} onClick={() => actions.onHold?.(why.trim())}>
                      <Pause size={14} aria-hidden />
                      {t('hold.put')}
                    </Button>
                  </>
                )}
                {/* owr-s3-fin1 (audit row 26; ship.js:185): Cancel asks nothing — also on hold, where the field above is not drawn */}
                <Button size="sm" disabled={model.busy} onClick={() => actions.onCancel?.(cancelReasonOf(model.hold !== null, why, t('cancel.reason')))}>
                  <X size={14} aria-hidden />
                  {t('cancel.act')}
                </Button>
              </div>
            ) : null}

            {model.href ? (
              <p className="fw-sw-hint">
                <FileText size={12} aria-hidden /> {t('papers')}{' '}
                <Link className="fw-sw-link" href={model.href}>
                  {t('openInWarehouse', { number: model.number })}
                </Link>
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </WindowShell>
  )
}

/**
 * The window's failed read: what could not be read, why (the Warehouse's own words), and Try again — the whole shipment, or (owr-s3-17)
 * one of its other reads (where it goes · how it travels · the holds · what may still go on it). ONE part for all, so a failed read
 * looks the same wherever it is said. Try again is the window's one way to read again: it reads everything.
 */
function ReadFailed({ title, problem, retry, onRetry, held = false }: { title: string; problem: string | null; retry: string; onRetry?: (() => void) | undefined; held?: boolean }): ReactElement {
  return (
    <Banner
      tone="danger"
      title={title}
      action={
        onRetry ? (
          <Button size="sm" onClick={onRetry} disabled={held}>
            {retry}
          </Button>
        ) : undefined
      }
    >
      {problem}
    </Banner>
  )
}

/** The foot's ONE act: Ship it now / Ship it / Ship it anyway (truck) · It arrived at the warehouse · Mark delivered (the design's check, ship.js:186). */
function footActOf(act: NonNullable<FootAct>, t: (key: string, params?: Readonly<Record<string, string | number>>) => string, busy: boolean, onAct: () => void) {
  const words = act.kind === 'ship' ? t(`foot.${act.words}`) : t(act.kind === 'pack' ? 'foot.packIt' : act.kind === 'paper' ? 'foot.paper' : act.kind === 'arrived' ? 'foot.arrived' : 'foot.delivered')
  return { words, onAct, held: busy ? t('busy') : null, busy, icon: act.kind === 'ship' ? <Truck size={14} aria-hidden /> : act.kind === 'pack' ? <Package size={14} aria-hidden /> : act.kind === 'paper' ? <FileText size={14} aria-hidden /> : <Check size={14} aria-hidden /> }
}
