'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { waitsForCreditOnly } from '@nexus/factory-domain/shipping/holds/holds'
import { useToast } from '@nexus/ui/components'
import { useUndo } from '../../../../lib/undo/use-undo'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { pictureReader } from '../../../../lib/record-picture/api'
import { WithMessages } from '../../../../record-panels/i18n'
// owr-ov-d1 (BLOCKS D15) + owr-ov-d2 (D43): the override kit's window — the goods leave past a warning ("The papers travel"; the
// customer's collection without who, the plate or the signed DDT) with a reason.
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { warehouseLegs, markArrived, type Leg } from '../../../sales/orders/record/shipments/legs/api'
import { shipRightsOf } from '../../../sales/orders/record/shipments/legs/model'
import { shipmentHref, shipmentTabHref } from '../../../sales/orders/record/shipments/view/hrefs'
import { ShipmentTransportDoor } from '../../../sales/orders/record/shipments/ShipmentTransportDoor'
import { addLines, addParcel, cancelShipment, getShipment, markPacked, placeLine, readyToShip, removeLine, shipShipment, unpack, updateShipment, type ReadyOrder, type Shipment } from '../api'
// owr-b-69 (BLOCKS D47): Undo delivered / returned… beside Close (for who holds its right; the act asks why: "Do it anyway…").
import { undoDelivered } from '../api'
import { undoGoKey } from '../record/doors'
import { arrangeTransport, readTransport, setExpectedArrival, typeStatus, typeTrackingNumber, type Transport } from '../booking/api'
import { placeHold, readHolds, releaseHold, type Holds } from '../holds/api'
import { useLive } from '../hooks'
import { depthAbilitiesOf, touchesShipment } from '../queue/shared/depth'
import { movesCredit } from '../holds/model'
import { useCreditYes } from '../holds/use-credit-yes'
import { useAddedWord } from '../holds/use-added-word'
import { CREDIT_NS } from '../holds/view/CreditYes'
import { readProblem, writeProblem } from '../model'
import { mergeShipment, readMoveTargets, type MoveTargets } from '../queue/move/api'
import { splitByHand } from '../queue/split/api'
// owr-s2-collect (no-stops § 1 S4; BLOCKS D43 + D43b): the customer's own carrier collects — who, the plate, the signed DDT
import { readCollection, recordCollection, signedDdtLink, uploadSignedDdt, type Collection, type CollectionWrite } from '../collection/api'
import { collectionOf } from '../collection/model'
import { openPresigned } from '../files'
import { answered, carrierOf, carrierWriteOf, chipLifeOf, dayOf, draftsOf, dueSeenOf, leavingAsksOf, etaOf, failedOf, footOf, headOf, holdOf, mayOf, MORE_NOT_ASKED, moreOrdersOf, moreReadOf, noCarrierOf, parcelsOf, phaseOf, undoMayOf, valueOf, type CarrierChip, type MoreOrder } from './model'
import type { Passed } from '../../leaving/door'
import { LEAVING_NS, undoArrivalWith } from '../../leaving/model'
import { useDoor } from '../../leaving/use-door'
import { useLeftNotice } from '../../leaving/use-leaving'
import { PackWindow } from '../../pack-window/PackWindow'
import { ShipmentWindowView, type ShipmentWindowModel } from './view/ShipmentWindowView'

/** The catalogues the window speaks: its own, and the Warehouse's (states, refusal words). */
export const SHIPMENT_WINDOW_NS = ['shipment-window', 'shipments', LEAVING_NS, CREDIT_NS] as const

export interface ShipmentWindowProps {
  readonly open: boolean
  readonly shipmentId: string
  readonly onClose: () => void
  /** After any act: the host reads itself again. */
  readonly onChanged?: () => void
  /** The row's "Ship it" (ship.js shRow): the window ships at once and shows only when the step was refused or warned. */
  readonly shipAtOnce?: boolean
  /**
   * owr-s3-10b (the lead's decision, 2026-11-30: follow the design — ship.js:109 shDelivered + app.js:192 toast "Saved."): the row's Mark
   * delivered — ONE press marks it delivered (today, by the person pressing: the Warehouse's own status event), the design's toast, no
   * window. Taken back only with a reason (owr-b-69: Undo delivered… in the window and on the shipment's page). Refused, the window shows
   * with the Warehouse's words.
   */
  readonly deliverAtOnce?: boolean
  /**
   * The order tab's delivered window — only where the server asks why: DELIVERED typed over a carrier's labels needs a reason (B-OS-015),
   * so that one press opens the window that asks it. Absent: the window offers no Mark delivered, and asks why itself when it was sent at once.
   */
  readonly onMarkDelivered?: () => void
}

/** The status event was refused for its missing reason (B-OS-015: DELIVERED over a carrier's labels). */
const reasonAsked = (error: unknown): boolean => isApiError(error) && error.issues.some((issue) => issue.path === 'body/reason')

/**
 * owr-s3-5 step 2 (plan.md § 1; PL-review OVR B4 "a second DOOR onto the same Warehouse parts and commands. One legal path stays."; R6 B4;
 * prototype `ship.js:173-187`) — the shipment window as a container. It reads the shipment (`GET /shipping/shipments/:id`), how it travels
 * (`…/own-transport`), its holds, its leg to our warehouse, and — while it is a draft the reader may plan — what may still go on it (the
 * same customer's ready orders, its other drafts). Every act is the Warehouse's own command, on the shipment's version: pack · unpack ·
 * ship (a draft is packed first; a payment that is due answers 409 → "Ship it anyway"; a missing DDT or paper → the Warehouse's words and
 * the link to its Documents: the DDT stays ONE path) · it arrived (the leg) · the carrier (own transport / the customer collects) · the
 * expected day · a parcel's tracking number · add a parcel · move a piece between parcels · take a piece off · move pieces to a new
 * shipment (split) · add an order's ready pieces · merge another draft into this one · hold (why) · lift the hold (why) · cancel (why).
 * After each act everything is read again and the host is told.
 * owr-s3-17 (honest UI): every read beside the shipment's own keeps its failure (`answered`): how it travels, the holds, the leg to our
 * warehouse, and the two reads behind "Put more on this shipment" (`moreReadOf`). The window says a failed read in its own place with
 * the reason and Try again (the window's ONE way to read again: everything), and never draws it as "no carrier", "not on hold", "to the
 * customer's address" or "nothing to add". A failed holds read changes no act (the server refuses a held shipment in its own words); a
 * failed leg read offers neither "It arrived at the warehouse" nor "Mark delivered" (`footOf` legUnknown).
 */
export function ShipmentWindow(props: ShipmentWindowProps): ReactElement | null {
  if (!props.open) return null
  return (
    <WithMessages namespaces={SHIPMENT_WINDOW_NS}>
      <Container {...props} />
    </WithMessages>
  )
}

interface Reads {
  readonly shipment: Shipment
  readonly transport: Transport | null
  readonly holds: Holds | null
  readonly leg: Leg | null
  readonly ready: readonly ReadyOrder[]
  readonly targets: MoveTargets | null
  /** owr-s2-collect: the collection, read only when the customer collects (transportBy RECIPIENT); null: not asked or failed. */
  readonly collection: Collection | null
  /** owr-s3-17: why a read failed (a key of `shipments`), each said in its own place; null: read (the last one also: not asked). */
  readonly travelFailed: string | null
  readonly holdsFailed: string | null
  readonly legFailed: string | null
  readonly moreFailed: string | null
  readonly collectionFailed: string | null
}

/** Packed, and its delivery note is still to make (how it travels was read, and says so). */
const noPaperOf = (reads: Reads | null): boolean => reads?.transport?.shipment.status === 'PACKED' && reads.transport.shipment.ddtRequired && reads.transport.ddt === null
const needsPacking = (reads: Reads): boolean => reads.shipment.status === 'DRAFT' || noPaperOf(reads)

/** The act a "Do it anyway…" sends again: its own words and its resend with the reason. */
type Again = { readonly words: string; readonly run: (override: OverrideInput) => void }

function Container({ open, shipmentId, onClose, onChanged, shipAtOnce = false, deliverAtOnce = false, onMarkDelivered }: ShipmentWindowProps): ReactElement | null {
  const api = useOfficeApi()
  const session = useOfficeSession()
  // owr-s3-fin2 (audit row 27; ship.js:180): the order pictures of "Put more on this shipment"
  const pictures = useMemo(() => pictureReader(api), [api])
  const t = useT('shipment-window')
  const s = useT('shipments')
  const l = useT(LEAVING_NS)
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [asksWhy, setAsksWhy] = useState(false)
  const rights = useMemo(() => shipRightsOf(session.permissions), [session.permissions])
  const prefix = session.company ? companyPrefix(session.company.code) : ''
  const [reads, setReads] = useState<Reads | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ShipmentWindowModel['problem']>(null)
  // "Pack…" takes this window's place: pieces into their boxes, weights, who brings it, the paper and the label in one press.
  const packs = rights.send && session.permissions.includes('shipping.pack')
  const [packing, setPacking] = useState(false)
  const saidLeft = useLeftNotice(() => onChanged?.())
  // owr-b-68 (BLOCKS D26, D27): "Do it anyway…" carries the act that was refused (Pack is Pack again, never Ship)
  const [leaving, setLeaving] = useState<{ readonly warnings: readonly OverrideWarning[]; readonly words: string; readonly run: (override: OverrideInput) => void } | null>(null)
  // The row's "Ship it": once, when the shipment is read — nothing is drawn while it waits and runs; refused or warned, the window shows.
  const [drawn, setDrawn] = useState<'wait' | 'running' | 'shown'>(shipAtOnce || deliverAtOnce ? 'wait' : 'shown')
  const fired = useRef(false)
  const seq = useRef(0)
  // owr-gh-s2-press-after-typing (glitch hunt F7): a typed field saves on blur — the collection's name and plate, a parcel's tracking
  // number, the expected day. Its save never holds the window's acts (it used to set `busy`: the press that blurred the field landed on
  // a held button and was lost); an act pressed meanwhile waits for it (`saving`), then goes with the shipment as read after it.
  const readsRef = useRef<Reads | null>(null)
  const busyRef = useRef(false)
  const saving = useRef<Promise<boolean> | null>(null)
  const holdActs = (on: boolean) => {
    busyRef.current = on
    setBusy(on)
  }

  const load = useCallback(async () => {
    const mine = ++seq.current
    setFailed(null)
    try {
      const shipment = await getShipment(api, shipmentId)
      const plan = rights.plan && shipment.status === 'DRAFT'
      // owr-s3-17: each read's failure is kept as its reason — never turned into "none", which reads "no carrier", "not on hold",
      // "to the customer's address" or "nothing to add"
      const [transport, holds, legs, more, collection] = await Promise.all([
        answered(readTransport(api, shipmentId), readProblem),
        answered(readHolds(api, shipmentId), readProblem),
        answered(warehouseLegs(api, shipment.salesOrderId), readProblem),
        plan
          ? Promise.all([answered(readyToShip(api, { salesOrderId: shipment.salesOrderId, together: true }), readProblem), answered(readMoveTargets(api, shipmentId), readProblem)]).then(([ready, targets]) => moreReadOf(ready, targets))
          : Promise.resolve(MORE_NOT_ASKED),
        // owr-s2-collect: the collection is read only when the customer's own carrier collects
        shipment.transportBy === 'RECIPIENT' ? answered(readCollection(api, shipmentId), readProblem) : Promise.resolve(null),
      ])
      if (mine !== seq.current) return
      const leg = (valueOf(legs) ?? []).find((each) => each.shipmentId === shipmentId) ?? null
      const next: Reads = { shipment, transport: valueOf(transport), holds: valueOf(holds), leg, travelFailed: failedOf(transport), holdsFailed: failedOf(holds), legFailed: failedOf(legs), ready: more.ready, targets: more.targets, moreFailed: more.failed, collection: collection ? valueOf(collection) : null, collectionFailed: collection ? failedOf(collection) : null }
      readsRef.current = next // owr-gh-s2-press-after-typing: an act that waited for a save goes with this read at once
      setReads(next)
    } catch (error) {
      if (mine === seq.current) setFailed(readProblem(error))
    }
  }, [api, shipmentId, rights.plan])

  useEffect(() => {
    void load()
  }, [load])

  // Held, or let go, by somebody else (or by a payment) while the window is open: it says so by itself.
  useLive(
    (change) => {
      const anew = movesCredit(change) ? holdOf(readsRef.current?.holds ?? null)?.yes : (change.type === 'shipment.hold_placed' || change.type === 'shipment.hold_released') && touchesShipment(change, shipmentId)
      if (anew) void load()
    },
    () => void load(),
  )

  const addedWord = useAddedWord(reads, holdOf(reads?.holds ?? null)?.yes?.added ?? null)
  const door = useDoor({ busy, reload: () => load() })
  // "Yes, let it go" / "Ask for a yes" on the app's own hold for credit.
  const credit = useCreditYes(
    reads ? { id: reads.shipment.id, number: reads.shipment.number, customer: reads.shipment.party.legalName } : null,
    holdOf(reads?.holds ?? null),
    rights.send,
    () => {
      onChanged?.()
      void load()
    },
  )

  /**
   * One act: busy, then everything is read again and the host is told; a refusal stays in the window in the Warehouse's words. A
   * refusal that may be passed opens "Do it anyway…" for `again` (the act's own words and its resend); `atTheDoor` asks for "It left".
   */
  const run = async (work: (shipment: Shipment) => Promise<unknown>, done?: string, again?: Again, atTheDoor?: (error: unknown) => boolean): Promise<boolean> => {
    // owr-gh-s2-press-after-typing (F7): pressed while a typed field saves, the act waits for that save (never on the version before it).
    if (saving.current) await saving.current
    return runNow(work, done, again, false, atTheDoor)
  }

  /** The act itself; `field`: a typed field's save, which never holds the acts (see `save`). */
  const runNow = async (work: (shipment: Shipment) => Promise<unknown>, done: string | undefined, again: Again | undefined, field: boolean, atTheDoor?: (error: unknown) => boolean): Promise<boolean> => {
    const now = readsRef.current
    if (!now || busyRef.current) return false
    if (!field) holdActs(true)
    setProblem(null)
    try {
      await work(now.shipment)
      if (done) toast(done, 'success')
      onChanged?.()
      addedWord(holdOf(now.holds)?.yes?.added ?? 0)
      await load()
      return true
    } catch (error) {
      // The door's own question first ("It left"); every other act's warnings open "Do it anyway…".
      const atDoor = atTheDoor?.(error) ?? false
      const passable = atDoor ? null : overrideWarningsOf(error) // owr-ov-d1 (BLOCKS D15)
      // owr-gh-s2-ship-window (glitch hunt F2): a warned answer may come after part of the act went through — Ship it on a DRAFT packs it
      // first, then the ship is warned — so the shipment is read again (and the host told): the next press ships the PACKED shipment at
      // its new version, never a 409 "changed meanwhile" on the stale DRAFT.
      if (atDoor || passable) {
        onChanged?.()
        void load()
      }
      if (atDoor) return false
      if (passable && again) setLeaving({ warnings: passable, ...again })
      else {
        const said = writeProblem(error, locale)
        setProblem({ key: said.key, detail: said.detail ?? null })
        if (said.reload) void load()
      }
      return false
    } finally {
      if (!field) holdActs(false)
    }
  }

  /**
   * owr-gh-s2-press-after-typing (F7): a typed field's save (on blur), one after another — each at the version the one before it left.
   * The acts stay pressable meanwhile; one pressed waits for the saves (`run`).
   */
  /** True: saved. */
  const save = (work: (shipment: Shipment) => Promise<unknown>, done?: string): Promise<boolean> => {
    const mine = (saving.current ?? Promise.resolve(true)).then(() => runNow(work, done, undefined, true))
    saving.current = mine
    void mine.finally(() => {
      if (saving.current === mine) saving.current = null
    })
    return mine
  }

  /** owr-b-68 (BLOCKS D26, D27): Pack; parcels not weighed or carton marks not current ask why, then Pack again with the reason. */
  const packIt = (override?: OverrideInput) =>
    void run((row) => markPacked(api, row.id, row.version, override), t('done.packed'), { words: s('step.pack'), run: (next) => packIt(next) }).then((ok) => {
      if (ok) setLeaving(null)
    })

  /**
   * owr-b-69 (BLOCKS D47): Undo delivered… / Undo returned… — sent without a reason; the API's 409 override/DELIVERY_UNDO opens "Do it
   * anyway…" with the act's own words, whose press sends it again with the reason; a hard stop stays in the window in the API's words.
   */
  const undoIt = (override?: OverrideInput) =>
    void run((row) => undoDelivered(api, row.id, row.version, override, newIdempotencyKey()), s('notice.deliveryUndone', { number: reads?.shipment.number ?? '' }), { words: s(undoGoKey('delivered', reads?.shipment.status ?? null)), run: (next) => undoIt(next) }).then((ok) => {
      if (ok) setLeaving(null)
    })

  /** Ship it: `seenDue` — the window showed the payment's yellow line before the press (the row's at-once press did not). */
  const ship = async (seenDue: boolean, passed: Passed = {}, again = false) => {
    const { override } = passed
    let sent: readonly OrderWarningKind[] = []
    const ok = await run(async (shipment) => {
      let version = shipment.version
      // A draft is packed first (the Warehouse's pack, then its ship): the design's "Ship it now".
      if (shipment.status === 'DRAFT') {
        // owr-b-68 (D26, D27): the reason given for Ship covers its pack too (pack without weights / marks)
        await markPacked(api, shipment.id, version, override)
        version = (await getShipment(api, shipment.id)).version
      }
      // The payment's line was read before the press (the shipment read's paymentDue) or after a 409: the press goes on with it.
      // Only what the window showed before the FIRST press, and then what the question asked: a price that was refused meanwhile is asked too.
      sent = again ? (passed.overrides ?? []) : seenDue ? leavingAsksOf(shipment) : []
      const overrides: OrderWarningKind[] = [...sent]
      await shipShipment(api, shipment.id, version, { ...(overrides.length > 0 ? { overrides } : {}), ...(override ? { override } : {}) })
    }, undefined, undefined, (error) => door.ask(error, { id: shipmentId, number: readsRef.current?.shipment.number ?? '', customer: readsRef.current?.shipment.party.legalName }, (next) => void ship(seenDue, next, true), { ...passed, ...(sent.length > 0 ? { overrides: sent } : {}) }))
    if (ok) {
      const gone = readsRef.current?.shipment
      if (gone) saidLeft([{ id: gone.id, number: gone.number, version: gone.version }])
      door.close()
      setLeaving(null)
      onClose()
    }
    return ok
  }

  /**
   * owr-s3-10b: Mark delivered in ONE press — the Warehouse's own status event (DELIVERED, now, by the person: `POST …/own-transport/
   * events`, shipping.manage), the design's toast. Over a carrier's labels the server asks why: the order tab's window asks it.
   * owr-b-75 (BLOCKS D48; the look walk 12-04): a stop the person may pass (409 override/…: DELIVERED_AT_OUR_WAREHOUSE before Send on)
   * opens the window's ONE "Do it anyway…" with Mark delivered as its act, which sends the event again with the reason — never a refusal.
   */
  /** It says which one, with Undo for who may take a delivery back. */
  const saidDelivered = (shipment: Pick<Shipment, 'id' | 'number'>): void => {
    const message = t('done.delivered', { number: shipment.number })
    if (undoMayOf('DELIVERED', session.permissions) === null) return void toast(message, 'success')
    doneWithUndo({
      message,
      undone: s('notice.deliveryUndone', { number: shipment.number }),
      undo: async (undoKey) => void (await undoDelivered(api, shipment.id, null, undoArrivalWith(l('undo.reason')), undoKey)),
      refusal: (error) => {
        const said = writeProblem(error)
        return said.detail ?? s(said.key)
      },
      onAnswer: () => onChanged?.(),
    })
  }
  const deliver = async (override?: OverrideInput): Promise<'done' | 'reason' | 'asked' | 'refused'> => {
    if (saving.current) await saving.current // owr-gh-s2-press-after-typing (F7)
    const now = readsRef.current
    if (!now || busyRef.current) return 'refused'
    holdActs(true)
    setProblem(null)
    try {
      await typeStatus(api, now.shipment.id, { version: now.shipment.version, status: 'DELIVERED', ...(override ? { override } : {}) }, newIdempotencyKey())
      saidDelivered(now.shipment)
      onChanged?.()
      return 'done'
    } catch (error) {
      if (reasonAsked(error)) return 'reason'
      const passable = overrideWarningsOf(error)
      if (passable) {
        setLeaving({ warnings: passable, words: t('foot.delivered'), run: (next) => void deliver(next).then(delivered) })
        return 'asked'
      }
      const said = writeProblem(error, locale)
      setProblem({ key: said.key, detail: said.detail ?? null })
      void load()
      return 'refused'
    } finally {
      holdActs(false)
    }
  }
  /** owr-b-75: 'asked' keeps the window (its "Do it anyway…" is open); 'done' and 'reason' close it. */
  const delivered = (outcome: 'done' | 'reason' | 'asked' | 'refused'): boolean => {
    if (outcome === 'refused' || outcome === 'asked') return false
    // Who opened it has the window that asks why; else it stands here.
    if (outcome === 'reason' && !onMarkDelivered) {
      setAsksWhy(true)
      return true
    }
    onClose()
    if (outcome === 'reason') onMarkDelivered?.()
    return true
  }

  // The row's "Ship it" / "Mark delivered": at once, when the shipment is read (React runs an effect twice in development: once).
  useEffect(() => {
    if (drawn !== 'wait' || !reads || fired.current) return
    fired.current = true
    if (!deliverAtOnce && packs && needsPacking(reads)) {
      setPacking(true)
      setDrawn('shown')
      return
    }
    setDrawn('running')
    if (deliverAtOnce)
      void deliver().then((outcome) => {
        if (!delivered(outcome)) setDrawn('shown')
      })
    else
      void ship(false).then((ok) => {
        if (!ok) setDrawn('shown')
      })
  }, [drawn, reads]) // once, when read

  // Delivered, typed over a carrier's labels: the Warehouse's own window asks why.
  if (asksWhy && reads)
    return (
      <ShipmentTransportDoor
        shipmentId={shipmentId}
        version={reads.shipment.version}
        can={depthAbilitiesOf(session.permissions)}
        open="delivered"
        onChanged={() => {
          saidDelivered(reads.shipment)
          onChanged?.()
        }}
        onClose={onClose}
      />
    )
  if (drawn === 'running' || (drawn === 'wait' && !failed)) return null
  if (packing && reads) return <PackWindow target={{ kind: 'shipment', shipmentId, name: reads.shipment.number }} onClose={onClose} {...(onChanged ? { onDone: onChanged } : {})} />

  const shipment = reads?.shipment ?? null
  const phase = shipment ? phaseOf(shipment.status) : 'done'
  const hold = holdOf(reads?.holds ?? null)
  const held = hold !== null || reads?.holds?.held === true
  const carrier = shipment ? carrierOf(shipment, reads?.transport ?? null) : { chip: null, other: null }
  const leg = reads?.leg ?? null
  const atOurWarehouse = leg?.state === 'AT_OUR_WAREHOUSE'
  // owr-s3-15 (D1; ship.js:29 shChip): a shipment that left wears the order's life chip; any other state its own words on a line chip.
  const life = shipment ? chipLifeOf(shipment.status, atOurWarehouse) : null
  const toOurWarehouse = leg !== null && leg.state === 'ON_THE_WAY'
  // Goods that wait for a yes to the credit alone change as a draft does: a piece added by mistake comes off again, and fewer pieces need no yes.
  const forYes = waitsForCreditOnly((reads?.holds?.holds ?? []).filter((entry) => entry.inForce))
  const may = mayOf(phase, held && !forYes, rights)
  const parcels = shipment ? parcelsOf(shipment, reads?.transport ?? null) : []
  const day = (at: string) => formatDate(at, { locale })
  const orders = shipment ? Math.max(1, shipment.salesOrders?.length ?? 1) : 0
  const subtitle = shipment
    ? [
        shipment.party.legalName,
        t('sub.pieces', { count: shipment.garments }),
        t('sub.orders', { count: orders }),
        t('sub.parcels', { count: shipment.parcels.length }),
        ...(shipment.shippedAt ? [t('sub.left', { day: day(shipment.shippedAt) })] : []),
        ...(reads?.transport?.shipment.expectedDeliveryAt && phase !== 'done' ? [t('sub.expected', { day: day(reads.transport.shipment.expectedDeliveryAt) })] : []),
        ...(leg?.arrivedAt ? [t('sub.arrived', { day: day(leg.arrivedAt) })] : []),
        ...(shipment.deliveredAt ? [t('sub.delivered', { day: day(shipment.deliveredAt) })] : []),
      ].join(' · ')
    : ''
  const place = !shipment ? '' : leg ? t('travel.ourWarehouse', { name: leg.warehouse.name }) : t('travel.customer', { name: shipment.party.legalName })
  const ref = shipment ? { id: shipment.id, number: shipment.number } : null
  const numbers = shipment ? (shipment.salesOrders && shipment.salesOrders.length > 0 ? shipment.salesOrders.map((order) => order.number) : [shipment.salesOrder.number]) : []
  // ship.js shipModal: the payment that is due is said on a draft or a packed shipment BEFORE the press (the read's paymentDue), or after a 409.
  const asked: readonly OrderWarningKind[] = shipment && dueSeenOf(phase, leavingAsksOf(shipment).length > 0) ? leavingAsksOf(shipment) : []
  const owing = asked.includes('PAYMENT_DUE_AT_SHIP') ? numbers : null

  const model: ShipmentWindowModel = {
    open,
    state: failed ? 'failed' : shipment ? 'ready' : 'reading',
    readProblem: failed,
    number: shipment?.number ?? '',
    subtitle,
    head: shipment ? headOf(shipment.status, atOurWarehouse) : { tone: 'slate', icon: 'draft' },
    chip: life ? { life } : { words: shipment ? s(`status.${shipment.status}`) : '' },
    hold: hold ? { by: hold.by, why: hold.why, mayLift: hold.mayLift, yes: hold.yes ? { of: hold.yes, state: credit.state } : null } : null,
    owing,
    asked,
    shipmentId,
    // owr-s3-17: "No carrier yet" is said only when how it travels was READ; its "You can ship" never beside a hold
    noCarrier: reads?.travelFailed || held ? null : noCarrierOf(phase, carrier, rights),
    problem,
    place,
    carrier,
    eta: dayOf(reads?.transport?.shipment.expectedDeliveryAt ?? null),
    parcels,
    more: shipment && may.edit ? moreOrdersOf(shipment, reads?.ready ?? []) : [],
    pictures,
    drafts: may.edit ? draftsOf(reads?.targets ?? null) : [],
    moreFailed: may.edit ? (reads?.moreFailed ?? null) : null,
    travelFailed: reads?.travelFailed ?? null,
    holdsFailed: reads?.holdsFailed ?? null,
    legFailed: reads?.legFailed ?? null,
    // owr-s2-collect: shipping.manage records it; the signed DDT is a file of the shipment (files.upload)
    collection: collectionOf(reads?.collection ?? null, { manage: rights.send, upload: session.permissions.includes('files.upload') }),
    collectionFailed: reads?.collectionFailed ?? null,
    // Held for a yes to the credit it changes as a draft does, but nothing goes into a parcel until the hold is gone: no button that is always refused.
    may: { ...may, boxes: may.edit && !held },
    // Held for the credit limit alone, packed goods with their paper answer the press: the yes is asked, or somebody said no.
    foot: footOf(phase, { held: held && !(phase === 'packed' && !noPaperOf(reads) && forYes), rights, toOurWarehouse, arrivedMay: toOurWarehouse && leg?.may.arrived === true, deliveredMay: onMarkDelivered !== undefined, warnings: null, undo: shipment ? undoMayOf(shipment.status, session.permissions) : null /* owr-b-69 */, legUnknown: Boolean(reads?.legFailed), packs, noPaper: noPaperOf(reads) }),
    href: ref && session.company ? shipmentHref(prefix, session.company.id, ref) : null,
    docsHref: ref && session.company ? shipmentTabHref(prefix, session.company.id, ref, 'documents') : null,
    busy,
  }

  const key = () => newIdempotencyKey()
  const carrierAct = (chip: CarrierChip) => {
    const write = carrierWriteOf(chip)
    void run((row) => (write.kind === 'recipient' ? updateShipment(api, row.id, { version: row.version, transportBy: 'RECIPIENT' }) : arrangeTransport(api, row.id, { version: row.version, mode: write.mode, carrierName: write.carrierName }, key())))
  }
  /** owr-s2-collect: one part of the collection, at the shipment's version (the server keeps the plate in capitals). */
  const collect = (body: CollectionWrite) => save((row) => recordCollection(api, row.id, { version: row.version, ...body }, key()), t('collect.saved'))
  return (
    <>
    <ShipmentWindowView
      model={model}
      actions={{
        onClose: () => {
          if (!busy) onClose()
        },
        onRetry: () => void load(),
        onCarrier: carrierAct,
        onEta: (value) => save((row) => setExpectedArrival(api, row.id, { version: row.version, expectedDeliveryAt: etaOf(value) }, key())),
        onTracking: (parcelId, number) => save((row) => typeTrackingNumber(api, row.id, { version: row.version, parcels: [{ parcelId, trackingNumber: number === '' ? null : number }] }, key())),
        onAddParcel: () => void run((row) => addParcel(api, row.id, row.version)),
        onMoveLine: (lineId, parcelId) => void run((row) => placeLine(api, row.id, lineId, row.version, parcelId)),
        onTakeOff: (lineId) => void run((row) => removeLine(api, row.id, lineId, row.version)),
        onSplit: (lineIds) => {
          let made: { readonly id: string; readonly number: string } | undefined
          let count = 0
          let boxed = false
          void run(async (row) => {
            const gone = row.lines.filter((line) => lineIds.includes(line.id))
            const lines = gone.map((line) => ({ lineId: line.id, quantity: line.quantity }))
            boxed = gone.some((line) => line.parcelId !== null)
            count = lines.reduce((sum, line) => sum + line.quantity, 0)
            made = (await splitByHand(api, row.id, { version: row.version, reason: 'OTHER', lines }, key()))[0]
          }).then((ok) => {
            const part = made
            if (!ok || !part) return
            doneWithUndo({
              message: t('done.split', { count, number: part.number }),
              // They come back beside the boxes, not into them.
              undone: t(boxed ? 'done.splitBackBox' : 'done.splitBack'),
              undo: async (undoKey) => {
                const [now, whole] = await Promise.all([getShipment(api, part.id), getShipment(api, shipmentId)])
                await mergeShipment(api, part.id, { version: now.version, intoShipmentId: whole.id, intoVersion: whole.version, words: null }, undoKey)
              },
              onAnswer: () => {
                onChanged?.()
                void load()
              },
            })
          })
        },
        // owr-gh-s2-ship-window (glitch hunt F3): overs (409 override/SHIP_OVER_ORDERED) open "Do it anyway…" for THIS Add — its own words and
        // its resend with the reason — never the fallback Ship ("Mark handed over" would pack and may ship instead of adding).
        onAdd: (order: MoreOrder) => {
          const addIt = (override?: OverrideInput) =>
            void run((row) => addLines(api, row.id, row.version, [...order.cells], override), t('done.added', { count: order.pieces }), { words: t('more.add', { count: order.pieces }), run: (next) => addIt(next) }).then((ok) => {
              if (ok) setLeaving(null)
            })
          addIt()
        },
        onMerge: (draftId) =>
          void run(async (row) => {
            const other = await getShipment(api, draftId)
            await mergeShipment(api, draftId, { version: other.version, intoShipmentId: row.id, intoVersion: row.version, words: null }, key())
          }, t('done.merged')),
        credit: credit.actions,
        onHold: (why) => void run((row) => placeHold(api, row.id, { reason: 'OTHER', words: why }, key()), t('done.held')),
        onLift: (why) => void run((row) => (hold ? releaseHold(api, row.id, hold.id, why, key()) : Promise.resolve(null)), t('done.lifted')),
        onCancel: (why) =>
          void run((row) => cancelShipment(api, row.id, row.version, why), t('done.cancelled', { number: shipment?.number ?? '' })).then((ok) => {
            if (ok) onClose()
          }),
        onPack: () => packIt(),
        onUnpack: () => void run((row) => unpack(api, row.id, row.version), t('done.unpacked')),
        onUndo: () => undoIt(), // owr-b-69 (BLOCKS D47)
        collect: {
          onWrite: collect,
          // the scan or photo uploaded as a file of the shipment first, then named by ONE PUT
          onSignedDdt: (file) =>
            void run(async (row) => {
              const fileId = await uploadSignedDdt(api, { id: row.id, companyId: row.companyId }, file)
              await recordCollection(api, row.id, { version: row.version, signatureFileId: fileId }, key())
            }, t('collect.attached')),
          onOpenDdt: () => {
            if (!shipment) return
            void signedDdtLink(api, shipment.id).then(openPresigned, (error: unknown) => {
              const said = writeProblem(error, locale)
              setProblem({ key: said.key, detail: said.detail ?? null })
            })
          },
        },
        onAct: () => {
          const act = model.foot.act
          if (!act) return
          if (act.kind === 'pack' || act.kind === 'paper') setPacking(true)
          else if (act.kind === 'ship') void ship(true)
          else if (act.kind === 'arrived' && leg)
            void run(() => markArrived(api, leg.shipmentId, leg.version), t('done.arrived')).then((ok) => {
              if (ok) onClose()
            })
          else if (act.kind === 'delivered' && onMarkDelivered) void deliver().then(delivered)
        },
      }}
    />
    {door.window}
    {credit.windows}
    <DoItAnywayWindow
      open={leaving !== null}
      onClose={() => setLeaving(null)}
      warnings={leaving?.warnings ?? []}
      act={{ words: leaving?.words ?? s('step.handOver'), run: (override) => leaving?.run(override), busy }}
    />
    </>
  )
}
