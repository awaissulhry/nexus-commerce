import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import type { Locale } from '../../../../lib/i18n/locales'
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import { recordSchema, type DraftRecord } from '../../../../lib/order-draft/schema'
import type { PortalBand } from '../../../shell/frame'
import { orderWords, shellOf } from '../design-data'
import { requestLinesHostOf } from '../lines/design-data'
import { RequestLines } from '../lines/RequestLines'
import { ORDER_PAGE_NS } from '../page-words'
import { requestFrameOf, type RequestTab } from '../request-record'
import { requestDeliveryOf, requestFilesReadOf, requestFilesSideOf, requestLinesOf, requestMaterialsOf, requestStepsOf, requestWaitRowsOf } from '../request-look'
import type { PortalFileAsk } from '../api'
import { CustomerCase, type CustomerCaseBuilder } from '../view/CustomerCase'
import type { RequestLook } from '../view/RequestTabs'

/**
 * SCR-184-request — owb-po5.2 (lead settle 2: ONE order page for both records): a Draft and a Sent order (a portal order request) in the
 * order's frame, with MADE-UP data only: the band (picture button, "Your order · <subject>" — a draft has no number (D7); owr-s2-22: a Sent
 * order its own "Your order 7 · <subject>" —, their PO, the
 * life chip, ONE primary: Draft "Review and send…", Sent "Take it back"), the five tabs, a refusal of Take it back in our words, a Designer
 * (no Money tab, Send held with who sends). owr-portal-fb (PORTAL.md H7 · H8 · L31; P/rec.js:83-138): each tab is the confirmed order's
 * body — Where your order is, Asks & changes with its rows, Next dates, What you pay, Order facts; Money and Shipments with the design's
 * sections before a price; Files with Waiting for files and the files body (Your order · Lines & mockups).
 */

const PREFIX = '/p/BRAND-ALPHA'
const ID = '00000000-0000-7000-8000-000000000701'
const words = (locale: Locale) => createTranslator(locale, CATALOGUE[locale][ORDER_PAGE_NS] ?? {})
const LINE = '00000000-0000-7000-8000-000000000751'
const noop = (): void => undefined
const file = (n: number, name: string, kind: string, contentType: string, lineId: string | null = null) => ({ id: `00000000-0000-7000-8000-0000000007${String(n).padStart(2, '0')}`, lineId, originalName: name, kind, contentType, sizeBytes: 20_480, status: 'AVAILABLE', version: 1, createdAt: '2026-11-20T09:00:00.000Z' })
/** owr-portal-fb: one made-up catalogue line (4 race suits in cowhide) and one in the customer's own words, for the order body's cases. */
const madeUpLines = {
  lines: [
    {
      id: LINE,
      seq: 1,
      version: 1,
      style: { id: '00000000-0000-7000-8000-000000000761', code: 'ALPHA-SUIT', name: 'Race suit' },
      colourway: { id: '00000000-0000-7000-8000-000000000762', code: 'CW-RED', name: 'Cowhide · red' },
      sizes: [
        { size: '50', quantity: 2, offered: true },
        { size: '52', quantity: 2, offered: true },
      ],
      offered: ['50', '52'],
      colours: [],
      pieces: 4,
      note: null,
      source: null,
      notices: [],
      problems: [],
    },
  ],
  customLines: [{ id: '00000000-0000-7000-8000-000000000752', seq: 2, version: 1, kind: 'DESCRIBED', description: 'Gloves for the spring team', colourText: null, style: null, colourway: null, garmentType: null, quantity: 2, sizes: [], byPerson: false, pieces: 2, people: [], peopleInSheet: false, note: null, problems: [] }],
  summary: { lines: 2, pieces: 6 },
}

/** A made-up draft record (the ONE schema of lib/order-draft parses it, as the live read). */
export function draftOf(over: { status?: 'DRAFT' | 'SENT' | 'REFUSED' | 'WITHDRAWN'; reason?: string | null; seesPrices?: boolean; takeBack?: boolean; send?: boolean; /** owr-portal-fb: two made-up lines, the mockup on the first. */ lines?: boolean } = {}): DraftRecord {
  const status = over.status ?? 'DRAFT'
  return recordSchema.parse({
    request: {
      id: ID,
      number: status !== 'DRAFT' ? 'RQ-2026-0042' : null,
      // owr-s2-22: a Sent order's own number (given at its first Send); a draft none (D7).
      yourNumber: status !== 'DRAFT' ? { seq: 7, words: { en: 'Your order 7', it: 'Il vostro ordine 7' } } : null,
      status,
      source: 'PICKER',
      customerRef: 'PO-ALPHA-118',
      shipToAddressId: null,
      requestedDate: '2027-02-15',
      note: null,
      currency: 'EUR',
      createdAt: '2026-11-20T09:00:00.000Z',
      updatedAt: '2026-11-21T10:00:00.000Z',
      sentAt: status !== 'DRAFT' ? '2026-11-21T10:00:00.000Z' : null,
      decidedAt: status === 'REFUSED' ? '2026-11-22T10:00:00.000Z' : null,
      refuseReason: status === 'REFUSED' ? (over.reason === undefined ? 'We do not make kids’ sizes in this leather.' : over.reason) : null,
      salesOrder: null,
      quote: null,
      version: 4,
      lines: [],
      summary: { lines: 0, pieces: 0 },
      problems: [],
      pricesChanged: 0,
      may: { send: over.send ?? true, withdraw: status === 'SENT', discard: status === 'DRAFT', takeBack: over.takeBack ?? status === 'SENT' },
      subject: 'Race suits for the spring team',
      ...(over.lines ? madeUpLines : {}),
      files: {
        logos: [file(1, 'mockup-front.png', 'LOGO', 'image/png', over.lines ? LINE : null)],
        references: [file(2, 'reference.pdf', 'REFERENCE', 'application/pdf')],
        sheets: [file(3, 'sizes-team.xlsx', 'SHEET', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')],
      },
      picture: { fileId: null, setAt: null, contentType: null },
    },
    addresses: [],
    seesPrices: over.seesPrices ?? true,
  })
}

/** owr-portal-fb: one ask of the customer's own to the factory (made-up), still open. */
const ASK: PortalFileAsk = { id: '00000000-0000-7000-8000-000000000771', from: 'YOU', words: { en: 'The logo as a vector file', it: 'Il logo in vettoriale' }, dueOn: null, lateDays: 0, state: 'OPEN', version: 1, askedBy: { who: 'YOU', name: null }, file: null, mayWithdraw: true }

/** owr-portal-fb (H7 · H8 · L31): the order body's facts of a made-up request, through the page's own pure parts (request-look.ts). */
function lookOf(record: DraftRecord, frame: ReturnType<typeof requestFrameOf>, locale: Locale, asks: readonly PortalFileAsk[]): RequestLook {
  const t = words(locale)
  const order = orderWords(locale)
  const lines = requestLinesOf(record, locale)
  const href = `${PREFIX}/orders/requests/${ID}`
  const side = requestFilesSideOf({ asks, mayAsk: true }, frame.status === 'DRAFT')
  return {
    lines,
    steps: requestStepsOf(frame.status, frame.pieces, order),
    waiting: requestWaitRowsOf({ status: frame.status, asks: side.asks, filesHref: `${href}?tab=files` }, order),
    materials: requestMaterialsOf(lines, order.t('look.facts.notDecided')),
    delivery: requestDeliveryOf(record),
    currency: record.request.currency,
    remake: null,
    newOrderHref: frame.closed ? `${PREFIX}/orders/new` : null,
    agreedHref: frame.seesPrices ? `${PREFIX}/agreed-prices` : null,
    pricesHref: frame.seesPrices ? `${PREFIX}/prices` : null,
    held: null,
    files: {
      read: requestFilesReadOf(record, frame.name, (key) => t(`filesTab.files.group.${key}`)),
      asks: side.asks,
      acts: { window: null, zipping: false, said: null, held: null, may: { add: side.may?.add === true, zip: side.may?.zip === true, ask: side.may?.ask === true } },
      viewer: null,
      picture: frame.may.picture,
    },
  }
}

function requestCase(input: { status?: 'DRAFT' | 'SENT' | 'REFUSED' | 'WITHDRAWN'; tab?: RequestTab; seesPrices?: boolean; designer?: boolean; refused?: boolean; asks?: boolean } = {}): CustomerCaseBuilder {
  return (locale) => {
    const t = words(locale)
    const record = draftOf({ status: input.status, seesPrices: input.seesPrices, send: !input.designer, lines: true })
    const frame = requestFrameOf(record, { orderName: t('request.name'), locale }, { mayOrder: !input.designer, mayDraft: true, preview: false })
    const primary =
      frame.primary === 'send'
        ? { id: 'send', label: t('band.send'), variant: 'primary' as const, heldReason: null } // owr-s2-6 (P6): pressable for the Designer too
        : frame.primary === 'takeBack'
          ? { id: 'take-back', label: t('band.takeBack'), variant: 'primary' as const, heldReason: frame.may.takeBack ? null : t('held.takeBack') }
          : null
    const band: PortalBand = {
      title: frame.title,
      back: { href: `${PREFIX}/orders`, label: t('band.back') },
      refs: null, // owr-s2-28 step 8: the band has no ref (the page's own band, as RequestOrderPage)
      status: { label: '', tone: 'neutral', life: frame.life, note: frame.note },
      picture: { recordId: ID, number: frame.title, source: 'customerRequest', onOpen: frame.may.picture ? () => undefined : null },
      actions: primary ? [primary] : [],
    }
    return {
      shell: shellOf(locale, band, { path: `/orders/requests/${ID}` }),
      body: {
        kind: 'request',
        model: {
          state: 'ready',
          frame,
          tab: input.tab ?? 'overview',
          href: `${PREFIX}/orders/requests/${ID}`,
          prefix: PREFIX,
          notice: input.refused ? { tone: 'warning', text: t('takeBack.started') } : null,
          lines: createElement(RequestLines, requestLinesHostOf(record)),
          look: lookOf(record, frame, locale, input.asks ? [ASK] : []),
        },
        // owr-portal-fb: the live page's doors (All changes, the picture, Need help with the graphics?, the Files tab's), drawn as there.
        actions: { onChanges: noop, ...(frame.closed ? { onWrite: noop } : {}), onPicture: noop, onAsk: noop, onAddFile: noop, onAskFile: noop, onDownloadAll: noop, onAttachMockup: noop },
      },
    }
  }
}

export const designScreen = defineDesignScreen<CustomerCaseBuilder>({
  screen: 'SCR-184-request',
  title: 'Your order — a draft or a sent order in the order’s frame (customer portal)',
  view: CustomerCase,
  cases: [
    { id: 'draft', label: 'Draft · Overview: "Your order · <subject>", Review and send…', model: requestCase(), note: 'No number before the factory confirms (settle 3). The picture is a button (camera).' },
    { id: 'draft-lines', label: 'Draft · Lines: the grid, as in the New order window', model: requestCase({ tab: 'lines' }) },
    { id: 'sent-lines', label: 'Sent · Lines: the grid, only read', model: requestCase({ status: 'SENT', tab: 'lines' }) },
    { id: 'draft-money', label: 'Draft · Money: the design’s sections before a price', model: requestCase({ tab: 'money' }), note: 'owr-portal-fb L31 (P/rec.js:652): The factory did not set its price yet · Totals · Payments · Invoices · Price check.' },
    { id: 'draft-shipments', label: 'Draft · Shipments: Not shipped yet, Where every garment is', model: requestCase({ tab: 'shipments' }), note: 'owr-portal-fb L31 (P/ship.js:147): every piece Not started; Shipments and Complaints & returns say one line each.' },
    { id: 'draft-files', label: 'Draft · Files: Waiting for files, Your order · Lines & mockups', model: requestCase({ tab: 'files', asks: true }), note: 'owr-portal-fb H8 (P/files.js:23-45): a file opens in the ONE viewer; Ask the factory for a file…, Add a file…' },
    { id: 'sent', label: 'Sent · Take it back', model: requestCase({ status: 'SENT', asks: true }), note: 'Until the factory confirms it, the customer can take it back (the number stays). owr-portal-fb H7: Asks & changes lists “The factory reads your order and confirms it” and your open file ask.' },
    { id: 'sent-refused', label: 'Sent · Take it back refused in our words (work started)', model: requestCase({ status: 'SENT', refused: true }) },
    { id: 'refused', label: 'The factory said no: why, and the ways on', model: requestCase({ status: 'REFUSED' }), note: 'The reason in the factory’s own words; “Write to the factory” opens this order’s chat, “New order” starts one. No step, date, price or parcel is promised any more.' },
    { id: 'refused-lines', label: 'The factory said no · Lines', model: requestCase({ status: 'REFUSED', tab: 'lines' }) },
    { id: 'withdrawn', label: 'Withdrawn: it goes no further', model: requestCase({ status: 'WITHDRAWN' }) },
    { id: 'designer', label: 'The brand’s Designer: no Money tab, Send held with who sends', model: requestCase({ seesPrices: false, designer: true }) },
  ],
})
