import { createElement, Fragment } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import type { CreditYes, Hold, Holds } from './api'
import type { CreditYesState } from './view/CreditYes'
import { LIFT_WORDS, yesWords } from '@nexus/factory-domain/shipping/holds/system'
import { initialHolds, type BulkHoldModel, type HoldsPanelModel } from './model'
import { BulkHoldDialog } from './view/BulkHoldDialog'
import { HoldBanner } from './view/HoldBanner'
import { HoldsDialogsView, HoldsPanelView } from './view/HoldsPanelView'

/**
 * SCR-592 — a shipment's holds (B-W2b-410 on B-W2b-386; design sh-ready "W2b: no hold", the selection row "Hold"): the band's
 * line, "No hold" in Ready to ship with each hold in force and who releases it, Place a hold, Release with the words why,
 * the list's Hold N. Made-up data only: shipment SH-26-0107 of a made-up customer; people "Marta Demo" and "Luca Prova".
 */

const uid = (n: number) => `0190f0e2-7410-7000-8000-${String(n).padStart(12, '0')}`
const CHOICES: Holds['reasonChoices'] = [
  { reason: 'CREDIT', wordsRequired: false, releasedBy: 'shipping.holds.release' },
  { reason: 'DEPOSIT', wordsRequired: false, releasedBy: 'shipping.holds.release' },
  { reason: 'BALANCE_UNPAID', wordsRequired: false, releasedBy: 'shipping.holds.release' },
  { reason: 'QUALITY', wordsRequired: false, releasedBy: 'shipping.holds.manage' },
  { reason: 'CUSTOMER_REQUEST', wordsRequired: false, releasedBy: 'shipping.holds.manage' },
  { reason: 'OTHER', wordsRequired: true, releasedBy: 'shipping.holds.manage' },
]

const free: Holds = { shipmentId: uid(1), number: 'SH-26-0107', status: 'PACKED', held: false, reasons: [], holds: [], mayPlace: true, reasonChoices: CHOICES }

const held: Holds = {
  ...free,
  held: true,
  reasons: ['BALANCE_UNPAID', 'CUSTOMER_REQUEST'],
  holds: [
    { id: uid(11), reason: 'BALANCE_UNPAID', words: null, inForce: true, bySystem: true, placedAt: '2026-11-14T08:05:00.000Z', placedBy: null, releasedAt: null, releasedBySystem: false, releasedBy: null, releaseWords: null, version: 1, mayRelease: false, yes: null },
    { id: uid(12), reason: 'CUSTOMER_REQUEST', words: 'The customer asks us to wait for their new warehouse address.', inForce: true, bySystem: false, placedAt: '2026-11-14T09:40:00.000Z', placedBy: 'Marta Demo', releasedAt: null, releasedBySystem: false, releasedBy: null, releaseWords: null, version: 1, mayRelease: true, yes: null },
    { id: uid(13), reason: 'QUALITY', words: 'Final inspection re-check on size 52.', inForce: false, bySystem: false, placedAt: '2026-11-12T10:00:00.000Z', placedBy: 'Luca Prova', releasedAt: '2026-11-13T15:20:00.000Z', releasedBySystem: false, releasedBy: 'Luca Prova', releaseWords: 'Re-check passed.', version: 2, mayRelease: true, yes: null },
  ],
}

/** The app's own hold for the credit, with who asked, who said no and who says yes. */
const creditHold = (yes: CreditYes | null, over: Partial<Hold> = {}): Hold => ({ id: uid(14), reason: 'CREDIT', words: 'SEED-P1 is over the credit limit: the shipment waits.', inForce: true, bySystem: true, placedAt: '2026-11-14T08:05:00.000Z', placedBy: null, releasedAt: null, releasedBySystem: false, releasedBy: null, releaseWords: null, version: 1, mayRelease: false, yes, ...over })
const heldForCredit = (yes: CreditYes): Holds => ({ ...free, held: true, reasons: ['CREDIT'], holds: [creditHold(yes)] })
const NO = { en: 'Held for credit. Fiona Finanza said no: “Two invoices are 60 days late.”', it: 'Fermo per il fido. Fiona Finanza ha detto di no: «Due fatture sono in ritardo di 60 giorni.»' }
const OVER = { why: 'OVER_LIMIT', money: null, askFirst: false, added: null, alone: false, raiseLimitOf: null, seen: 'line-1|M=6' } as const
/** What who may see prices reads: over the limit, and since when an invoice is late. */
const MONEY = { currency: 'EUR', open: 2519576, limit: 2000000, overBy: 519576, notPaid: 254280, since: '2026-10-12', late: true }
export const CREDIT_YES = {
  /** Who may say yes, before anybody asked. */
  may: { ...OVER, money: { ...MONEY, late: false, since: '2026-11-03' }, asked: null, no: null, may: true, own: false, people: ['Fiona Finanza', 'Otto Demo'] },
  /** Who planned the goods, before they asked. */
  toAsk: { ...OVER, why: null, asked: null, no: null, may: false, own: false, people: ['Fiona Finanza', 'Otto Demo'] },
  asked: { ...OVER, why: null, asked: { by: 'Marta Demo', at: '2026-11-14T10:42:00.000Z', note: null }, no: null, may: false, own: false, people: ['Fiona Finanza', 'Otto Demo'] },
  mayAsked: { ...OVER, money: MONEY, asked: { by: 'Marta Demo', at: '2026-11-14T10:42:00.000Z', note: 'They pay on Friday.' }, no: null, may: true, own: false, people: ['Fiona Finanza'] },
  no: { ...OVER, why: null, asked: null, no: NO, may: false, own: false, people: ['Fiona Finanza'] },
  /** Three pieces were added after a yes. */
  added: { ...OVER, money: MONEY, added: 3, asked: null, no: null, may: true, own: false, people: ['Fiona Finanza'] },
  /** The only one who may say it put the goods there. */
  alone: { ...OVER, money: MONEY, asked: null, no: null, may: false, own: true, alone: true, raiseLimitOf: 'p1', people: [] },
  askFirst: { ...OVER, askFirst: true, asked: null, no: null, may: false, own: false, people: ['Fiona Finanza'] },
  /** Who could say it, but planned the goods alone. */
  own: { ...OVER, why: 'OVERDUE', money: { ...MONEY, overBy: 0, limit: 3000000 }, asked: null, no: null, may: false, own: true, people: ['Otto Demo'] },
  nobody: { ...OVER, asked: null, no: null, may: false, own: true, people: [] },
} satisfies Record<string, CreditYes>
export const CREDIT_STATE: CreditYesState = { busy: false, waits: false, problem: null, mayAsk: true, ways: { limit: '/w/SCA/sales/customers/party-1?tab=money', second: '/w/SCA/admin/users?new=invite' } }

const WAREHOUSE = { holdsManage: true, holdsRelease: false }
const FINANCE = { holdsManage: true, holdsRelease: true }
const READER = { holdsManage: false, holdsRelease: false }
const panel = (over: Partial<HoldsPanelModel> = {}, holds: Holds = held): HoldsPanelModel => ({ ...initialHolds, can: WAREHOUSE, holds: { state: 'ready', value: holds }, ...over })
const financeView = (holds: Holds): Holds => ({ ...holds, holds: holds.holds.map((hold) => ({ ...hold, mayRelease: true })) })

const bulk = (over: Partial<BulkHoldModel> = {}): BulkHoldModel => ({
  picked: [
    { id: uid(21), number: 'SH-26-0107', status: 'PACKED' },
    { id: uid(22), number: 'SH-26-0108', status: 'DRAFT' },
    { id: uid(23), number: 'SH-26-0099', status: 'SHIPPED' },
  ],
  reason: null,
  text: '',
  busy: false,
  problem: null,
  outcome: null,
  ...over,
})

interface HoldsCase {
  readonly panel?: HoldsPanelModel
  readonly bulk?: BulkHoldModel
}

function HoldsDesign({ model }: { model: HoldsCase }) {
  return createElement(
    Fragment,
    null,
    model.panel ? createElement(HoldBanner, { holds: model.panel.holds.state === 'ready' ? model.panel.holds.value : null, holdsHref: '#holds' }) : null,
    model.panel ? createElement(HoldsPanelView, { model: model.panel }) : null,
    model.panel ? createElement(HoldsDialogsView, { model: model.panel }) : null,
    model.bulk ? createElement(BulkHoldDialog, { model: model.bulk }) : null,
  )
}

export const designScreen = defineDesignScreen<HoldsCase>({
  screen: 'SCR-592',
  title: 'Shipment › holds: no hold, place, release (who may), the list\'s Hold N',
  view: HoldsDesign,
  part: true,
  cases: [
    { id: 'no-hold', label: 'No hold: the check is green, Place a hold offered', model: { panel: panel({}, free) }, note: 'Lines & cartons › Ready to ship (rail) of SCR-067.' },
    { id: 'held-warehouse', label: 'Held (warehouse): the balance by the system (finance releases it, held with why) and a customer request', model: { panel: panel() } },
    { id: 'held-finance', label: 'Held (finance): every hold may be released', model: { panel: panel({ can: FINANCE }, financeView(held)) } },
    { id: 'place', label: 'Place a hold: the reasons left, who releases each, Other needs words', model: { panel: panel({ dialog: { kind: 'place', reason: 'OTHER', text: '' } }) } },
    { id: 'place-quality', label: 'Place a hold: quality, with words', model: { panel: panel({ dialog: { kind: 'place', reason: 'QUALITY', text: 'Stitching to re-check on two jackets.' } }, free) } },
    { id: 'release', label: 'Release the customer request: the words why', model: { panel: panel({ dialog: { kind: 'release', holdId: uid(12), text: 'New address received by mail.' } }) } },
    { id: 'release-system', label: 'Finance releases the system\'s balance hold: it will not come back for this cause', model: { panel: panel({ can: FINANCE, dialog: { kind: 'release', holdId: uid(11), text: '' } }, financeView(held)) } },
    { id: 'refused', label: 'A refused release, in words (only finance)', model: { panel: panel({ dialog: { kind: 'release', holdId: uid(12), text: 'Ok.' }, problem: { key: 'holds.refusal.MAY_NOT_RELEASE' } }) } },
    { id: 'read-only', label: 'A reader without the holds right: buttons held with why', model: { panel: panel({ can: READER }, { ...held, mayPlace: false, holds: held.holds.map((hold) => ({ ...hold, mayRelease: false })) }) } },
    { id: 'shipped', label: 'Shipped: no hold can be placed (nothing offered)', model: { panel: panel({}, { ...free, status: 'SHIPPED' }) } },
    { id: 'credit-yes', label: 'Held for credit: who may says yes with one press', model: { panel: panel({ can: FINANCE, credit: CREDIT_STATE }, heldForCredit(CREDIT_YES.mayAsked)) }, note: 'The yes of Home › Approvals; Undo for 10 seconds.' },
    { id: 'credit-ask', label: 'Held for credit: who sends the goods asks for the yes', model: { panel: panel({ credit: CREDIT_STATE }, heldForCredit(CREDIT_YES.toAsk)) } },
    { id: 'credit-no', label: 'Held for credit: somebody said no; asked again with a word', model: { panel: panel({ credit: { ...CREDIT_STATE, problem: null } }, heldForCredit(CREDIT_YES.no)) } },
    { id: 'credit-ended', label: 'The hold for credit is gone: who said yes, and one that a payment ended', model: { panel: panel({}, { ...free, holds: [creditHold(null, { id: uid(15), inForce: false, releasedAt: '2026-11-14T11:05:00.000Z', releasedBySystem: true, releaseWords: yesWords('Fiona Finanza') }), creditHold(null, { id: uid(16), inForce: false, releasedAt: '2026-11-13T09:30:00.000Z', releasedBySystem: true, releaseWords: LIFT_WORDS.CREDIT })] }) } },
    { id: 'bulk', label: 'List › Hold 2: one shipped left out before anything is sent', model: { bulk: bulk() } },
    { id: 'bulk-ready', label: 'List › Hold 2: customer request picked', model: { bulk: bulk({ reason: 'CUSTOMER_REQUEST', text: 'Customer asked to wait.' }) } },
    { id: 'bulk-done', label: 'List › Hold: placed one, skipped one already held', model: { bulk: bulk({ reason: 'CUSTOMER_REQUEST', outcome: { placed: [{ shipmentId: uid(22), number: 'SH-26-0108', holdId: uid(31) }], skipped: [{ shipmentId: uid(21), number: 'SH-26-0107', code: 'ALREADY_HELD' }] } }) } },
    { id: 'loading', label: 'Loading', model: { panel: { ...initialHolds, can: WAREHOUSE } } },
    { id: 'error', label: 'Could not be read: Try again', model: { panel: { ...initialHolds, can: WAREHOUSE, holds: { state: 'error', problem: { key: 'problem.read.unavailable' } } } } },
  ],
})
