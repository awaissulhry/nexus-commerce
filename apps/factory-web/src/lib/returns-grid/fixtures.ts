import { Fragment, createElement, useMemo, useState, type ReactNode } from 'react'
import { Clock, Inbox, Plus, SearchCheck, TriangleAlert, Truck } from 'lucide-react'
import { amountHeld, putBackHeld, rowHeld, rowWishWords } from '@nexus/factory-domain/sales/portal-returns/rules'
import { inShell } from '../../areas/sales/returns/demo/fixtures'
import { shellOf } from '../../portal/customer/returns/design-data'
import type { PortalBand } from '../../portal/shell/frame'
import { PortalShellView } from '../../portal/shell/view/PortalShellView'
import { defineDesignScreen } from '../design/design-screen'
import { ReaderProvider, useLocale } from '../i18n/provider'
import { START_LAYOUT, type GridLayout } from '../lines-grid/labels'
import type { OfficeTile } from '../orders-sheet'
import { say, type ActAnswer, type AmountStep, type ColumnId, type Door, type Held, type ListedPhoto, type PhotosAt, type ReasonOption, type ReturnsActs, type RowAt, type RowMoney, type SheetCase, type SheetLine, type SheetPhoto, type SheetRead, type Tab, type Wish, type Words } from './model'
import { NewReturnFrame } from './new/NewReturnFrame'
import { NewReturnLines } from './new/NewReturnLines'
import { BLANK_DRAFT, blankRow, photoRefusal, withFiles, withoutFile, type DeliveredItem, type DraftFile, type ReturnDraft } from './new/model'
import type { ReturnDraftDesk } from './new/use-return-draft'
import { ReturnsGridView, roomOf, type ReturnsGridViewProps } from './view/ReturnsGridView'
import { useReturnsWords } from './words'

/**
 * s4 (N28 · N29 · N30) — the RETURNS SHEET's design cases, both doors, with made-up data only (Brand Alpha's race wear; example names): the
 * customer's page with the price right (a free row, a row "≠ −40.00", an agreed row, photos with "+N", a claim read-only), the same without
 * it (no money band, one sentence why), the office's face, the two amounts' window, a held case, the opened fold. The acts answer HERE: what
 * a person types changes the made-up read, nothing is sent. "New return or claim" is the live window on a draft of this page
 * (nothing is sent). The frames are the live ones (the portal frame, the Office shell).
 */

// ---- made-up photos: a plain garment in one colour, a dashed ring where the damage is (inline SVG) -------------------------------

type Shape = 'jacket' | 'trousers' | 'suit' | 'zip' | 'label' | 'seam' | 'glove'

/** A picture as the sheet's reads give it: its address (the media parts refuse a `blob:` one), and what it shows. */
interface DesignPhoto {
  readonly id: string
  readonly url: string
  readonly alt: string
}
function photo(id: string, shape: Shape, fill: string, alt: string, ring?: { x: number; y: number }): DesignPhoto {
  const shapes: Record<Shape, string> = {
    jacket: `<path d="M120 40 L160 30 L200 40 L250 70 L280 160 L250 170 L235 120 L235 260 L85 260 L85 120 L70 170 L40 160 L70 70 Z" fill="${fill}" stroke="#2b2b2b" stroke-width="3"/><path d="M160 30 L160 260" stroke="#9a9a9a" stroke-width="3"/>`,
    trousers: `<path d="M100 30 L220 30 L235 270 L180 270 L160 120 L140 270 L85 270 Z" fill="${fill}" stroke="#2b2b2b" stroke-width="3"/>`,
    suit: `<path d="M130 30 L190 30 L215 60 L260 150 L238 160 L210 110 L215 165 L200 280 L170 280 L160 180 L150 280 L120 280 L105 165 L110 110 L82 160 L60 150 L105 60 Z" fill="${fill}" stroke="#2b2b2b" stroke-width="3"/><path d="M118 70 L202 70" stroke="#ffffff" stroke-width="10"/>`,
    zip: `<rect x="40" y="20" width="240" height="260" fill="${fill}"/><path d="M160 20 L160 280" stroke="#c9c9c9" stroke-width="16" stroke-dasharray="6 6"/><rect x="148" y="120" width="24" height="40" rx="4" fill="#d8d8d8" stroke="#555" stroke-width="2"/>`,
    label: `<rect x="40" y="20" width="240" height="260" fill="${fill}"/><rect x="110" y="90" width="100" height="120" rx="6" fill="#ffffff" stroke="#888" stroke-width="2"/><text x="160" y="168" font-family="sans-serif" font-size="44" font-weight="700" text-anchor="middle" fill="#333">52</text>`,
    seam: `<rect x="20" y="20" width="280" height="260" fill="${fill}"/><path d="M20 150 L300 150" stroke="#e0e0e0" stroke-width="4" stroke-dasharray="10 8"/><path d="M130 140 Q160 175 195 142" stroke="#f1f1f1" stroke-width="6" fill="none"/>`,
    glove: `<path d="M110 270 L110 150 L95 90 L115 85 L130 140 L132 60 L152 58 L155 135 L165 50 L185 52 L182 138 L198 70 L216 76 L205 160 L230 130 L246 142 L210 210 L200 270 Z" fill="${fill}" stroke="#2b2b2b" stroke-width="3"/>`,
  }
  const mark = ring ? `<circle cx="${ring.x}" cy="${ring.y}" r="34" fill="none" stroke="#e11d48" stroke-width="6" stroke-dasharray="10 7"/>` : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 300"><rect width="320" height="300" fill="#eef0f2"/>${shapes[shape]}${mark}</svg>`
  return { id, url: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, alt }
}

const JACKET_PHOTOS = [
  photo('p1', 'jacket', '#1f1f1f', 'The jacket from the front, the seam marked', { x: 238, y: 120 }),
  photo('p2', 'seam', '#2a2a2a', 'The opened seam, close'),
  photo('p3', 'label', '#1f1f1f', 'The size label'),
  photo('p4', 'jacket', '#1f1f1f', 'The jacket from the back'),
  photo('p5', 'zip', '#1f1f1f', 'The front zip'),
]
const TROUSERS_PHOTOS = [photo('t1', 'trousers', '#1e3a5f', 'The trousers, too long')]
const ZIP_PHOTOS = [photo('z1', 'zip', '#7a1f3d', 'The zip without its pull', { x: 160, y: 140 }), photo('z2', 'jacket', '#7a1f3d', 'The fair jacket')]
const SUIT_PHOTOS = [photo('s1', 'suit', '#c62828', 'The race suit, the knee marked', { x: 185, y: 235 }), photo('s2', 'seam', '#c62828', 'The scuff on the knee'), photo('s3', 'label', '#c62828', 'The label')]
const CLAIM_PHOTOS = [photo('c1', 'suit', '#0f4c81', 'The shoulder seam opened', { x: 120, y: 75 }), photo('c2', 'seam', '#0f4c81', 'The seam, close')]
const GLOVE_PHOTOS = [photo('g1', 'glove', '#3f3f46', 'The gloves, size L')]
const REPAIR_PHOTOS = [photo('r1', 'jacket', '#5b4636', 'The torn sleeve', { x: 255, y: 150 })]


// ---- the rows -----------------------------------------------------------------------------------------------------------------------

const w = (en: string, it: string = en): Words => ({ en, it })
/** Today at 10:41 in Rome, so the page says "10:41" as the design does (another day is said with its date). */
const AT = `${new Date().toISOString().slice(0, 10)}T09:41:00Z`

const REASONS: readonly ReasonOption[] = [
  { code: 'DEFECT', words: w('Defect', 'Difetto'), needsNote: false },
  { code: 'WRONG_SIZE', words: w('Wrong size', 'Taglia sbagliata'), needsNote: false },
  { code: 'DAMAGED', words: w('Damaged in transit', 'Danneggiato nel trasporto'), needsNote: false },
  { code: 'OTHER', words: w('Other', 'Altro'), needsNote: true },
]

const money = (brand: number | null, factory: number | null, agreed = false, lineValue: number | null = null): RowMoney => ({
  currency: 'EUR',
  lineValue,
  brand,
  factory,
  match: brand === null || factory === null ? 'NONE' : agreed ? 'AGREED' : brand === factory ? 'EQUAL' : 'NOT_EQUAL',
  diff: brand === null || factory === null ? null : factory - brand,
  agreed: agreed ? brand : null,
  aboveValue: lineValue !== null && Math.max(brand ?? 0, factory ?? 0) > lineValue,
})

const photosOf = (photos: readonly DesignPhoto[]): SheetPhoto[] => photos.map(({ id, url }) => ({ id, url, shared: true }))
const FREE = { change: null, takeOut: null, putBack: null, amount: null, photos: null }

type Row = Partial<Omit<SheetLine, 'item' | 'wish' | 'reason' | 'photos'>> & { readonly what: string; readonly order?: Words; readonly size?: string; readonly why: string; readonly wants: Wish | null; readonly pictures: readonly DesignPhoto[] }
const row = (id: string, place: number, { what, order, size, why, wants, pictures, ...over }: Row): SheetLine => ({
  id,
  place,
  free: order === undefined,
  item: { description: what, order: order === undefined ? null : { id: `order-${order.en}`, label: order }, style: null, colourway: null, size: size ?? null },
  pieces: 1,
  received: null,
  reason: REASONS.find((reason) => reason.code === why) ?? { code: why, words: w(why) },
  reasonNote: null,
  wish: { code: wants, words: rowWishWords(wants) },
  state: w('Asked', 'Richiesto'),
  photos: photosOf(pictures),
  productUrl: null,
  decision: null,
  money: money(null, null),
  removed: null,
  may: FREE,
  ...over,
})

const sheetCase = (kind: SheetCase['kind'], id: string, number: string, over: Partial<SheetCase> & Pick<SheetCase, 'status' | 'next' | 'lines'>): SheetCase => ({
  key: `${kind}:${id}`,
  kind,
  id,
  number,
  yourRef: null,
  customer: null,
  channel: null,
  wish: null,
  note: null,
  owner: null,
  late: false,
  readOnly: false,
  href: `#${id}`,
  version: 1,
  opened: AT,
  lastUpdate: AT,
  photos: [],
  pictureUrl: over.lines[0]?.photos[0]?.url ?? null,
  out: [],
  may: { addRows: null, addPhotos: null, cancel: null },
  ...over,
})

// ---- the customer's cases (portal: the customer's own numbers) ----------------------------------------------------------------------

const yours = (n: number): Words => w(`Your order ${n}`, `Il vostro ordine ${n}`)
const series = (n: number): Words => w(`SO-2026-01${n}`)

const case7 = (order: (n: number) => Words): SheetLine[] => [
  row('l1', 1, { order: order(13), what: 'Touring jacket', size: '52', why: 'DEFECT', wants: 'REPLACE', pictures: JACKET_PHOTOS, money: money(48_000, 44_000, false, 52_000) }),
  row('l2', 2, { order: order(13), what: 'Rain trousers', size: 'M', pieces: 2, why: 'WRONG_SIZE', wants: 'CREDIT', pictures: TROUSERS_PHOTOS, money: money(26_000, 26_000, false, 26_000) }),
  row('l3', 3, { what: 'Zip pull missing on the jacket from the fair', why: 'OTHER', wants: null, pictures: ZIP_PHOTOS }),
]
const gloves = (over: Partial<SheetLine> = {}): SheetLine =>
  row('l4', 0, { order: yours(13), what: 'Gloves', size: 'L', why: 'WRONG_SIZE', wants: 'REPLACE', pictures: GLOVE_PHOTOS, removed: { at: AT, byYou: true, reason: 'asked by mistake' }, ...over })

const ASKED = { code: 'REQUESTED', words: w('Asked', 'Richiesto'), tone: 'info' } as const
const APPROVED = { code: 'SEND_IT_BACK', words: w('Approved — send it back', 'Approvato — da rispedire'), tone: 'warning' } as const
const CHANGE_HELD = rowHeld('AUTHORISED')
const LAST_ROW = w('The last row of a request is never taken out: cancel the request instead.', "L'ultima riga di una richiesta non si toglie mai: annullate invece la richiesta.")

const CASE_7 = sheetCase('RETURN', 'c7', '#7', { yourRef: 'BA-RET-07', status: ASKED, next: { words: w('We answer by 19/12/2026.', 'Vi rispondiamo entro il 19/12/2026.'), yours: false }, lines: case7(yours), out: [gloves()] })
const CASE_6 = sheetCase('RETURN', 'c6', '#6', {
  yourRef: 'BA-RET-06',
  status: APPROVED,
  next: { words: w('send it back.', 'rispedite la merce.'), yours: true },
  lines: [row('m1', 1, { order: yours(11), what: 'Race suit', size: '50', why: 'DAMAGED', wants: 'REPAIR', pictures: SUIT_PHOTOS, money: money(15_000, 15_000, true, 60_000), may: { ...FREE, change: CHANGE_HELD, takeOut: CHANGE_HELD } })],
})
const CLAIM_3 = sheetCase('COMPLAINT', 'q3', '#3', {
  yourRef: 'BA-QC-03',
  status: { code: 'INVESTIGATING', words: w('Being looked into', 'In esame'), tone: 'info' },
  next: { words: w('We answer by 24/12/2026.', 'Vi rispondiamo entro il 24/12/2026.'), yours: false },
  readOnly: true,
  lines: [row('k1', 1, { what: 'Race suit', size: '50', why: 'Seam opened', wants: 'NOTICE_ONLY', pictures: CLAIM_PHOTOS, money: null })],
})

const portalRead = (cases: readonly SheetCase[], seesPrices: boolean): SheetRead => ({
  door: 'portal',
  tab: 'OPEN',
  tabs: [{ id: 'ALL', count: 4 }, { id: 'OPEN', count: 3 }, { id: 'WAITING', count: 1 }, ...(seesPrices ? [{ id: 'NOT_EQUAL' as const, count: 1 }] : []), { id: 'CLOSED', count: 1 }],
  cases: seesPrices ? cases : cases.map((item) => ({ ...item, lines: item.lines.map((line) => ({ ...line, money: null })), out: item.out.map((line) => ({ ...line, money: null })) })),
  truncated: false,
  seesPrices,
  mayRequest: null,
  asOf: AT,
})

/** After the factory's approval the rows are held, and a decided row's amount too: each held cell says why. */
const DECIDED = amountHeld('INSPECTED', true)
const HELD_CASES: readonly SheetCase[] = [
  { ...CASE_7, status: APPROVED, next: CASE_6.next, out: [gloves({ may: { ...FREE, putBack: CHANGE_HELD } })], lines: CASE_7.lines.map((line) => ({ ...line, may: { ...FREE, change: CHANGE_HELD, takeOut: CHANGE_HELD, amount: line.id === 'l1' ? DECIDED : null } })) },
  { ...CASE_6, lines: CASE_6.lines.map((line) => ({ ...line, may: { ...line.may, amount: DECIDED } })) },
]
/** Two rows taken out: the customer's own (its button puts it back) and one the factory took out (held: only the factory puts it back). */
const FOLD_CASES: readonly SheetCase[] = [
  { ...CASE_7, out: [gloves(), row('l5', 0, { order: yours(12), what: 'Race suit', size: '54', why: 'DEFECT', wants: 'REPAIR', pictures: [], removed: { at: AT, byYou: false, reason: null }, may: { ...FREE, putBack: putBackHeld(false) } })] },
  { ...CASE_6, lines: CASE_6.lines.map((line) => ({ ...line, may: { ...line.may, takeOut: LAST_ROW } })) },
]

// ---- the office's face (its own series, the customer, the office band) ----------------------------------------------------------------

const ALPHA = { id: 'alpha', name: 'Brand Alpha S.r.l.', code: 'BRAND-A' }
const MOTO = { id: 'moto', name: 'Moto Demo Srl', code: 'DEMO-C01' }
const RACING = { id: 'racing', name: 'Demo Racing', code: 'DEMO-C02' }
const TO_AUTHORISE = { code: 'REQUESTED', words: w('To authorise', 'Da autorizzare'), tone: 'warning' } as const
const AUTHORISE = { words: w('Authorise or reject.', 'Autorizzare o rifiutare.'), yours: false }
const ARRIVED = w('The goods arrived: what comes back is fixed.', 'La merce è arrivata: cosa torna è fissato.')
const FIXED = { ...FREE, change: ARRIVED, takeOut: ARRIVED }

const OFFICE_READ: SheetRead = {
  door: 'office',
  tab: 'OPEN',
  tabs: [{ id: 'ALL', count: 6 }, { id: 'OPEN', count: 5 }, { id: 'ASKED', count: 2 }, { id: 'NOT_EQUAL', count: 1 }, { id: 'CLOSED', count: 1 }],
  cases: [
    sheetCase('RETURN', 'r41', 'R-2026-0041', {
      yourRef: 'BA-RET-07',
      customer: ALPHA,
      channel: 'PORTAL',
      note: 'Two pieces from the spring delivery; the fair jacket came without its zip pull.',
      status: TO_AUTHORISE,
      next: AUTHORISE,
      owner: 'Bea Demo',
      lines: case7(series).map((line) => ({ ...line, received: 0 })),
    }),
    sheetCase('RETURN', 'r42', 'R-2026-0042', {
      yourRef: 'MD-77',
      customer: MOTO,
      channel: 'LINK',
      note: 'The gloves are one size too big.',
      status: TO_AUTHORISE,
      next: AUTHORISE,
      lines: [row('g1', 1, { order: w('SO-2026-0098'), what: 'Gloves', size: 'L', pieces: 2, received: 0, why: 'WRONG_SIZE', wants: 'REPLACE', pictures: GLOVE_PHOTOS, money: money(9_000, null, false, 12_000) })],
    }),
    sheetCase('RETURN', 'r38', 'R-2026-0038', {
      yourRef: 'BA-RET-06',
      customer: ALPHA,
      channel: 'PORTAL',
      status: { code: 'AUTHORISED', words: w('Waiting for goods', 'In attesa della merce'), tone: 'info' },
      next: { words: w('Goods due by 31/12/2026.', 'Merce attesa entro il 31/12/2026.'), yours: false },
      owner: 'Bea Demo',
      lines: [row('m1', 1, { order: series(11), what: 'Race suit', size: '50', received: 0, why: 'DAMAGED', wants: 'REPAIR', pictures: SUIT_PHOTOS, money: money(15_000, 15_000, true, 60_000) })],
    }),
    sheetCase('RETURN', 'r35', 'R-2026-0035', {
      yourRef: 'DRT-12',
      customer: RACING,
      channel: 'OFFICE',
      status: { code: 'RECEIVED', words: w('Received', 'Ricevuto'), tone: 'info' },
      next: { words: w('Inspect and decide.', 'Controllare e decidere.'), yours: false },
      owner: 'Alex Demo',
      lines: [
        row('d1', 1, { order: w('SO-2026-0090'), what: 'Touring jacket', size: '48', received: 1, why: 'DEFECT', wants: 'CREDIT', pictures: [JACKET_PHOTOS[1]!, JACKET_PHOTOS[0]!], money: money(30_000, 30_000, false, 28_000), may: FIXED }),
        row('d2', 2, { order: w('SO-2026-0090'), what: 'Rain trousers', size: 'L', received: 1, why: 'WRONG_SIZE', wants: 'REPLACE', pictures: [], decision: w('Replace', 'Sostituzione'), may: { ...FIXED, amount: DECIDED } }),
      ],
    }),
    sheetCase('REPAIR', 'rep7', 'REP-2026-0007', {
      customer: MOTO,
      channel: 'OFFICE',
      status: { code: 'IN_REPAIR', words: w('In repair', 'In riparazione'), tone: 'info' },
      next: { words: w('Back by 08/01/2027.', 'Torna entro il 08/01/2027.'), yours: false },
      owner: 'Carlo Demo',
      readOnly: true,
      lines: [row('x1', 1, { order: w('SO-2026-0077'), what: 'Touring jacket', size: '50', why: 'Torn sleeve', wants: 'REPAIR', pictures: REPAIR_PHOTOS, money: null })],
    }),
  ],
  truncated: false,
  seesPrices: true,
  mayRequest: null,
  asOf: AT,
}

const tilesOf = (door: Door, words: (words: Words) => string): readonly OfficeTile[] | undefined =>
  door === 'portal'
    ? undefined
    : [
        { key: 'asked', count: 2, label: words(w('Asked by the customer — to authorise', 'Chiesti dal cliente — da autorizzare')), icon: Inbox, tone: 'blue' },
        { key: 'waiting', count: 1, label: words(w('Waiting for goods', 'In attesa della merce')), icon: Truck, tone: 'yellow' },
        { key: 'inspect', count: 1, label: words(w('Received — to inspect', 'Ricevuti — da controllare')), icon: SearchCheck, tone: 'orange' },
        { key: 'neq', count: 1, label: words(w('Amounts differ — to agree', 'Importi diversi — da concordare')), icon: TriangleAlert, tone: 'yellow' },
        { key: 'late', count: 0, label: words(w('Arrived after the deadline', 'Arrivati dopo la scadenza')), icon: Clock, tone: 'slate' },
      ]

// ---- the acts, answered here -----------------------------------------------------------------------------------------------------------

const DONE: ActAnswer = { ok: true, warnings: [] }
const numbered = (lines: readonly SheetLine[]): SheetLine[] => lines.map((line, index) => ({ ...line, place: index + 1 }))

/** One case of the read changed; every other stays the same object. */
const withCase = (read: SheetRead, at: Pick<RowAt, 'caseId'>, change: (item: SheetCase) => SheetCase): SheetRead => ({ ...read, cases: read.cases.map((item) => (item.id === at.caseId ? change(item) : item)) })
const withLine = (read: SheetRead, at: RowAt, change: (line: SheetLine) => SheetLine): SheetRead => withCase(read, at, (item) => ({ ...item, lines: item.lines.map((line) => (line.id === at.lineId ? change(line) : line)) }))

const photosAt = (read: SheetRead, at: PhotosAt): readonly SheetPhoto[] => {
  const item = read.cases.find((entry) => entry.id === at.caseId)
  return (at.lineId === null ? item : item?.lines.find((line) => line.id === at.lineId))?.photos ?? []
}
const withPhotos = (read: SheetRead, at: PhotosAt, change: (photos: readonly SheetPhoto[]) => readonly SheetPhoto[]): SheetRead =>
  at.lineId === null ? withCase(read, at, (item) => ({ ...item, photos: change(item.photos) })) : withLine(read, { caseId: at.caseId, lineId: at.lineId }, (line) => ({ ...line, photos: change(line.photos) }))

/** The made-up read's acts: what is typed changes it on the page, as the server's answer would. */
export function localActs(read: () => SheetRead, put: (change: (read: SheetRead) => SheetRead) => void): ReturnsActs {
  const { door } = read()
  const own = door === 'portal' ? 'brand' : 'factory'
  const amounts = (line: SheetLine, mine: number | null, agreed: boolean): SheetLine => {
    if (line.money === null) return line
    const [brand, factory] = own === 'brand' ? [mine, line.money.factory] : [line.money.brand, mine]
    return { ...line, money: money(brand, factory, agreed, line.money.lineValue) }
  }
  // The photos removed here, by place, and what an added one is called.
  const removed = new Map<string, readonly SheetPhoto[]>()
  const names = new Map<string, string>()
  let added = 0
  const placeOf = (at: PhotosAt) => `${at.caseId}/${at.lineId ?? ''}`
  const listed = (photo: SheetPhoto, out: ListedPhoto['removed'] = null): ListedPhoto => ({ id: photo.id, name: names.get(photo.id) ?? `${photo.id}.jpg`, contentType: 'image/jpeg', sizeBytes: 412_000, shared: photo.shared, url: photo.url, removed: out, held: null })
  const done = (change: (read: SheetRead) => SheetRead): Promise<ActAnswer> => {
    put(change)
    return Promise.resolve(DONE)
  }
  return {
    changeRow: (at, change) =>
      done((now) =>
        withLine(now, at, (line) => ({
          ...line,
          ...(change.pieces === undefined ? {} : { pieces: change.pieces }),
          ...(change.words === undefined ? {} : { item: { ...line.item, description: change.words } }),
          ...(change.wish === undefined ? {} : { wish: { code: change.wish, words: rowWishWords(change.wish) } }),
          ...(change.reason === undefined ? {} : { reason: REASONS.find((reason) => reason.code === change.reason!.code) ?? line.reason, reasonNote: change.reason.note }),
        })),
      ),
    takeOut: (at, reason) =>
      done((now) =>
        withCase(now, at, (item) => ({
          ...item,
          lines: numbered(item.lines.filter((line) => line.id !== at.lineId)),
          out: [...item.out, ...item.lines.filter((line) => line.id === at.lineId).map((line) => ({ ...line, removed: { at: AT, byYou: true, reason } }))],
        })),
      ),
    putBack: (at) =>
      done((now) =>
        withCase(now, at, (item) => ({ ...item, lines: numbered([...item.lines, ...item.out.filter((line) => line.id === at.lineId).map((line) => ({ ...line, removed: null }))]), out: item.out.filter((line) => line.id !== at.lineId) })),
      ),
    setAmount: (at, amount) => done((now) => withLine(now, at, (line) => amounts(line, amount, false))),
    takeTheirs: (at, seen) => done((now) => withLine(now, at, (line) => amounts(line, seen, true))),
    takeBack: (at) => done((now) => withLine(now, at, (line) => amounts(line, null, false))),
    orderPhotos: (at, ids) =>
      done((now) => {
        const inOrder = (photos: readonly SheetPhoto[]) => ids.flatMap((id) => photos.filter((entry) => entry.id === id))
        return at.lineId === null ? withCase(now, at, (item) => ({ ...item, photos: inOrder(item.photos) })) : withLine(now, { caseId: at.caseId, lineId: at.lineId }, (line) => ({ ...line, photos: inOrder(line.photos) }))
      }),
    // The made-up pictures are whole already.
    openPhoto: (id) => Promise.resolve(read().cases.flatMap((item) => [...item.photos, ...item.lines.flatMap((line) => line.photos)]).find((entry) => entry.id === id)?.url ?? null),
    photoList: (at) => Promise.resolve([...photosAt(read(), at).map((entry) => listed(entry)), ...(removed.get(placeOf(at)) ?? []).map((entry) => listed(entry, { at: AT, by: { side: own === 'brand' ? 'CUSTOMER' : 'FACTORY', name: 'Anna Demo' } }))]),
    addPhoto: (at, file) =>
      new Promise((answer) => {
        const reader = new FileReader()
        reader.onload = () => {
          const id = `added-${(added += 1)}`
          names.set(id, file.name)
          put((now) => withPhotos(now, at, (photos) => [...photos, { id, url: String(reader.result), shared: door === 'portal' }]))
          answer({ ok: true, id, waits: false })
        }
        reader.onerror = () => answer({ ok: false, words: w('It could not be read.', 'Non si è potuto leggere.') })
        reader.readAsDataURL(file)
      }),
    changePhoto: (at, id, act) => {
      const out = removed.get(placeOf(at)) ?? []
      const entry = [...photosAt(read(), at), ...out].find((photo) => photo.id === id)
      if (!entry) return Promise.resolve(DONE)
      removed.set(placeOf(at), act === 'remove' ? [entry, ...out] : out.filter((photo) => photo.id !== id))
      return done((now) => withPhotos(now, at, (photos) => (act === 'remove' ? photos.filter((photo) => photo.id !== id) : [...photos, entry])))
    },
    savePhoto: (id) => Promise.resolve(read().cases.flatMap((item) => [...item.photos, ...item.lines.flatMap((line) => line.photos)]).find((entry) => entry.id === id)?.url ?? null),
    history: (at) => Promise.resolve(historyOf(door, read().cases.find((item) => item.id === at.caseId)?.lines.find((line) => line.id === at.lineId) ?? null)),
    reasons: () => Promise.resolve(REASONS),
  }
}

/** The row's made-up history: each side's amount in force; agreed: this side took the other's. */
function historyOf(door: Door, line: SheetLine | null): AmountStep[] {
  const held = line?.money
  if (!held) return []
  const step = (side: AmountStep['side'], amount: number | null, at: string, takesTheOther: boolean): AmountStep[] =>
    amount === null ? [] : [{ id: `${side}-${at}`, side, person: door === 'office' && side === 'FACTORY' ? 'Bea Demo' : null, amount, currency: 'EUR', at, takesTheOther, inForce: true, withdrawnAt: null, withdrawnWords: null, note: door === 'office' && takesTheOther ? 'As agreed on the phone' : null }]
  const agreed = held.match === 'AGREED'
  return [...step('BRAND', held.brand, '2026-12-16T15:20:00Z', agreed && door === 'portal'), ...step('FACTORY', held.factory, '2026-12-17T08:05:00Z', agreed && door === 'office')]
}

// ---- "New return or claim" ---------------------------------------------------------------------------------------------------------

interface NewDesign {
  readonly draft: ReturnDraft
  readonly seesPrices: boolean
}

const delivered = (key: string, order: Words, description: string, size: string, canReturn: number, warning: string | null = null): DeliveredItem => ({ key, invoiceLineId: key, salesOrderLineId: null, size, description, order: { id: order.en, label: order }, canReturn, deliveredOn: '2026-12-04', warning })
const itemsOf = (door: Door): DeliveredItem[] => {
  const order = door === 'portal' ? yours : series
  return [delivered('d1', order(15), 'Race suit, red', '52', 2), delivered('d2', order(15), 'Race suit, red', '54', 1), delivered('d3', order(13), 'Touring jacket, black', '50', 1), delivered('d4', order(13), 'Touring jacket, black', '52', 0), delivered('d5', order(14), 'Rain jacket, yellow', 'L', 3), delivered('d6', order(9), 'Summer gloves, grey', 'M', 4, 'late')]
}
const NEW_PHOTOS = new Map([...SUIT_PHOTOS, ...ZIP_PHOTOS].map((entry) => [entry.id, entry.url]))
const draftFile = ({ id, alt }: DesignPhoto): DraftFile => ({ id, name: `${alt}.jpg`, type: 'image/jpeg', size: 2_400_000 })
const NEW_DRAFT: ReturnDraft = {
  ...BLANK_DRAFT,
  yourRef: 'BA-RET-08',
  message: 'Two pieces from the spring delivery. The jacket from the fair came without its zip pull.',
  rows: [
    { ...blankRow('n1'), item: { kind: 'SOLD', item: itemsOf('portal')[0]! }, pieces: 1, reason: 'DEFECT', wish: 'REPLACE', note: 'Knee seam opened', amount: 52_000, photos: SUIT_PHOTOS.slice(0, 2).map(draftFile) },
    { ...blankRow('n2'), item: { kind: 'FREE', words: 'Zip pull missing' }, pieces: 1, reason: 'OTHER', note: 'The jacket from the fair', photos: ZIP_PHOTOS.slice(0, 1).map(draftFile) },
  ],
}

// ---- the frames around the page --------------------------------------------------------------------------------------------------

const PORTAL_BAND: PortalBand = {
  title: 'Returns & claims',
  status: { label: 'Updated 10:41', tone: 'neutral' },
  actions: [{ id: 'start', label: 'New return or claim', variant: 'primary', size: 'lg', icon: createElement(Plus, { size: 18, 'aria-hidden': true }) }],
  more: [
    { id: 'repair', label: 'Ask for a repair or alteration' },
    { id: 'safety', label: 'Report a safety incident', disabled: true, description: 'Not open yet: our privacy notice for safety reports is not published.' },
  ],
  keys: [
    { keys: ['c'], words: 'New return or claim' },
    { keys: ['/'], words: 'Find' },
  ],
}

interface DesignModel {
  readonly read: SheetRead
  readonly start?: ReturnsGridViewProps['start']
  /** "New return or claim", drawn over the sheet. */
  readonly window?: NewDesign
}

const inTab = (tab: Tab, item: SheetCase): boolean =>
  tab === 'ALL' || tab === 'OPEN' ? true : tab === 'WAITING' ? item.next?.yours === true : tab === 'ASKED' ? item.status.code === 'REQUESTED' : tab === 'NOT_EQUAL' ? item.lines.some((line) => line.money?.match === 'NOT_EQUAL') : false
const found = (q: string, item: SheetCase): boolean => [item.number, item.yourRef, item.customer?.name, ...item.lines.map((line) => line.item.description)].some((words) => words?.toLowerCase().includes(q.trim().toLowerCase()))
const nothing = (): void => undefined

function SheetDesign({ model }: { model: DesignModel }) {
  const locale = useLocale()
  const { door } = model.read
  const [read, setRead] = useState(model.read)
  const [tab, setTab] = useState<Tab>(model.read.tab)
  const [q, setQ] = useState('')
  const [hidden, setHidden] = useState<ReadonlySet<ColumnId>>(() => new Set())
  // The acts read the page's newest data through the setter, so they are made once.
  const acts = useMemo<ReturnsActs>(() => {
    let now = model.read
    return localActs(
      () => now,
      (change) => {
        now = change(now)
        setRead(now)
      },
    )
  }, [model])
  const shown = useMemo<SheetRead>(() => ({ ...read, tab, cases: read.cases.filter((item) => inTab(tab, item) && found(q, item)) }), [read, tab, q])
  return createElement(ReturnsGridView, {
    door,
    read: shown,
    loading: false,
    error: null,
    tab,
    onTab: setTab,
    q,
    onQ: setQ,
    acts,
    tiles: tilesOf(door, (words) => say(words, locale)),
    // On the portal the band holds "New return or claim".
    ...(door === 'office' ? { onNew: nothing, onNewRepair: nothing } : {}),
    onExport: nothing,
    hidden,
    onCustomise: (column, on) =>
      setHidden((current) => {
        const next = new Set(current)
        if (on) next.delete(column)
        else next.add(column)
        return next
      }),
    start: model.start,
  })
}

/** The live window on a draft that only lives on this page: Send makes nothing, it says what it would. */
function NewWindowDesign({ model, door }: { model: NewDesign; door: Door }) {
  const { t, locale } = useReturnsWords()
  const [draft, setDraft] = useState(model.draft)
  const [previews, setPreviews] = useState<ReadonlyMap<string, string>>(NEW_PHOTOS)
  const [mode, setMode] = useState<'open' | 'small' | 'shut'>('open')
  const [layout, setLayout] = useState<GridLayout>(START_LAYOUT)
  const items = useMemo(() => itemsOf(door), [door])
  const desk = useMemo<ReturnDraftDesk>(() => {
    const readDelivered: ReturnDraftDesk['delivered'] = { state: 'ready', items }
    return {
      ready: true,
      kept: 'page',
      draft,
      delivered: readDelivered,
      reasons: REASONS,
      readAgain: nothing,
      edit: setDraft,
      addPhotos: async (rowKey, files) => {
        const taken = files.filter((file) => photoRefusal(file, 0) === null).map((file) => ({ file: { id: crypto.randomUUID(), name: file.name, type: file.type, size: file.size }, url: URL.createObjectURL(file) }))
        setPreviews((now) => new Map([...now, ...taken.map(({ file, url }) => [file.id, url] as const)]))
        setDraft((now) =>
          withFiles(
            now,
            rowKey,
            taken.map(({ file }) => file),
          ),
        )
        return files.flatMap((file) => photoRefusal(file, 0) ?? [])
      },
      dropPhoto: (id) => setDraft((now) => withoutFile(now, id)),
      preview: (id) => previews.get(id) ?? null,
      sending: null,
      failed: [],
      refusal: null,
      marked: new Map(),
      lost: [],
      send: async () => null,
      reopen: nothing,
      discard: async () => setDraft(BLANK_DRAFT),
    }
  }, [draft, items, previews])
  if (mode === 'shut') return null
  return createElement(NewReturnFrame, {
    door,
    desk,
    seesPrices: model.seesPrices,
    offline: false,
    t,
    locale,
    customers: CUSTOMERS,
    onCustomersAgain: nothing,
    small: mode === 'small',
    onSmall: (small) => setMode(small ? 'small' : 'open'),
    seedOrderId: null,
    onSeeded: nothing,
    lines: (host) => createElement(NewReturnLines, { host, layout, onLayout: setLayout }),
    onClose: () => setMode('shut'),
    onSent: nothing,
  })
}
const CUSTOMERS = [
  { id: 'alpha', name: 'Brand Alpha', code: 'ALPHA' },
  { id: 'beta', name: 'Brand Beta', code: 'BETA' },
]

function ReturnsGridDesign({ model }: { model: DesignModel }) {
  const locale = useLocale()
  const page: ReactNode = createElement(Fragment, null, createElement(SheetDesign, { model }), model.window ? createElement(NewWindowDesign, { model: model.window, door: model.read.door }) : null)
  if (model.read.door === 'office') return inShell('/sales/returns', page, 'owner')
  return createElement(ReaderProvider, { reader: 'outside' }, createElement(PortalShellView, { model: shellOf(locale, PORTAL_BAND) }, page))
}

export const PORTAL_READ = portalRead([CASE_7, CASE_6, CLAIM_3], true)
export const PORTAL_NO_PRICE_READ = portalRead([CASE_7, CASE_6, CLAIM_3], false)
export { OFFICE_READ, REASONS }
/** Why the rows of the held case do not change now (both languages), for the tests. */
export const HELD_WORDS: { readonly change: Held; readonly amount: Held } = { change: CHANGE_HELD, amount: DECIDED }

export const designScreen = defineDesignScreen<DesignModel>({
  screen: 'SCR-returns-grid',
  title: 'Returns & claims as ONE sheet — portal and office, the new window, the photos’ big view (s4: N28 · N29 · N30)',
  view: ReturnsGridDesign,
  cases: [
    {
      id: 'portal',
      label: 'Customer admin with the price right: 3 cases, a free row, "≠ −40.00", "✓ agreed", photos with +N, a claim read-only',
      model: { read: PORTAL_READ },
      note: 'Tabs, "3 cases · 5 rows", Find, Autosave, Customise, Export. Money pinned right: Your amount · Same? · Factory amount. Type in the cells: Enter saves on this page only (nothing is sent). Case #7: row 1 ≠ −40.00 (✓ = take the factory’s amount), row 2 ✓ same, row 3 a free row. Case #6 ✓ agreed (its rows are held: hover or focus says why). Claim #3 opens its page. Foot: Taken out (1) · Put it back.',
    },
    { id: 'portal-not-equal', label: 'The "≠ −40.00" pill opened: the two amounts, their history, and "Take the factory’s amount"', model: { read: PORTAL_READ, start: { amounts: { caseKey: CASE_7.key, lineId: 'l1' } } }, note: 'The same window as the Prices sheet’s. In the grid the same act is the ✓ in the act column; on a phone, the card’s button.' },
    { id: 'portal-no-price', label: 'The same customer page without the price right: no money band, one sentence why', model: { read: PORTAL_NO_PRICE_READ }, note: 'The money band is not drawn at all (no "—"), nor the "Amounts differ" tab.' },
    { id: 'portal-held', label: 'After the factory approved: the rows are held, a decided row’s amount too — each cell says why on hover and focus', model: { read: portalRead(HELD_CASES, true) }, note: 'Focus a held cell with the arrow keys: the foot says why. On a phone: the lock beside the value.' },
    { id: 'portal-taken-out', label: 'The fold "Taken out (2)" opened: every row with its own "Put it back", one held (the factory took it out)', model: { read: portalRead(FOLD_CASES, true), start: { outOpen: true } } },
    {
      id: 'office',
      label: 'The office: Customer, the OFFICE band, MONEY (Brand amount · Same? · Factory amount), the tiles, a repair read-only',
      model: { read: OFFICE_READ },
      note: 'The customer’s wish per row ("They want"), its note and how the case came. The brand’s amount is locked; "Factory amount" is typed. ✓ = accept the brand’s amount (a small window asks why). R-2026-0035 row 1 is above the row’s value: a warning, never a stop.',
    },
    { id: 'office-not-equal', label: 'The office’s window of the two amounts: the reason, Accept, the history with the person’s name on its own side', model: { read: OFFICE_READ, start: { amounts: { caseKey: 'RETURN:r41', lineId: 'l1' } } } },
    {
      id: 'new-window',
      label: 'New return or claim: your reference, message, photos of the whole case, 2 rows filled (one delivered item, one free row) and 4 empty ones, photos per row, Add from orders…',
      model: { read: PORTAL_READ, window: { draft: NEW_DRAFT, seesPrices: true } },
      note: 'WHAT · HOW MANY · PHOTOS · MONEY on the lines grid. Type in the cells: the draft lives on this page only and nothing is sent. The Item list: what was delivered (one already asked: its pick says so) and "Free row". Empty rows are never sent.',
    },
    { id: 'new-window-empty', label: 'The same window empty: six rows to start, Send held with its reason', model: { read: PORTAL_READ, window: { draft: BLANK_DRAFT, seesPrices: true } } },
    { id: 'new-window-no-price', label: 'Without the price right: no Money band in the window', model: { read: PORTAL_NO_PRICE_READ, window: { draft: NEW_DRAFT, seesPrices: false } } },
    { id: 'new-window-office', label: 'The office’s door: the customer first (the rows wait for it), "Create the case"', model: { read: OFFICE_READ, window: { draft: BLANK_DRAFT, seesPrices: true } } },
    { id: 'photos-big-view', label: 'The big view of a row’s photos: ★ Main on photo 1, Make main · Move earlier · Move later', model: { read: PORTAL_READ, start: { photos: { caseKey: CASE_7.key, lineId: 'l1', index: 0 } } }, note: 'Press → and then Make main: the photo takes place 1 in the cell too (on this page only, nothing is sent). Held buttons say why. The keys stand in the ONE ⓘ. Take out and Put it back come with session 3’s file routes.' },
  ],
})
