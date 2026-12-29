import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import type { ReadyOrder, Shipment } from '../api'
import type { Transport } from '../booking/api'
import type { Holds } from '../holds/api'
import type { MoveTargets } from '../queue/move/api'
import { answered, carrierOf, carrierWriteOf, chipLifeOf, dayOf, draftsOf, dueSeenOf, etaOf, failedOf, footOf, headOf, holdOf, mayOf, MORE_NOT_ASKED, moreOrdersOf, moreReadOf, noCarrierOf, parcelsOf, phaseOf, splitOk, valueOf } from './model'

/**
 * owr-s3-5 step 2 (prototype ship.js shipModal; plan.md "a second door"; PL-review OVR B4) — the shipment window, pure: the state, the
 * carrier chips and what each writes on the Warehouse's own commands, the parcels with their pieces, what may still go on it, the hold,
 * "No carrier yet", and the foot's ONE next step by the two rights (plan · pack and send). Made-up data only.
 */

const SEND = { plan: true, send: true }
const PLAN = { plan: true, send: false }

const line = (id: string, parcelId: string | null, salesOrderId: string, quantity = 1, size = '50'): Shipment['lines'][number] => ({
  id,
  version: 1,
  parcelId,
  workOrderId: 'wo-1',
  workOrderNumber: 'WO-1',
  batchNumber: null,
  workOrderSizeId: `wos-${id}`,
  salesOrderLineId: `sol-${id}`,
  salesOrderId,
  styleId: 'st-1',
  styleCode: 'DEMO-JKT-01',
  styleName: 'Demo jacket',
  colourwayId: 'cw-1',
  colourwayCode: 'NER',
  colourwayName: 'Nero',
  size,
  quantity,
  serialTracked: false,
  serials: [],
})
const parcel = (id: string, seq: number): Shipment['parcels'][number] => ({ id, version: 1, seq, grossWeightKg: null, lengthCm: null, widthCm: null, heightCm: null, trackingNumber: null, labelledAt: null, garments: 0 })
const shipment = (over: Partial<Shipment> = {}): Pick<Shipment, 'parcels' | 'lines' | 'salesOrders' | 'salesOrder' | 'salesOrderId' | 'partyId' | 'transportBy' | 'carrierName' | 'carrierCode'> => ({
  parcels: [parcel('p-1', 1), parcel('p-2', 2)],
  lines: [line('l-1', 'p-1', 'so-1', 2), line('l-2', 'p-1', 'so-2', 2), line('l-3', 'p-2', 'so-1', 1, '52'), line('l-4', null, 'so-2')],
  salesOrders: [
    { id: 'so-1', number: 'SO-2026-0041', customerRef: null, status: 'IN_PRODUCTION' },
    { id: 'so-2', number: 'SO-2026-0043', customerRef: null, status: 'IN_PRODUCTION' },
  ],
  salesOrder: { number: 'SO-2026-0041', customerRef: null, status: 'IN_PRODUCTION' },
  salesOrderId: 'so-1',
  partyId: 'party-1',
  transportBy: 'CARRIER',
  carrierName: null,
  carrierCode: null,
  ...over,
})

describe('the shipment window: state and head', () => {
  it('a draft, packed, on its way, done; the head tile follows ship.js SH_STATE (at our warehouse: the warehouse tile)', () => {
    expect(phaseOf('DRAFT')).toBe('draft')
    expect(phaseOf('PACKED')).toBe('packed')
    expect(phaseOf('SHIPPED')).toBe('shipped')
    expect(phaseOf('DELIVERED')).toBe('done')
    expect(phaseOf('CANCELLED')).toBe('done')
    expect(headOf('DRAFT', false)).toEqual({ tone: 'slate', icon: 'draft' })
    expect(headOf('PACKED', false)).toEqual({ tone: 'violet', icon: 'packed' })
    expect(headOf('SHIPPED', false)).toEqual({ tone: 'emerald', icon: 'shipped' })
    expect(headOf('SHIPPED', true)).toEqual({ tone: 'slate', icon: 'warehouse' })
    expect(headOf('DELIVERED', false)).toEqual({ tone: 'emerald', icon: 'delivered' })
  })

  it('owr-s3-15 (D1; ship.js:29 shChip): a shipment that left wears the order\'s life; a state only a shipment has wears none', () => {
    expect(chipLifeOf('SHIPPED', false)).toBe('SHIPPED')
    expect(chipLifeOf('SHIPPED', true)).toBe('AT_OUR_WAREHOUSE')
    expect(chipLifeOf('DELIVERED', false)).toBe('DELIVERED')
    expect(chipLifeOf('DELIVERED', true)).toBe('AT_OUR_WAREHOUSE')
    for (const status of ['DRAFT', 'PACKED', 'RETURNED', 'CANCELLED'] as const) expect(chipLifeOf(status, false), status).toBeNull()
  })

  it('owr-s3-15: the container hands the life, or the Warehouse\'s own word of the state; "At our warehouse" is the life chip\'s word', () => {
    const container = readFileSync(new URL('./ShipmentWindow.tsx', import.meta.url), 'utf8')
    expect(container).toContain('const life = shipment ? chipLifeOf(shipment.status, atOurWarehouse) : null')
    expect(container).toContain("chip: life ? { life } : { words: shipment ? s(`status.${shipment.status}`) : '' },")
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale]['shipment-window']?.['chip.atWarehouse'], locale).toBeUndefined()
      expect(CATALOGUE[locale]['order-life']?.['life.AT_OUR_WAREHOUSE'], locale).toBeTruthy()
    }
  })
})

describe('who carries it', () => {
  it('the chip it has now: the customer collects · our own driver · a carrier by name · another carrier kept by its own name · none', () => {
    expect(carrierOf({ transportBy: 'RECIPIENT', carrierName: null, carrierCode: null }, null)).toEqual({ chip: 'CUSTOMER', other: null })
    expect(carrierOf({ transportBy: 'CARRIER', carrierName: null, carrierCode: null }, { arrangement: 'OWN_VAN' })).toEqual({ chip: 'OWN', other: null })
    expect(carrierOf({ transportBy: 'CARRIER', carrierName: 'gls', carrierCode: null }, { arrangement: 'MANUAL_CARRIER' })).toEqual({ chip: 'GLS', other: null })
    expect(carrierOf({ transportBy: 'CARRIER', carrierName: 'BRT', carrierCode: 'brt' }, { arrangement: 'CARRIER' })).toEqual({ chip: null, other: 'BRT' })
    expect(carrierOf({ transportBy: 'CARRIER', carrierName: null, carrierCode: null }, { arrangement: 'CARRIER' })).toEqual({ chip: null, other: null })
  })

  it('a chip writes on the Warehouse commands: own transport (our van, a carrier by hand) or the customer collects', () => {
    expect(carrierWriteOf('OWN')).toEqual({ kind: 'arrange', mode: 'OWN_VAN', carrierName: null })
    expect(carrierWriteOf('DHL')).toEqual({ kind: 'arrange', mode: 'MANUAL_CARRIER', carrierName: 'DHL' })
    expect(carrierWriteOf('CUSTOMER')).toEqual({ kind: 'recipient' })
  })

  it('"No carrier yet": before it leaves, after it left; never for a planner, never once chosen', () => {
    const none = { chip: null, other: null }
    expect(noCarrierOf('draft', none, SEND)).toBe('before')
    expect(noCarrierOf('shipped', none, SEND)).toBe('after')
    expect(noCarrierOf('done', none, SEND)).toBeNull()
    expect(noCarrierOf('draft', none, PLAN)).toBeNull()
    expect(noCarrierOf('draft', { chip: 'GLS', other: null }, SEND)).toBeNull()
  })

  it('the expected arrival: the date field\'s day as noon UTC; blank clears it', () => {
    expect(etaOf('2026-12-04')).toBe('2026-12-04T12:00:00.000Z')
    expect(etaOf('')).toBeNull()
    expect(dayOf('2026-12-04T12:00:00.000Z')).toBe('2026-12-04')
    expect(dayOf(null)).toBe('')
  })
})

describe('the parcels', () => {
  it('each parcel with its pieces and how many orders share the box; the pieces in no parcel last; the tracking number as told', () => {
    const transport = { parcels: [{ id: 'p-1', seq: 1, label: null, typed: { number: 'GLS-EXAMPLE-1', url: null }, may: { allowed: true, refusal: null } }] } as unknown as Pick<Transport, 'parcels'>
    const boxes = parcelsOf(shipment(), transport)
    expect(boxes.map((box) => [box.seq, box.pieces, box.orders, box.tracking, box.trackingMay])).toEqual([
      [1, 4, 2, 'GLS-EXAMPLE-1', true],
      [2, 1, 1, '', false],
      [null, 1, 1, '', false],
    ])
    expect(boxes[0]!.rows[0]).toEqual({ lineId: 'l-1', order: 'SO-2026-0041', label: 'DEMO-JKT-01 · Nero · 50', quantity: 2 })
    expect(parcelsOf(shipment({ parcels: [], lines: [] }), null)).toHaveLength(1)
  })

  it('Move to a new shipment: some pieces, never all', () => {
    expect(splitOk(new Set(['l-1']), 4)).toBe(true)
    expect(splitOk(new Set(), 4)).toBe(false)
    expect(splitOk(new Set(['l-1', 'l-2', 'l-3', 'l-4']), 4)).toBe(false)
  })
})

describe('what may still go on it', () => {
  it('the same customer\'s orders with ready pieces that may join (the read\'s verdict), each with what it adds', () => {
    const ready = (salesOrderId: string, partyId: string, shippable: number, allowed: boolean | null): ReadyOrder =>
      ({ salesOrderId, number: `SO-${salesOrderId}`, partyId, shipsWith: allowed === null ? null : { allowed, why: null }, cells: [{ workOrderSizeId: `wos-${salesOrderId}`, shippable, styleName: 'Demo jacket' }] }) as unknown as ReadyOrder
    const more = moreOrdersOf(shipment(), [ready('so-1', 'party-1', 2, null), ready('so-9', 'party-1', 3, true), ready('so-8', 'party-1', 3, false), ready('so-7', 'party-2', 3, true), ready('so-6', 'party-1', 0, true)])
    expect(more.map((order) => [order.salesOrderId, order.pieces, order.onIt])).toEqual([
      ['so-1', 2, true],
      ['so-9', 3, false],
    ])
    expect(more[1]!.cells).toEqual([{ workOrderSizeId: 'wos-so-9', quantity: 3 }])
    // owr-s3-fin2 (audit row 27; ship.js:180 "SO · subject"): the order in a few words, as Ready to ship names it
    expect(more.map((order) => order.title)).toEqual(['Demo jacket', 'Demo jacket'])
  })
})

describe('the hold and the foot', () => {
  it('a payment that is due: said BEFORE Ship it on a draft or a packed shipment (the read\'s paymentDue); never once it left', () => {
    expect(dueSeenOf('draft', true)).toBe(true)
    expect(dueSeenOf('packed', true)).toBe(true)
    expect(dueSeenOf('shipped', true)).toBe(false)
    expect(dueSeenOf('draft', undefined)).toBe(false)
  })

  it('the hold in force: who, why, and whether this reader may lift it', () => {
    const holds = { holds: [{ id: 'h-1', inForce: false, placedBy: 'A', words: 'old', mayRelease: true }, { id: 'h-2', inForce: true, placedBy: 'Demo Person', words: 'The customer asked to wait', mayRelease: false }] } as unknown as Pick<Holds, 'holds'>
    expect(holdOf(holds)).toEqual({ id: 'h-2', by: 'Demo Person', why: 'The customer asked to wait', mayLift: false })
    expect(holdOf(null)).toBeNull()
  })

  it('what may change: a draft not held → its pieces; draft or packed → carrier, hold, cancel; numbers until delivered (pack and send)', () => {
    expect(mayOf('draft', false, SEND)).toEqual({ edit: true, open: true, track: true })
    expect(mayOf('draft', true, SEND)).toEqual({ edit: false, open: true, track: true })
    expect(mayOf('packed', false, PLAN)).toEqual({ edit: false, open: true, track: false })
    expect(mayOf('shipped', false, SEND)).toEqual({ edit: false, open: false, track: true })
    expect(mayOf('done', false, SEND)).toEqual({ edit: false, open: false, track: false })
  })

  it('the foot: Mark as packed + Ship it now · Unpack + Ship it · It arrived / Mark delivered · a planner reads who sends · held: Close', () => {
    const input = { held: false, rights: SEND, toOurWarehouse: false, arrivedMay: false, deliveredMay: true, warnings: null }
    expect(footOf('draft', input)).toEqual({ act: { kind: 'ship', words: 'shipNow' }, more: 'pack', planner: false })
    // who packs has the one window: Pack… on a draft, Make the paper… on a packed one without its note
    expect(footOf('draft', { ...input, packs: true })).toEqual({ act: { kind: 'pack' }, more: null, planner: false })
    expect(footOf('draft', { ...input, packs: true, held: true })).toEqual({ act: null, more: null, planner: false })
    expect(footOf('packed', { ...input, packs: true, noPaper: true })).toEqual({ act: { kind: 'paper' }, more: 'unpack', planner: false })
    expect(footOf('packed', { ...input, packs: true })).toEqual({ act: { kind: 'ship', words: 'ship' }, more: 'unpack', planner: false })
    expect(footOf('packed', input)).toEqual({ act: { kind: 'ship', words: 'ship' }, more: 'unpack', planner: false })
    expect(footOf('packed', { ...input, warnings: ['PAYMENT_DUE_AT_SHIP'] })).toEqual({ act: { kind: 'ship', words: 'anyway' }, more: 'unpack', planner: false })
    expect(footOf('shipped', input)).toEqual({ act: { kind: 'delivered' }, more: null, planner: false })
    expect(footOf('shipped', { ...input, toOurWarehouse: true, arrivedMay: true })).toEqual({ act: { kind: 'arrived' }, more: null, planner: false })
    expect(footOf('draft', { ...input, held: true })).toEqual({ act: null, more: null, planner: false })
    expect(footOf('draft', { ...input, rights: PLAN })).toEqual({ act: null, more: null, planner: true })
    expect(footOf('done', input)).toEqual({ act: null, more: null, planner: false })
  })
})

// ---- owr-s3-10 (S3 look round W2: W2-4, W2-5; prototype ship.js:173-187, v2.css; owr-b-13 13.2) ----
describe('owr-s3-10: the shipment window as the design draws it', () => {
  const view = readFileSync(new URL('./view/ShipmentWindowView.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./window.css', import.meta.url), 'utf8')

  it('ship.js:182 the notes (on hold · a payment that is due · No carrier yet) are lib/note warn notes with the bold first sentence', () => {
    expect(view).toContain("<Note tone=\"warn\" icon={<Pause aria-hidden />} lead={t('hold.on')}>")
    expect(view).toContain("<Note tone=\"warn\" icon={<Landmark aria-hidden />} lead={t('owing.title')}>")
    expect(view).toContain("<Note tone=\"warn\" icon={<Truck aria-hidden />} lead={t('noCarrier.title')}>")
    expect(view).not.toContain('<Banner tone="warning"')
  })

  it('ship.js:186 — a shipment that left says Close beside its act, and the act wears the design\'s check', () => {
    // owr-s3-13 (owr-b-18 18.3): the foot holds its acts only — Close beside a shipped act; no Cancel on a draft / packed (window-frame test)
    expect(view).toContain("const left = act !== null && model.foot.act !== null && model.foot.act.kind !== 'ship'")
    expect(view).toContain("leave={left ? t('foot.close') : false}")
    expect(view).toContain(": <Check size={14} aria-hidden /> }")
  })

  it('v2.css:921 the sunken body · :696/:854 the pills · :884 the row cards · :933 the parcel box · :854 the 40-high fields', () => {
    expect(css).toMatch(/\.nds-modal > \.nds-modal-b:has\(> \.fw-wsh-body > \.fw-sw\) \{\s*background: var\(--nds-surface-sunken\);/)
    expect(css).toMatch(/\.fw-sw \.fw-sw-field \.fw-sw-pchip\.nds-btn \{\s*height: 34px;\s*padding: 0 13px;\s*border-radius: 17px;/)
    expect(css).toMatch(/\.fw-sw \.fw-sw-pchip\.nds-btn\[aria-pressed='true'\] \{\s*background: var\(--nds-primary-soft\);\s*border-color: var\(--nds-primary\);/)
    expect(css).toMatch(/\.fw-sw-row \{[^}]*padding: var\(--nds-space-8\) var\(--nds-space-10\);[^}]*border-radius: var\(--nds-radius-xl\);[^}]*background: var\(--nds-surface-raised\);/)
    expect(css).toMatch(/\.fw-sw-pcl \{[^}]*border-radius: var\(--nds-radius-2xl\);[^}]*background: var\(--nds-surface\);/)
    expect(css).toMatch(/\.fw-sw \.nds-field\.fw-sw-inp \{\s*height: 40px;/)
    expect(view.match(/fieldClassName="fw-sw-inp"/g)).toHaveLength(2)
  })
})

// ---- owr-s3-10b (the lead's decision 2026-11-30: follow the design, ship.js:109 shDelivered + app.js:192 toast "Saved.") ----
describe('owr-s3-10b: Mark delivered is ONE press', () => {
  const container = readFileSync(new URL('./ShipmentWindow.tsx', import.meta.url), 'utf8')

  it('the Warehouse\'s own status event, DELIVERED now by the person pressing; the design\'s toast; no window', () => {
    // owr-b-75 (pin moved): the same event, with the override when "Do it anyway…" sends it again (BLOCKS D48).
    // owr-gh-s2-press-after-typing (F7): the shipment as read after any typed field's save (`now`, readsRef), not the pressed render's.
    expect(container).toContain("await typeStatus(api, now.shipment.id, { version: now.shipment.version, status: 'DELIVERED', ...(override ? { override } : {}) }, newIdempotencyKey())")
    // What it says, Undo, and the window that asks why run in delivered.vitest.test.ts.
    expect(container).toContain('saidDelivered(now.shipment)')
    expect(container).toContain("useState<'wait' | 'running' | 'shown'>(shipAtOnce || deliverAtOnce ? 'wait' : 'shown')")
    expect(container).toContain("else if (act.kind === 'delivered' && onMarkDelivered) void deliver().then(delivered)")
    for (const [locale, words] of [['en', '{number} is delivered.'], ['it', '{number} è consegnata.']] as const) expect(CATALOGUE[locale]['shipment-window']?.['done.delivered'], locale).toBe(words)
  })

  it('over a carrier\'s labels the server asks why (B-OS-015, body/reason): then the order tab\'s window asks it; any other refusal shows the window', () => {
    expect(container).toContain("isApiError(error) && error.issues.some((issue) => issue.path === 'body/reason')")
    expect(container).toContain("if (reasonAsked(error)) return 'reason'")
    expect(container).toContain("if (outcome === 'reason') onMarkDelivered?.()")
  })

  // owr-b-75 (BLOCKS D48; the look walk of 12-04 on the look copy: SEED-SO-0112's row "Mark delivered" said "The shipment's state does not
  // allow it now." with the warning's words): a stop the person may pass opens the window's ONE "Do it anyway…", never a refusal.
  it('a passable stop (409 override/DELIVERED_AT_OUR_WAREHOUSE) opens "Do it anyway…" with Mark delivered as its act; its press sends the event again with the reason', () => {
    const deliver = container.slice(container.indexOf('const deliver = async'), container.indexOf('const delivered = '))
    expect(deliver).toContain('const deliver = async (override?: OverrideInput)')
    expect(deliver.indexOf("if (reasonAsked(error)) return 'reason'")).toBeLessThan(deliver.indexOf('const passable = overrideWarningsOf(error)'))
    expect(deliver).toContain("setLeaving({ warnings: passable, words: t('foot.delivered'), run: (next) => void deliver(next).then(delivered) })")
    expect(deliver).toContain("return 'asked'")
    // 'asked' keeps the window drawn (the at-once press shows it with its "Do it anyway…" open); only done or the order tab's reason close it.
    expect(container).toContain("if (outcome === 'refused' || outcome === 'asked') return false")
    expect(container).toContain('if (!delivered(outcome)) setDrawn(\'shown\')')
    for (const [locale, words] of [['en', 'Mark delivered'], ['it', 'Segna come consegnata']] as const) expect(CATALOGUE[locale]['shipment-window']?.['foot.delivered'], locale).toBe(words)
  })

  it('the words of a typed Delivered no longer say it never goes back: Undo delivered… takes it back, with a reason (D47)', () => {
    for (const locale of ['en', 'it'] as const) {
      const final = CATALOGUE[locale]['order-shipments']?.['door.status.deliveredFinal'] ?? ''
      expect(final, locale).not.toMatch(/never goes back|non torna indietro/)
      expect(final, locale).toContain(CATALOGUE[locale]['shipments']?.['action.undoDelivered'] ?? '(missing)')
    }
  })
})

// ---- owr-s3-17 (honest UI; look/S3.md re-shoot 4 "seen in the round": the look copy answered "Too many requests", and the window drew
// no "Put more on this shipment" and said nothing) ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-17: a failed "Put more on this shipment" read is kept, never turned into "nothing to add"', () => {
  const container = readFileSync(new URL('./ShipmentWindow.tsx', import.meta.url), 'utf8')
  const order = { salesOrderId: 'so-9', number: 'SO-2026-0049', partyId: 'party-1', shipsWith: null, cells: [{ workOrderSizeId: 'wos-9', shippable: 3 }] } as unknown as ReadyOrder
  const targets = { targets: [{ id: 'sh-45', number: 'SH-2026-0045', orders: [{ id: 'so-45', number: 'SO-2026-0045' }], garments: 2, verdicts: [] }] } as unknown as MoveTargets
  const problemOf = (error: unknown): string => `problem.read.${String(error)}`

  it('a read keeps its answer; a read that fails keeps WHY (the caller\'s words for it) and does not throw', async () => {
    expect(await answered(Promise.resolve([order]), problemOf)).toEqual({ value: [order] })
    expect(await answered(Promise.reject('rate_limited'), problemOf)).toEqual({ failed: 'problem.read.rate_limited' })
    // an empty answer is an answer: "nothing to add" is said only when the read said so
    expect(await answered(Promise.resolve([] as ReadyOrder[]), problemOf)).toEqual({ value: [] })
  })

  it('both reads answered: what they gave, nothing failed', () => {
    expect(moreReadOf({ value: [order] }, { value: targets })).toEqual({ ready: [order], targets, failed: null })
    expect(moreReadOf({ value: [] }, { value: { ...targets, targets: [] } as MoveTargets }).failed).toBeNull()
  })

  it('the ready orders failed: the reason is kept — the list is empty ONLY together with that reason; the other drafts still come', () => {
    const more = moreReadOf({ failed: 'problem.read.rate_limited' }, { value: targets })
    expect(more).toEqual({ ready: [], targets, failed: 'problem.read.rate_limited' })
    expect(draftsOf(more.targets)).toHaveLength(1)
  })

  it('the other drafts failed: the reason is kept; the ready orders still come. Both failed: the first reason', () => {
    expect(moreReadOf({ value: [order] }, { failed: 'problem.read.unavailable' })).toEqual({ ready: [order], targets: null, failed: 'problem.read.unavailable' })
    expect(moreReadOf({ failed: 'problem.read.rate_limited' }, { failed: 'problem.read.unavailable' })).toEqual({ ready: [], targets: null, failed: 'problem.read.rate_limited' })
  })

  it('a reader who may not plan, or a shipment that is no draft: the reads are not made, and nothing failed', () => {
    expect(MORE_NOT_ASKED).toEqual({ ready: [], targets: null, failed: null })
  })

  it('the container: the two reads go through `answered` with the Warehouse\'s read words; no failure is swallowed into an empty list', () => {
    expect(container).toContain('? Promise.all([answered(readyToShip(api, { salesOrderId: shipment.salesOrderId, together: true }), readProblem), answered(readMoveTargets(api, shipmentId), readProblem)]).then(([ready, targets]) => moreReadOf(ready, targets))')
    expect(container).toContain(': Promise.resolve(MORE_NOT_ASKED),')
    // owr-s2-collect: the collection's read follows, kept the same way
    // owr-gh-s2-press-after-typing (F7): the read is kept in `next` (and readsRef) before setReads(next).
    expect(container).toContain('ready: more.ready, targets: more.targets, moreFailed: more.failed, collection: collection ? valueOf(collection) : null, collectionFailed: collection ? failedOf(collection) : null }\n')
    expect(container).not.toContain('.catch(() => [] as ReadyOrder[])')
    expect(container).not.toMatch(/readyToShip\([^\n]*\.catch\(/)
    expect(container).not.toMatch(/readMoveTargets\([^\n]*\.catch\(/)
  })

  it('the window is told only where the group is offered (a draft the reader may change); Try again reads everything again', () => {
    expect(container).toContain('moreFailed: may.edit ? (reads?.moreFailed ?? null) : null,')
    expect(container).toContain('onRetry: () => void load(),')
  })

  it('the words: what could not be read (en + it); the reason and Try again are the window\'s and the Warehouse\'s own words', () => {
    expect(CATALOGUE.en['shipment-window']?.['more.failed']).toBe('What can still go on this shipment could not be read')
    expect(CATALOGUE.it['shipment-window']?.['more.failed']).toBe('Non è stato possibile leggere cosa può ancora andare su questa spedizione')
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale]['shipment-window']?.['retry'], locale).toBeTruthy()
      for (const kind of ['signed_out', 'forbidden', 'not_found', 'unavailable', 'rate_limited', 'internal']) expect(CATALOGUE[locale]['shipments']?.[`problem.read.${kind}`], `${locale} ${kind}`).toBeTruthy()
    }
  })
})

// ---- owr-s3-17 (the lead's decision 2026-11-30): the window's three other reads keep their failure the same way ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-17: how it travels, the holds, the leg to our warehouse — a failed read is kept, never turned into "none"', () => {
  const container = readFileSync(new URL('./ShipmentWindow.tsx', import.meta.url), 'utf8')
  const input = { held: false, rights: SEND, toOurWarehouse: false, arrivedMay: false, deliveredMay: true, warnings: null }

  it('a read gives its answer OR its reason: a failed read has no value to draw, and says why', () => {
    expect(valueOf({ value: { arrangement: 'OWN_VAN' } })).toEqual({ arrangement: 'OWN_VAN' })
    expect(failedOf({ value: { arrangement: 'OWN_VAN' } })).toBeNull()
    expect(valueOf({ failed: 'problem.read.unavailable' })).toBeNull()
    expect(failedOf({ failed: 'problem.read.unavailable' })).toBe('problem.read.unavailable')
    // an empty answer is an answer: "no leg" is said only when the read said so
    expect(valueOf({ value: [] })).toEqual([])
    expect(failedOf({ value: [] })).toBeNull()
  })

  it('the container: the three reads go through `answered` with the Warehouse\'s read words; no failure becomes null or an empty list', () => {
    expect(container).toContain('answered(readTransport(api, shipmentId), readProblem),')
    expect(container).toContain('answered(readHolds(api, shipmentId), readProblem),')
    expect(container).toContain('answered(warehouseLegs(api, shipment.salesOrderId), readProblem),')
    expect(container).not.toMatch(/\.catch\(\(\) => (null|\[\])/)
    expect(container).toContain('travelFailed: failedOf(transport), holdsFailed: failedOf(holds), legFailed: failedOf(legs),')
    expect(container).toContain('transport: valueOf(transport), holds: valueOf(holds), leg,')
    // the window is told each failure
    for (const field of ['travelFailed', 'holdsFailed', 'legFailed']) expect(container, field).toContain(`    ${field}: reads?.${field} ?? null,`)
  })

  it('ONE way to read again: Try again is the window\'s own read of everything — no second fetch path was written', () => {
    expect(container.match(/readTransport\(/g)).toHaveLength(1)
    expect(container.match(/readHolds\(/g)).toHaveLength(1)
    expect(container.match(/warehouseLegs\(/g)).toHaveLength(1)
    expect(container.match(/onRetry: /g)).toHaveLength(1)
    expect(container).toContain('onRetry: () => void load(),')
  })

  it('how it travels failed: "No carrier yet" is not said (the carrier is not known)', () => {
    expect(container).toContain('noCarrier: reads?.travelFailed || held ? null : noCarrierOf(phase, carrier, rights),')
    // read, with no carrier: it is said as before
    expect(noCarrierOf('draft', { chip: null, other: null }, SEND)).toBe('before')
  })

  it('the holds failed: no act is hidden or switched off — what may change and the foot are worked out as with no hold (the server refuses a held shipment)', () => {
    expect(container).toContain('const held = hold !== null || reads?.holds?.held === true')
    expect(container).toContain('const may = mayOf(phase, held && !forYes, rights)')
    expect(container).not.toMatch(/mayOf\([^)]*holdsFailed/)
    expect(container).not.toMatch(/footOf\([^\n]*holdsFailed/)
    expect(holdOf(null)).toBeNull()
    expect(mayOf('draft', false, SEND)).toEqual({ edit: true, open: true, track: true })
    expect(footOf('draft', input)).toEqual({ act: { kind: 'ship', words: 'shipNow' }, more: 'pack', planner: false })
  })

  it('the leg failed: a shipment that left offers NEITHER "It arrived at the warehouse" nor "Mark delivered" — which one is right hangs on the leg', () => {
    expect(footOf('shipped', { ...input, legUnknown: true })).toEqual({ act: null, more: null, planner: false })
    expect(footOf('shipped', { ...input, toOurWarehouse: true, arrivedMay: true, legUnknown: true })).toEqual({ act: null, more: null, planner: false })
    // read: the two acts as before
    expect(footOf('shipped', { ...input, legUnknown: false })).toEqual({ act: { kind: 'delivered' }, more: null, planner: false })
    expect(footOf('shipped', { ...input, toOurWarehouse: true, arrivedMay: true })).toEqual({ act: { kind: 'arrived' }, more: null, planner: false })
    // before it leaves the leg chooses no act: pack and ship stay
    expect(footOf('draft', { ...input, legUnknown: true })).toEqual({ act: { kind: 'ship', words: 'shipNow' }, more: 'pack', planner: false })
    expect(footOf('packed', { ...input, legUnknown: true })).toEqual({ act: { kind: 'ship', words: 'ship' }, more: 'unpack', planner: false })
    expect(container).toContain('legUnknown: Boolean(reads?.legFailed), packs, noPaper: noPaperOf(reads) }),')
  })

  it('the words: one per read (en + it)', () => {
    const en = CATALOGUE.en['shipment-window'] ?? {}
    const it = CATALOGUE.it['shipment-window'] ?? {}
    expect(en['travel.failed']).toBe('The carrier, the expected arrival and the tracking numbers could not be read')
    expect(en['travel.whereFailed']).toBe('Where it goes could not be read')
    expect(en['hold.failed']).toBe('Whether this shipment is on hold could not be read')
    expect(it['travel.failed']).toBe('Non è stato possibile leggere il vettore, l’arrivo previsto e i numeri di tracciamento')
    expect(it['travel.whereFailed']).toBe('Non è stato possibile leggere dove va')
    expect(it['hold.failed']).toBe('Non è stato possibile leggere se questa spedizione è in sospeso')
  })
})
