import { createElement, type ComponentProps } from 'react'
import { WithMessages } from '../../../../record-panels/i18n'
import { CREDIT_STATE, CREDIT_YES } from '../holds/fixtures'
import { CREDIT_NS } from '../holds/view/CreditYes'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { ShipmentWindowView, type ShipmentWindowModel } from './view/ShipmentWindowView'

/**
 * owr-s3-5 step 2 — the shipment window in the design index (`/design/SCR-owr-shipment-window`; prototype `ship.js:173-187`): a draft
 * that carries two orders (parcels, the parcel chips, "Put more on this shipment", the hold row, Mark as packed + Ship it now); packed
 * (Unpack + Ship it); on its way to our warehouse (It arrived at the warehouse); held; a payment that is due after a 409 (Ship it
 * anyway); a refused step with the link to Warehouse; a planner (no pack and send); and one case per read that failed (owr-s3-17):
 * "Put more on this shipment", how it travels, the holds, the leg to our warehouse. Made-up data only (example numbers).
 */

const base: ShipmentWindowModel = {
  open: true,
  state: 'ready',
  readProblem: null,
  number: 'SH-2026-0042',
  subtitle: 'Demo Racing Club · 6 pieces · 2 orders · 2 parcels',
  head: { tone: 'slate', icon: 'draft' },
  chip: { words: 'Draft' },
  hold: null,
  owing: null,
  noCarrier: 'before',
  problem: null,
  place: 'Demo Racing Club’s address',
  carrier: { chip: null, other: null },
  eta: '',
  parcels: [
    {
      id: 'p-1',
      seq: 1,
      pieces: 4,
      orders: 2,
      tracking: '',
      trackingMay: true,
      rows: [
        { lineId: 'l-1', order: 'SO-2026-0041', label: 'DEMO-JKT-01 · Nero · 50', quantity: 2 },
        { lineId: 'l-2', order: 'SO-2026-0043', label: 'DEMO-PNT-02 · Nero · 50', quantity: 2 },
      ],
    },
    { id: 'p-2', seq: 2, pieces: 2, orders: 1, tracking: '', trackingMay: true, rows: [{ lineId: 'l-3', order: 'SO-2026-0041', label: 'DEMO-JKT-01 · Nero · 52', quantity: 2 }] },
  ],
  more: [{ salesOrderId: 'so-44', number: 'SO-2026-0044', title: 'Demo jacket', pieces: 3, onIt: false, cells: [{ workOrderSizeId: 'wos-1', quantity: 3 }] }],
  drafts: [{ id: 'sh-45', number: 'SH-2026-0045', orders: [{ id: 'so-45', number: 'SO-2026-0045' }], garments: 2, verdicts: [] }],
  moreFailed: null,
  travelFailed: null,
  holdsFailed: null,
  legFailed: null,
  may: { edit: true, open: true, track: true },
  foot: { act: { kind: 'ship', words: 'shipNow' }, more: 'pack', planner: false },
  href: '/w/DEMO/warehouse/shipments/sh-42',
  docsHref: '/w/DEMO/warehouse/shipments/sh-42?tab=documents',
  busy: false,
}

/** The window with its words, as its container brings them. */
const Window = (props: ComponentProps<typeof ShipmentWindowView>) => createElement(WithMessages, { namespaces: ['shipment-window', 'shipments', 'leaving', CREDIT_NS] }, createElement(ShipmentWindowView, props))

export const designScreen = defineDesignScreen<ShipmentWindowModel>({
  screen: 'SCR-owr-shipment-window',
  title: 'The shipment window — a second door on the Warehouse commands (owr-s3-5)',
  view: Window,
  cases: [
    { id: 'draft-two-orders', label: 'A draft that carries two orders', model: base, note: 'ship.js shipModal: parcels with the parcel chips, Put more on this shipment, the hold row; Mark as packed + Ship it now.' },
    {
      id: 'packed',
      label: 'Packed, a carrier chosen',
      model: { ...base, head: { tone: 'violet', icon: 'packed' }, chip: { words: 'Packed' }, noCarrier: null, carrier: { chip: 'GLS', other: null }, may: { edit: false, open: true, track: true }, more: [], drafts: [], foot: { act: { kind: 'ship', words: 'ship' }, more: 'unpack', planner: false } },
    },
    {
      id: 'to-our-warehouse',
      label: 'On its way to our warehouse',
      model: { ...base, head: { tone: 'emerald', icon: 'shipped' }, chip: { life: 'SHIPPED' }, subtitle: 'Demo Racing Club · 6 pieces · 2 orders · 2 parcels · Left 25/11/2026', place: 'Our Milan warehouse', noCarrier: 'after', may: { edit: false, open: false, track: true }, more: [], drafts: [], foot: { act: { kind: 'arrived' }, more: null, planner: false } },
    },
    { id: 'held', label: 'On hold', model: { ...base, noCarrier: null, hold: { by: 'Demo Person', why: 'The customer asked to wait', mayLift: true }, may: { edit: false, open: true, track: true }, foot: { act: null, more: null, planner: false } } },
    ...([
      ['held-credit-yes', 'Held for credit: the person who may says yes with one press', 'mayAsked', {}],
      ['held-credit-first', 'Held for credit, nobody asked yet: they need nobody to ask first', 'may', {}],
      ['held-credit-ask', 'Held for credit: who sends the goods asks for the yes', 'toAsk', {}],
      ['held-credit-asked', 'Held for credit: asked, and who says yes', 'asked', {}],
      ['held-credit-no', 'Held for credit: somebody said no, and why', 'no', {}],
      ['held-credit-own', 'Held for credit: goods they planned alone; somebody else says yes', 'own', {}],
      ['held-credit-added', 'Held for credit: pieces were added after the yes', 'added', {}],
      ['held-credit-alone', 'Held for credit: one person alone, with the ways that are open', 'alone', {}],
      ['held-credit-ask-first', 'Held for credit: nobody known planned the goods; somebody asks first', 'askFirst', {}],
      ['held-credit-nobody', 'Held for credit: nobody else may say yes', 'nobody', {}],
      ['held-credit-refused', 'Held for credit: the yes was refused, in words', 'may', { problem: 'You cannot say yes to these goods. Here is who can.' }],
    ] as const).map(([id, label, yes, state]) => ({ id, label, model: { ...base, noCarrier: null, hold: { by: null, why: null, mayLift: false, yes: { of: CREDIT_YES[yes], state: { ...CREDIT_STATE, ...state } } }, may: { edit: true, boxes: false, open: true, track: true }, foot: { act: null, more: null, planner: false } } })),
    { id: 'owing', label: 'A payment that is due (after the 409)', model: { ...base, owing: ['SO-2026-0041', 'SO-2026-0043'], foot: { act: { kind: 'ship', words: 'anyway' }, more: 'pack', planner: false } }, note: 'Ship it anyway; the history keeps it.' },
    { id: 'refused', label: 'A refused step: the DDT is issued in Warehouse', model: { ...base, problem: { key: 'problem.write.state', detail: 'Issue the DDT first.' } } },
    { id: 'planner', label: 'Plan only (no pack and send)', model: { ...base, noCarrier: null, foot: { act: null, more: null, planner: true } } },
    {
      id: 'more-failed',
      label: 'A draft: what can still go on it could not be read',
      model: { ...base, more: [], drafts: [], moreFailed: 'problem.read.rate_limited' },
      note: 'owr-s3-17 (honest UI): the group\'s place says the read failed, why, and Try again — never an empty place that reads "nothing to add".',
    },
    {
      id: 'travel-failed',
      label: 'A draft: how it travels could not be read',
      // as the container hands it: no "No carrier yet" (noCarrier null) — the carrier is not known
      model: { ...base, noCarrier: null, travelFailed: 'problem.read.unavailable' },
      note: 'owr-s3-17 (honest UI): no carrier chips, no expected day, no tracking field, no "No carrier yet" — the failed read with Try again.',
    },
    {
      id: 'holds-failed',
      label: 'A draft: whether it is on hold could not be read',
      model: { ...base, holdsFailed: 'problem.read.internal' },
      note: 'owr-s3-17 (honest UI): the failed read stands over the hold row; the row and the foot\'s acts stay (the server refuses a held shipment).',
    },
    {
      id: 'leg-failed',
      label: 'Shipped: where it goes could not be read',
      // as the container hands it: the foot offers neither "It arrived at the warehouse" nor "Mark delivered" (footOf legUnknown)
      model: { ...base, head: { tone: 'emerald', icon: 'shipped' }, chip: { life: 'SHIPPED' }, subtitle: 'Demo Racing Club · 6 pieces · 2 orders · 2 parcels · Left 25/11/2026', place: '', noCarrier: 'after', legFailed: 'problem.read.rate_limited', may: { edit: false, open: false, track: true }, more: [], drafts: [], foot: { act: null, more: null, planner: false } },
      note: 'owr-s3-17 (honest UI): "Where it goes" names no place; the foot says Close only, until the leg is read.',
    },
    { id: 'reading', label: 'Reading', model: { ...base, state: 'reading' } },
  ],
})
