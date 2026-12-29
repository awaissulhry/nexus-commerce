import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import type { Locale } from '../../../../lib/i18n/locales'
import { useLocale } from '../../../../lib/i18n/provider'
import { headerDraftOf, productRowsOf } from '../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../lib/order-draft/schema'
import { DRAFT_NS, DraftDoorProvider, draftWordsFor } from '../../../../lib/order-draft/words'
import { WithMessages } from '../../../../record-panels/i18n'
import { describedLine, kindsRecord, mtmLine, TODAY } from '../../../../portal/customer/neworder/design-data'
import type { DraftRow } from '../../customers/record/drafts/api'
import { kindOptionsOf, linesStartOf } from '../confirm-row/model'
import { flowWordsFor } from '../record/flow-words'
import type { OtherRows } from './api'
import { linesAskedOf } from './confirm-model'
import type { ConfirmOrderLines, ConfirmState } from './use-confirm-order'
import type { ConfirmLook } from './look-api'
import { NO_ANSWERS } from './questions'
import { OfficeDraftView, type OfficeDraftModel } from './view/OfficeDraftView'

/**
 * SCR-038-draft › the office's draft order (THE SIMPLE ORDER START, od-tw t.3; R1, 10-design-r1 § 3.7 / § 4): the start (the customer
 * first on top), the draft as Owner (prices) and as Sales (no prices, no styles right), a custom-size row making it a quote, the
 * Confirm window asking what the rows left open, a reader who may not change it. Made-up data (Brand Alpha, example names); nothing
 * is sent from the gallery.
 */

const CUSTOMER = { id: '0194f0e2-1940-7000-8000-00000000c001', code: 'BRAND-ALPHA', name: 'Brand Alpha' }
const words = (locale: Locale) => draftWordsFor(createTranslator(locale, CATALOGUE[locale][DRAFT_NS] ?? {}), locale, 'office')

const suit = mtmLine({ seq: 2, description: 'Custom race suit for the team', colourText: 'Black and white, as the sketch', choices: [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null }, { topic: 'Protection class', options: ['AA', 'AAA'], picked: 'AAA' }] })
const gloves = describedLine({ seq: 3, description: 'Team gloves', colourText: null, quantity: null, pieces: 0 })

function recordOf(over: { seesPrices?: boolean; custom?: boolean } = {}): DraftRecord {
  return kindsRecord({
    seesPrices: over.seesPrices ?? true,
    custom: over.custom === false ? [gloves] : [suit, gloves],
    request: {
      subject: 'Race team kit for 2027',
      savedBy: { who: 'COLLEAGUE', name: 'Bea Esempio' },
      stillOpen: {
        openCount: 3,
        confirmHeld: true,
        items: [
          { kind: 'CHOICE', lineId: suit.id, seq: suit.seq, topic: 'Leather', state: 'NOT_DECIDED', confirmNeeds: false },
          { kind: 'PIECES', lineId: suit.id, seq: suit.seq, topic: null, state: 'NOT_DECIDED', confirmNeeds: true },
          { kind: 'DATE', lineId: null, seq: null, topic: null, state: 'NOT_DECIDED', confirmNeeds: false },
        ],
      },
    },
  })
}

/** The same draft with two products of our range that this customer does not find yet. */
const missingOf = (may: boolean): DraftRecord => {
  const record = recordOf()
  const [suitOf, glovesOf] = [{ id: '0194f0e2-1940-7000-8000-00000000c601', code: 'DEMO-SUIT', name: 'Demo race suit' }, { id: '0194f0e2-1940-7000-8000-00000000c602', code: 'DEMO-GLOVE', name: 'Demo team gloves with a long name of its own' }]
  const who = may ? null : 'Alex Demo'
  return {
    ...record,
    request: {
      ...record.request,
      missing: [
        { style: suitOf, lineIds: [suit.id], what: 'NOT_IN_USE', may, who },
        { style: suitOf, lineIds: [suit.id], what: 'NO_PRICE', may, who },
        { style: glovesOf, lineIds: [gloves.id], what: 'NO_SIZES', may, who: null },
      ],
    },
  }
}

/** owr-s2-27b: the same order, SENT (its number given), with the customer's message. */
const sentOf = (): DraftRecord => {
  const record = recordOf()
  return { ...record, request: { ...record.request, status: 'SENT', number: 'RQ-DEMO-0007', note: 'Two more suits for the mechanics, same colours.', stillOpen: { openCount: 0, confirmHeld: false, items: [] } } }
}

const DRAFTS: DraftRow[] = []

/** What the server asks of the order before the press: nothing here (made up). */
const LOOK: ConfirmLook = { usualDay: { day: '2026-12-22', days: 28, orders: 5, of: 'FACTORY' }, sizes: [], questions: [], notes: [], newAddresses: [], lineAddresses: [], held: null, ahead: [] }

/** Session 2 PR 4: the Confirm window as it opens on this order, with what the server says of the line that names no product. */
function confirmOf(record: DraftRecord, locale: Locale, mayMake: boolean, over: Partial<ConfirmState> = {}): Pick<OfficeDraftModel, 'record' | 'confirm' | 'confirmLines'> {
  const others: OtherRows = { mayMake, rows: [{ lineId: gloves.id, words: gloves.description, kind: 'gloves', close: [{ styleId: '0194f0e2-1940-7000-8000-00000000c502', code: 'ALPHA-GLV-01', name: 'Alpha race gloves', same: false }] }] }
  const asks = linesAskedOf(productRowsOf(record.request, locale), others)
  const confirmLines: ConfirmOrderLines = { asks, entries: linesStartOf(asks, mayMake), facts: { mayMake, details: {}, kinds: kindOptionsOf([], (kind) => flowWordsFor(locale, 'office')(`cr.kinds.${kind}`), locale) }, unread: [], ready: true }
  return { record, confirm: { promise: '2026-12-22', noDate: false, busy: false, failed: null, look: LOOK, reading: false, sizes: [], answers: NO_ANSWERS, addresses: [], ...over }, confirmLines }
}

function model(over: Partial<OfficeDraftModel> = {}): OfficeDraftModel {
  const record = over.record === undefined ? recordOf() : over.record
  return {
    prefix: '/w/DEMO',
    load: 'ready',
    today: TODAY,
    customer: record ? CUSTOMER : null,
    start: null,
    record,
    office: record ? { request: { id: record.request.id, party: CUSTOMER, styles: [{ id: '0194f0e2-1940-7000-8000-00000000c501', code: 'ALPHA-SUIT-01', name: 'Alpha race suit', status: 'DRAFT' }] }, may: { order: true, quote: true, confirm: true, styleDraft: true } } : null,
    header: headerDraftOf(record?.request ?? null),
    headerErrors: {},
    save: { kind: 'idle' },
    writeHeld: null,
    problem: null,
    stale: false,
    staleBy: null,
    notice: null,
    styles: [{ id: '0194f0e2-1940-7000-8000-000000000001', code: 'JKT-100', name: 'Giacca Corsa Esempio', ownLabel: false }],
    uploads: [],
    piecesWin: null,
    optionsWin: null,
    person: null,
    confirm: null,
    confirmLines: null,
    styleWin: null,
    done: null,
    mayStyles: true,
    mayConfirm: true,
    ...over,
  }
}

type Builder = (locale: Locale) => OfficeDraftModel

function OfficeDraftCase({ model: build }: { model: Builder }) {
  const locale = useLocale()
  return createElement(
    WithMessages,
    { namespaces: [DRAFT_NS, 'ds-words', 'lists', 'records', 'orders', 'sales-inquiries', 'request-compose'] },
    createElement(DraftDoorProvider, { door: 'office' as const }, createElement(OfficeDraftView, { model: build(locale), actions: { onPriceOf: () => undefined } })),
  )
}

export const designScreen = defineDesignScreen<Builder>({
  screen: 'SCR-038-draft',
  title: 'Sales › Orders › the draft order (office)',
  view: OfficeDraftCase,
  cases: [
    { id: 'start', label: 'The start: the customer first; every field waits for it', model: () => model({ record: null, start: { customers: { state: 'ready', rows: [{ id: CUSTOMER.id, label: `${CUSTOMER.code} · ${CUSTOMER.name}` }] }, partyId: null, drafts: { state: 'off', rows: [] } } }) },
    { id: 'start-customer', label: 'The start with the customer picked: its drafts to continue, the typed order link', model: () => model({ record: null, start: { customers: { state: 'ready', rows: [{ id: CUSTOMER.id, label: `${CUSTOMER.code} · ${CUSTOMER.name}` }] }, partyId: CUSTOMER.id, drafts: { state: 'ready', rows: DRAFTS } } }) },
    { id: 'draft-owner', label: 'The draft as the Owner: the price columns in the grid, Confirm (a quote: a custom size)', model: () => model() },
    { id: 'draft-missing', label: 'Two products the customer does not find yet: what is missing, each with its press', model: () => model({ record: missingOf(true) }) },
    { id: 'draft-missing-reader', label: 'The same for who may not: who can, by name', model: () => model({ record: missingOf(false) }) },
    { id: 'draft-sales', label: 'The draft as Sales: no price column, no styles right', model: () => model({ record: recordOf({ seesPrices: false }), mayStyles: false }) },
    { id: 'draft-order', label: 'A draft with no custom size: Confirm makes an order', model: () => model({ record: recordOf({ custom: false }) }) },
    {
      id: 'confirm-window',
      label: 'The Confirm window: each line, what the order still needs; one without a product becomes a new one for the customer',
      model: (locale) => model(confirmOf(recordOf(), locale, true)),
    },
    { id: 'confirm-window-sales', label: 'The same without the products right: only products that are there, no price', model: (locale) => model({ ...confirmOf(recordOf({ seesPrices: false }), locale, false), mayStyles: false }) },
    {
      id: 'confirm-refused',
      label: 'The Confirm was refused: why, at the line it is about',
      model: (locale) => model(confirmOf(recordOf(), locale, true, { failed: 'cf.invalid', why: [{ lineId: gloves.id, why: { key: 'cr.why.kind' } }, { lineId: null, why: { key: 'cr.why.address' } }] })),
    },
    {
      id: 'confirmed-notes',
      label: 'Confirmed: the order’s number, and what was made otherwise than asked',
      model: () =>
        model({
          done: {
            as: 'ORDER',
            salesOrderId: '0190f0e2-9999-7000-8000-000000000777',
            quoteId: null,
            number: 'SO-DEMO-0777',
            confirmed: true,
            waitsFor: null,
            told: true,
            warnings: [{ it: 'Riga 1: la taglia “54 long” non è nella scala del prodotto. La riga si fa come taglia 54 e tiene le parole “54 long”.', en: 'Line 1: the size “54 long” is not in the product’s scale. The line is made as size 54 and keeps the words “54 long”.' }],
            dropped: [],
          },
        }),
    },
    // Everything the server would stop on is asked in the window itself, each with its own answer (made-up words, as the server says them).
    {
      id: 'confirm-questions',
      label: 'Confirm: a size to pick, two ticks and a price that comes later, all asked before the press',
      model: (locale) => {
        const size = { lineId: gloves.id, seq: 3, words: 'M', sizes: ['44', '46', '48', '50', '52', '54', '56'] }
        const look: ConfirmLook = {
          ...LOOK,
          sizes: [size],
          questions: [
            { code: 'PO_NUMBER_REQUIRED', words: 'Alpha Racing wants its own order number on every order.', answer: 'TICK' },
            { code: 'MTM_AS_ORDER', words: "Line 2 is made to measure: as an order, it becomes a line by the people's base sizes; the people and their measures stay on the request.", answer: 'TICK' },
          ],
          notes: [{ code: 'PRICE_LATER', who: ['Olivia Owner'] }],
        }
        return model(confirmOf(recordOf(), locale, true, { look, sizes: [size] }))
      },
    },
    { id: 'read-only', label: 'A reader who may not change it (orders.view only)', model: (locale) => model({ writeHeld: words(locale).t('save.readonly'), mayConfirm: false, mayStyles: false }) },
    // od-fx8 (walk W-06, W-08, W-10, W-28): the Production manager reads the order and makes the style draft; a reader's start.
    { id: 'reader-styles', label: 'The Production manager: reads the order (windows open to read), makes the style draft', model: (locale) => model({ writeHeld: words(locale).t('save.readonly'), mayConfirm: false, mayStyles: true }) },
    { id: 'start-reader', label: 'A reader’s start: said in words, no customer read, no typed order', model: (locale) => model({ record: null, writeHeld: words(locale).t('save.readonly'), start: { customers: { state: 'loading', rows: [] }, partyId: null, drafts: { state: 'off', rows: [] } } }) },
    // PR 4: a SENT order — its Lines tab is THE grid, full width (the mail's fields read on Overview); with the picture's ports, the page's
    // tabs (Overview first: the band's More ▾ holds Make style draft…).
    { id: 'sent-lines', label: 'A SENT order’s Lines tab: the lines grid, no mail fields over it', model: () => model({ record: sentOf(), sentAdds: true }) },
    { id: 'sent-overview', label: 'A SENT order’s Overview: the order as it was written, Order facts with More ▾ (Make style draft…)', model: () => model({ record: sentOf(), sentAdds: true, picture: { read: null, save: null, choices: [] }, tabs: ['overview', 'lines'] }) },
  ],
})
