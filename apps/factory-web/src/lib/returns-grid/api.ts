import { AMOUNT_MATCHES, amountRefusalOf, AMOUNT_REFUSAL_WORDS, withdrawActOf, WITHDRAW_REASON_WORDS } from '@nexus/factory-domain/sales/returns/amounts'
import { BEFORE_GOODS, isFinal, RETURN_STATUSES, type ReturnDisposition, type ReturnStatus } from '@nexus/factory-domain/sales/returns/rules'
import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../api/client'
import { browserAddress } from '../api/browser-address'
import { formatDate } from '../i18n/format'
import { returnHref, type ReturnsCan } from '../../areas/sales/returns/model'
import { caseItemSchema, openCaseFile, type CaseItem } from '../../portal/customer/returns/api'
import { downloadLink, presignedSchema } from '../../record-panels/api'
import { previewLink } from '../../record-panels/files/api'
import { putToStore, sha256Hex } from '../../record-panels/store'
import { caseHref, stateTone } from '../../portal/customer/returns/model'
import { amountText, linePicture, TABS, WISHES, type AmountStep, type Door, type Held, type ListedPhoto, type PhotosAt, type ReasonOption, type RowAt, type RowChange, type RowMoney, type SheetCase, type SheetLine, type SheetPhoto, type SheetRead, type Tab, type Tone, type Words } from './model'
import { FINAL_HELD, HELD, PORTAL_HELD } from './refusals'

/**
 * s4 (N28 · N29 · N30) — the returns sheet's data, both doors: the two grid reads exactly as the server writes them (apps/factory-api
 * modules/sales/portal-returns and modules/sales/returns, the `s4` blocks of their contracts), the small pictures read after the rows,
 * the writes of one row and of its two amounts, the amounts' history and the reasons; and the two pure makers of what the sheet draws
 * (`portalSheetOf`, `officeSheetOf`). No React: ./use-returns-grid.ts reads and writes with these.
 *
 * MONEY WALL: a person without the price right gets the same answer WITHOUT its money fields (the API strips them), so each is optional
 * here and the sheet then holds no amount, no "Amounts differ" tab and no `money` on any row. BRAND WALL: the portal's answer names
 * its own party only; nothing of the office is asked for on that door.
 */

// ---- the answers ---------------------------------------------------------------------------------------------------------------------

const words = z.object({ en: z.string(), it: z.string() })
const held = z.object({ allowed: z.boolean(), held: words.nullable() })
const named = z.object({ code: z.string(), name: z.string() })
const numbered = z.object({ id: z.string(), number: z.string() })
const wishOf = z.object({ code: z.enum(WISHES).nullable(), words })
const caseWish = z.object({ code: z.string(), words }).nullable()
const codeWords = z.object({ code: z.string(), words })

/** Minor units, or none; a field the price right takes away is not there at all. */
const minor = z.number().int().nullable().optional()
export const moneyCellSchema = z.object({
  currency: z.string().nullable().optional(),
  lineValue: minor,
  brandAmount: minor,
  factoryAmount: minor,
  amountMatch: z.enum(AMOUNT_MATCHES).optional(),
  amountDiff: minor,
  agreedAmount: minor,
  aboveValue: z.boolean().optional(),
  brandAt: z.string().nullable().optional(),
  factoryAt: z.string().nullable().optional(),
  credited: minor,
  creditNote: z.string().nullable().optional(),
})
export type MoneyCell = z.infer<typeof moneyCellSchema>
const moneyCell = moneyCellSchema.nullable().optional()

const rowBase = {
  id: z.string(),
  seq: z.number(),
  kind: z.enum(['SOLD', 'FREE']),
  pieces: z.number(),
  reason: codeWords,
  reasonNote: z.string().nullable(),
  serial: z.string().nullable(),
  wish: wishOf,
  state: words,
  money: moneyCell,
  version: z.number(),
}

export const portalGridSchema = z.object({
  tab: z.enum(['ALL', 'OPEN', 'WAITING', 'NOT_EQUAL', 'CLOSED']),
  tabs: z.array(z.object({ tab: z.enum(['ALL', 'OPEN', 'WAITING', 'CLOSED']), count: z.number() })),
  notEqualCount: z.number().optional(),
  cases: z.array(
    z.object({
      type: z.literal('RETURN'),
      id: z.string(),
      number: z.string(),
      yourRef: z.string().nullable(),
      opened: z.string(),
      status: z.string(),
      state: z.string(),
      words,
      next: z.object({ forYou: z.boolean(), code: z.string(), words }),
      open: z.boolean(),
      lastUpdate: z.string(),
      version: z.number(),
      wish: caseWish,
      note: z.string().nullable(),
      mainPhotoId: z.string().nullable(),
      photos: z.array(z.object({ id: z.string() })),
      rows: z.array(
        z.object({
          ...rowBase,
          item: z.object({
            description: z.string(),
            order: z.object({ id: z.string(), yourNumber: z.object({ seq: z.number(), words }).nullable(), yourRef: z.string().nullable() }).nullable(),
            style: named.nullable(),
            colourway: named.nullable(),
            size: z.string().nullable(),
          }),
          photos: z.array(z.object({ id: z.string() })),
          removed: z.object({ at: z.string(), byYou: z.boolean(), reason: z.string().nullable() }).nullable(),
          may: z.object({ change: held, putBack: held.nullable(), amount: held }),
        }),
      ),
      rowsTakenOut: z.number(),
      may: z.object({ addRows: held, addPhotos: held, cancel: held }),
    }),
  ),
  complaints: z.array(caseItemSchema),
  seesPrices: z.boolean(),
  mayRequest: z.boolean(),
  mayUpload: z.boolean(),
  asOf: z.string(),
})
export type PortalGrid = z.infer<typeof portalGridSchema>
type PortalCase = PortalGrid['cases'][number]
type PortalRow = PortalCase['rows'][number]

const officePhoto = z.object({ id: z.string(), shared: z.boolean() })
export const officeGridSchema = z.object({
  tab: z.enum(['ALL', 'OPEN', 'ASKED', 'NOT_EQUAL', 'CLOSED']),
  tabs: z.array(z.object({ tab: z.enum(['ALL', 'OPEN', 'ASKED', 'CLOSED']), count: z.number() })),
  notEqualCount: z.number().optional(),
  cases: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      customerRef: z.string().nullable(),
      party: z.object({ id: z.string(), code: z.string(), legalName: z.string() }),
      status: z.enum(RETURN_STATUSES),
      channel: z.string(),
      wish: caseWish,
      customerNote: z.string().nullable(),
      ownerId: z.string().nullable(),
      goodsDueBy: z.string().nullable(),
      late: z.boolean(),
      requestedAt: z.string(),
      updatedAt: z.string(),
      version: z.number(),
      photos: z.array(officePhoto),
      mainPhotoId: z.string().nullable(),
      rows: z.array(
        z.object({
          ...rowBase,
          item: z.object({
            description: z.string(),
            order: numbered.nullable(),
            invoice: z.object({ id: z.string(), number: z.string().nullable() }).nullable(),
            style: named.nullable(),
            colourway: named.nullable(),
            size: z.string().nullable(),
          }),
          received: z.number(),
          decision: z.object({ disposition: z.string(), goodsOutcome: z.string().nullable() }).nullable(),
          creditAmount: minor,
          photos: z.array(officePhoto),
          removed: z.object({ at: z.string(), byOffice: z.boolean(), reason: z.string().nullable() }).nullable(),
          stays: words.nullable(),
        }),
      ),
      rowsTakenOut: z.number(),
    }),
  ),
  truncated: z.boolean(),
  seesPrices: z.boolean(),
  asOf: z.string(),
})
export type OfficeGrid = z.infer<typeof officeGridSchema>
type OfficeCase = OfficeGrid['cases'][number]
type OfficeRow = OfficeCase['rows'][number]

export type Grid = PortalGrid | OfficeGrid
export type GridRow = PortalRow | OfficeRow

export interface GridTerms {
  readonly tab: Tab
  readonly q: string
}

/** The server's longest search. */
const Q_MAX = 80

/** The rows taken out are always asked for (`removed=1`): the fold at the case's foot shows them, each with its "Put it back". */
/** `f`: the page's filter bar (N33), at both doors. */
export const readPortalGrid = (api: ApiClient, terms: GridTerms & { readonly f: string }, signal?: AbortSignal): Promise<PortalGrid> =>
  api.get('/portal/returns/grid', { query: { tab: terms.tab, q: terms.q.trim().slice(0, Q_MAX) || undefined, f: terms.f || undefined, removed: '1' }, schema: portalGridSchema, signal })
export const readOfficeGrid = (api: ApiClient, terms: GridTerms & { readonly f: string }, signal?: AbortSignal): Promise<OfficeGrid> =>
  api.get('/sales/returns/grid', { query: { tab: terms.tab, q: terms.q.trim().slice(0, Q_MAX) || undefined, f: terms.f || undefined, removed: '1' }, schema: officeGridSchema, signal })

/** A row of the read by its place, or null (its case left the tab, or the row is gone). */
export function rowIn(grid: Grid | null, at: RowAt): GridRow | null {
  const item = (grid?.cases as readonly { id: string; rows: readonly GridRow[] }[] | undefined)?.find((entry) => entry.id === at.caseId)
  return item?.rows.find((row) => row.id === at.lineId) ?? null
}
export const versionIn = (grid: Grid | null, caseId: string): number | null => (grid?.cases as readonly { id: string; version: number }[] | undefined)?.find((entry) => entry.id === caseId)?.version ?? null

/** The read with one row's money as an amount write answered it; the same read when the row is not in it. */
export function withMoney<G extends Grid>(grid: G, at: RowAt, money: MoneyCell | null): G {
  if (rowIn(grid, at) === null) return grid
  const cases = (grid.cases as readonly (PortalCase | OfficeCase)[]).map((item) => (item.id !== at.caseId ? item : { ...item, rows: (item.rows as readonly GridRow[]).map((row) => (row.id === at.lineId ? { ...row, money } : row)) }))
  return { ...grid, cases } as G
}

/** The photos of a row, or of the whole case, as read; none when the read does not hold them. */
export function photoIdsIn(grid: Grid | null, { caseId, lineId }: PhotosAt): string[] {
  const item = (grid?.cases as readonly (PortalCase | OfficeCase)[] | undefined)?.find((entry) => entry.id === caseId)
  const photos: ReadonlyArray<{ readonly id: string }> | undefined = lineId === null ? item?.photos : (item?.rows as readonly GridRow[] | undefined)?.find((row) => row.id === lineId)?.photos
  return (photos ?? []).map((photo) => photo.id)
}

/** The read with those photos in the order of `ids`; one that `ids` does not name stays after them. */
export function withPhotoOrder<G extends Grid>(grid: G, { caseId, lineId }: PhotosAt, ids: readonly string[]): G {
  const place = new Map(ids.map((id, index) => [id, index]))
  const inOrder = <P extends { readonly id: string }>(photos: readonly P[]): P[] => [...photos].sort((a, b) => (place.get(a.id) ?? ids.length) - (place.get(b.id) ?? ids.length))
  const cases = (grid.cases as readonly (PortalCase | OfficeCase)[]).map((item) => {
    if (item.id !== caseId) return item
    if (lineId === null) return { ...item, photos: inOrder<{ readonly id: string }>(item.photos) }
    return { ...item, rows: (item.rows as readonly GridRow[]).map((row) => (row.id === lineId ? { ...row, photos: inOrder<{ readonly id: string }>(row.photos) } : row)) }
  })
  return { ...grid, cases } as G
}

// ---- the pictures, after the rows --------------------------------------------------------------------------------------------------------

/** The most returns one pictures read takes (the server's PICTURES_MAX, apps/factory-api product/images/small-pictures.ts). */
export const PICTURES_MAX = 200
/** An address lives 60 seconds: it counts as gone a little before, so no picture opens with one that just ended. */
const PICTURE_MARGIN_MS = 5_000

export interface Small {
  readonly url: string
  /** When the address stops opening, in ms. */
  readonly until: number
}
/** What the pictures reads said so far: by photo and by row (its product's); null: asked, and there is no small picture. */
export interface Pictures {
  readonly photos: ReadonlyMap<string, Small | null>
  readonly products: ReadonlyMap<string, Small | null>
  /** The returns asked, with when their answer ends (a photo added since is asked for again). */
  readonly asked: ReadonlyMap<string, number>
}
export const NO_PICTURES: Pictures = Object.freeze({ photos: new Map(), products: new Map(), asked: new Map() })

const small = z.object({ url: z.string().transform(browserAddress), expiresAt: z.string() }).nullable()
const products = z.array(z.object({ lineId: z.string(), small }))
export const portalPicturesSchema = z.object({ photos: z.array(z.object({ fileId: z.string(), small })), products, asOf: z.string() })
export const officePicturesSchema = z.object({ photos: z.array(z.object({ id: z.string(), contentType: z.string(), small })), products, asOf: z.string() })

const pictureOf = (value: z.infer<typeof small>): Small | null => (value === null ? null : { url: value.url, until: Date.parse(value.expiresAt) - PICTURE_MARGIN_MS })

/** The returns whose pictures are asked for now: never asked, a photo not known yet, or addresses that ended. */
export function picturesWanted(grid: Grid, have: Pictures, now: number): string[] {
  return (grid.cases as readonly (PortalCase | OfficeCase)[])
    .filter((item) => {
      const until = have.asked.get(item.id)
      if (until === undefined || until <= now) return true
      const photos = [...item.photos, ...(item.rows as readonly GridRow[]).flatMap((row) => (row.removed === null ? row.photos : []))]
      return photos.some((photo) => !have.photos.has(photo.id))
    })
    .map((item) => item.id)
}

/**
 * The returns with a photo that was asked for and has no small picture: the worker makes it some seconds after the upload (and never for a
 * HEIC). `key` names the photos it lacks: the same key asked again is one more try, another photo is a new one.
 */
export function picturesLacking(grid: Grid, have: Pictures): { readonly id: string; readonly key: string }[] {
  return (grid.cases as readonly (PortalCase | OfficeCase)[]).flatMap((item) => {
    const photos = [...item.photos, ...(item.rows as readonly GridRow[]).flatMap((row) => (row.removed === null ? row.photos : []))]
    const lacks = photos.filter((photo) => have.photos.get(photo.id) === null).map((photo) => photo.id)
    return lacks.length > 0 ? [{ id: item.id, key: `${item.id}:${lacks.join(',')}` }] : []
  })
}

/** The small pictures of at most PICTURES_MAX returns, put with those known already. */
export async function readPictures(api: ApiClient, door: Door, grid: Grid, returnIds: readonly string[], have: Pictures, signal?: AbortSignal): Promise<Pictures> {
  const answer =
    door === 'portal'
      ? await api.post('/portal/returns/pictures', { body: { returnIds }, schema: portalPicturesSchema, signal }).then((read) => ({ ...read, photos: read.photos.map((photo) => ({ id: photo.fileId, small: photo.small })) }))
      : await api.post('/sales/returns/pictures', { body: { returnIds }, schema: officePicturesSchema, signal })
  const photos = new Map(have.photos)
  const goods = new Map(have.products)
  const asked = new Map(have.asked)
  // What was asked and is not in the answer has no picture (a row of no product, a photo this person may not open): never asked twice.
  const items = (grid.cases as readonly (PortalCase | OfficeCase)[]).filter((item) => returnIds.includes(item.id))
  for (const item of items) for (const photo of [...item.photos, ...(item.rows as readonly GridRow[]).flatMap((row) => row.photos)]) photos.set(photo.id, null)
  for (const photo of answer.photos) photos.set(photo.id, pictureOf(photo.small))
  for (const line of answer.products) goods.set(line.lineId, pictureOf(line.small))
  const ends = [...answer.photos, ...answer.products].flatMap((entry) => (entry.small === null ? [] : [Date.parse(entry.small.expiresAt) - PICTURE_MARGIN_MS]))
  const until = ends.length > 0 ? Math.min(...ends) : Date.parse(answer.asOf) + 60_000
  for (const id of returnIds) asked.set(id, until)
  return { photos, products: goods, asked }
}

// ---- what the sheet draws --------------------------------------------------------------------------------------------------------------------

/** A row's money, or null without the price right (the API left it out) and where the server has none. */
function moneyOf(cell: MoneyCell | null | undefined, seesPrices: boolean): RowMoney | null {
  if (!seesPrices || cell === null || cell === undefined || cell.amountMatch === undefined) return null
  return {
    currency: cell.currency ?? null,
    lineValue: cell.lineValue ?? null,
    brand: cell.brandAmount ?? null,
    factory: cell.factoryAmount ?? null,
    match: cell.amountMatch,
    diff: cell.amountDiff ?? null,
    agreed: cell.agreedAmount ?? null,
    aboveValue: cell.aboveValue ?? false,
    ...(cell.credited === null || cell.credited === undefined ? {} : { credited: cell.credited, creditNote: cell.creditNote ?? null }),
  }
}

const photosOf = (photos: ReadonlyArray<{ readonly id: string; readonly shared?: boolean }>, pictures: Pictures): SheetPhoto[] => photos.map((photo) => ({ id: photo.id, url: pictures.photos.get(photo.id)?.url ?? null, shared: photo.shared ?? true }))

/** The live rows 1 to n and, apart, the rows taken out (their place is the one they had among all the case's rows). */
function placed<R extends { readonly removed: unknown }>(rows: readonly R[], make: (row: R, place: number, live: number) => SheetLine): { lines: SheetLine[]; out: SheetLine[] } {
  const live = rows.filter((row) => row.removed === null)
  return { lines: live.map((row, index) => make(row, index + 1, live.length)), out: rows.flatMap((row, index) => (row.removed === null ? [] : [make(row, index + 1, live.length)])) }
}

/** The case's picture: its own first photo or its first row's (`mainPhotoId`), else the first row's product. */
const casePicture = (mainPhotoId: string | null, lines: readonly SheetLine[], pictures: Pictures): string | null => (mainPhotoId === null ? null : (pictures.photos.get(mainPhotoId)?.url ?? null)) ?? (lines[0] ? linePicture(lines[0]) : null)

/** The tabs with their counts; "Amounts differ" in its place only with the price right. */
const tabsOf = (door: Door, read: { readonly tabs: ReadonlyArray<{ readonly tab: string; readonly count: number }>; readonly notEqualCount?: number | undefined; readonly seesPrices: boolean }): SheetRead['tabs'] =>
  TABS[door].flatMap((id) => {
    const count = id === 'NOT_EQUAL' ? (read.seesPrices ? read.notEqualCount : undefined) : read.tabs.find((entry) => entry.tab === id)?.count
    return count === undefined ? [] : [{ id: id as Tab, count }]
  })

const NO_WORDS: Words = Object.freeze({ en: '', it: '' })

// ---- the portal

export interface PortalSheetOptions {
  /** The portal's address (`/p/<party>`). */
  readonly prefix: string
  /** The office looks at the portal as the customer: it reads, never acts. */
  readonly preview?: boolean | undefined
}

/** The customer's sheet: its returns, and its complaints read-only, newest first. */
export function portalSheetOf(read: PortalGrid, pictures: Pictures, options: PortalSheetOptions): SheetRead {
  const why = (may: { readonly allowed: boolean; readonly held: Words | null }): Held => (may.allowed ? null : options.preview ? PORTAL_HELD.preview : (may.held ?? PORTAL_HELD.now))
  const returns = read.cases.map((item) => portalCase(item, pictures, read.seesPrices, options.prefix, why))
  const complaints = read.complaints.map((item) => complaintCase(item, options.prefix))
  return {
    door: 'portal',
    tab: read.tab,
    tabs: tabsOf('portal', read),
    cases: byDate([...returns, ...complaints]),
    truncated: false,
    seesPrices: read.seesPrices,
    mayRequest: read.mayRequest ? null : options.preview ? PORTAL_HELD.preview : PORTAL_HELD.ask,
    asOf: read.asOf,
  }
}

function portalCase(item: PortalCase, pictures: Pictures, seesPrices: boolean, prefix: string, why: (may: { allowed: boolean; held: Words | null }) => Held): SheetCase {
  const { lines, out } = placed(item.rows, (row: PortalRow, place, live): SheetLine => {
    const change = why(row.may.change)
    return {
      id: row.id,
      place,
      free: row.kind === 'FREE',
      item: {
        description: row.item.description,
        order: row.item.order ? { id: row.item.order.id, label: row.item.order.yourNumber?.words ?? YOUR_ORDER } : null,
        style: row.item.style?.name ?? null,
        colourway: row.item.colourway?.name ?? null,
        size: row.item.size,
      },
      pieces: row.pieces,
      received: null,
      reason: row.reason,
      reasonNote: row.reasonNote,
      wish: row.wish,
      state: row.state,
      photos: photosOf(row.photos, pictures),
      productUrl: pictures.products.get(row.id)?.url ?? null,
      decision: null,
      money: moneyOf(row.money, seesPrices),
      removed: row.removed,
      may: {
        change,
        takeOut: change ?? (live <= 1 ? PORTAL_HELD.lastRow : null),
        putBack: row.may.putBack === null ? null : why(row.may.putBack),
        amount: why(row.may.amount),
        photos: row.removed !== null ? HELD.out : why(item.may.addPhotos),
      },
    }
  })
  return {
    key: `RETURN:${item.id}`,
    kind: 'RETURN',
    id: item.id,
    number: item.number,
    yourRef: item.yourRef,
    customer: null,
    channel: null,
    wish: item.wish?.words ?? null,
    note: item.note,
    status: { code: item.state, words: item.words, tone: stateTone('RETURN', item.state) },
    // A closed case's next step only says its status again.
    next: item.open ? { words: item.next.words, yours: item.next.forYou } : null,
    owner: null,
    late: false,
    readOnly: false,
    href: caseHref(prefix, 'RETURN', item.id),
    version: item.version,
    opened: item.opened,
    lastUpdate: item.lastUpdate,
    photos: photosOf(item.photos, pictures),
    pictureUrl: casePicture(item.mainPhotoId, lines, pictures),
    lines,
    out,
    may: { addRows: why(item.may.addRows), addPhotos: why(item.may.addPhotos), cancel: why(item.may.cancel) },
  }
}

/** An order with no number of its own yet. */
export const YOUR_ORDER: Words = Object.freeze({ en: 'Your order', it: 'Il vostro ordine' })
const COMPLAINT_HELD: Words = Object.freeze({ en: 'A quality claim changes on its own page: open it.', it: 'Un reclamo si cambia nella sua pagina: apritela.' })

/** A complaint as one read-only line that opens its own page: what it is about stands in its `lines`, nothing of it is an act here. */
function complaintCase(item: CaseItem, prefix: string): SheetCase {
  return {
    key: `COMPLAINT:${item.id}`,
    kind: 'COMPLAINT',
    id: item.id,
    number: item.number,
    yourRef: item.yourRef,
    customer: null,
    channel: null,
    wish: null,
    note: null,
    status: { code: item.state, words: item.words, tone: stateTone('COMPLAINT', item.state) },
    next: item.open ? { words: item.next.words, yours: item.next.forYou } : null,
    owner: null,
    late: false,
    readOnly: true,
    href: caseHref(prefix, 'COMPLAINT', item.id),
    version: 0,
    opened: item.opened,
    lastUpdate: item.lastUpdate,
    photos: [],
    pictureUrl: null,
    lines: item.items.map(
      (entry, index): SheetLine => ({
        id: `${item.id}-${index + 1}`,
        place: index + 1,
        free: true,
        item: { description: entry.description, order: null, style: null, colourway: null, size: entry.size },
        pieces: entry.pieces ?? 0,
        received: null,
        reason: { code: '', words: NO_WORDS },
        reasonNote: null,
        wish: { code: null, words: NO_WORDS },
        state: item.words,
        photos: [],
        productUrl: null,
        decision: null,
        money: null,
        removed: null,
        may: { change: COMPLAINT_HELD, takeOut: COMPLAINT_HELD, putBack: COMPLAINT_HELD, amount: COMPLAINT_HELD, photos: COMPLAINT_HELD },
      }),
    ),
    out: [],
    may: { addRows: COMPLAINT_HELD, addPhotos: COMPLAINT_HELD, cancel: COMPLAINT_HELD },
  }
}

/** Newest first, as both reads come; the same moment keeps the order given. */
const byDate = (cases: readonly SheetCase[]): SheetCase[] => [...cases].sort((one, other) => Date.parse(other.opened) - Date.parse(one.opened))

// ---- the office

/** The rights the office's holds read (areas/sales/returns `returnsCan`). */
export type OfficeCan = Pick<ReturnsCan, 'manage' | 'decide' | 'inspect' | 'price' | 'filesUpload'>

export interface OfficeSheetOptions {
  /** The company's address (`/w/<company>`). */
  readonly prefix: string
  readonly can: OfficeCan
  /** The office people by id (GET /tasks/assignees): who looks after a case. Not read: no name, never an id on the screen. */
  readonly people: ReadonlyMap<string, string>
  /** Repairs, ready to draw (read-only), merged by date. */
  readonly more?: readonly SheetCase[] | undefined
}

/** A return's status in the office's words (messages sales-returns.json; "To authorise" and "Waiting for goods" as the design says them) and its tone. */
export const OFFICE_STATUS: Readonly<Record<ReturnStatus, { readonly words: Words; readonly tone: Tone }>> = Object.freeze({
  REQUESTED: { words: { en: 'To authorise', it: 'Da autorizzare' }, tone: 'warning' },
  AUTHORISED: { words: { en: 'Waiting for goods', it: 'In attesa della merce' }, tone: 'info' },
  RECEIVED: { words: { en: 'Received', it: 'Ricevuto' }, tone: 'info' },
  INSPECTED: { words: { en: 'Inspected', it: 'Controllato' }, tone: 'success' },
  CLOSED: { words: { en: 'Closed', it: 'Chiuso' }, tone: 'neutral' },
  REJECTED: { words: { en: 'Rejected', it: 'Rifiutato' }, tone: 'neutral' },
  CANCELLED: { words: { en: 'Cancelled', it: 'Annullato' }, tone: 'neutral' },
})

/** What the office does next, from the STATUS only (and the day the goods are due): never from the amounts (review #14). */
export function officeNextOf(item: Pick<OfficeCase, 'status' | 'goodsDueBy' | 'late'>): Words | null {
  switch (item.status) {
    case 'REQUESTED':
      return { en: 'Authorise or reject.', it: 'Autorizzare o rifiutare.' }
    case 'AUTHORISED': {
      if (item.goodsDueBy === null) return { en: 'Wait for the goods.', it: 'Attendere la merce.' }
      const [en, it] = (['en', 'it'] as const).map((locale) => formatDate(item.goodsDueBy!, { locale }))
      return item.late ? { en: `Goods late: due by ${en}.`, it: `Merce in ritardo: attesa entro il ${it}.` } : { en: `Goods due by ${en}.`, it: `Merce attesa entro il ${it}.` }
    }
    case 'RECEIVED':
      return { en: 'Inspect and decide.', it: 'Controllare e decidere.' }
    case 'INSPECTED':
      return { en: 'Every row is decided: finish it.', it: 'Ogni riga è decisa: concludere il reso.' }
    default:
      return null
  }
}

/** A decision in the office's words (messages sales-returns.json `disposition.*`). */
const DECISION_WORDS: Readonly<Record<ReturnDisposition, Words>> = Object.freeze({
  REPAIR: { en: 'Repair', it: 'Riparazione' },
  REMAKE: { en: 'Remake', it: 'Rifacimento' },
  REPLACE: { en: 'Replace', it: 'Sostituzione' },
  CREDIT_ONLY: { en: 'Credit only', it: 'Solo accredito' },
  RETURN_UNCHANGED: { en: 'Return unchanged', it: 'Restituzione tal quale' },
  SCRAP: { en: 'Scrap', it: 'Rottamazione' },
  SIZE_EXCHANGE: { en: 'Size exchange', it: 'Cambio taglia' },
  OURS: { en: 'It is ours', it: 'È nostro' },
})

/** "Credit only € 300.00" to a person with the price right, the words alone to anyone else (the money wall). */
function decisionOf(row: OfficeRow, seesPrices: boolean): Words | null {
  if (row.decision === null) return null
  const said = DECISION_WORDS[row.decision.disposition as ReturnDisposition] ?? { en: row.decision.disposition, it: row.decision.disposition }
  const credit = seesPrices ? (row.creditAmount ?? null) : null
  if (credit === null) return said
  const [en, it] = (['en', 'it'] as const).map((locale) => `${said[locale]} ${amountText(credit, row.money?.currency ?? null, locale)}`)
  return { en: en!, it: it! }
}

const finalHeld = (status: ReturnStatus): Held => (isFinal(status) ? FINAL_HELD[status as keyof typeof FINAL_HELD] : null)
/** What comes back is changed before the goods only (returns/rma.ts `lockReturn`, BEFORE_GOODS). */
const beforeGoods = (status: ReturnStatus): Held => (BEFORE_GOODS.includes(status) ? null : (finalHeld(status) ?? HELD.goodsArrived))

/** What the office may do on a row: its read does not say it, so it is worked out as the routes refuse it (returns/rma.ts, returns/amounts.ts). */
export function officeMayOf(item: Pick<OfficeCase, 'status'>, row: Pick<OfficeRow, 'received' | 'decision' | 'removed' | 'stays'>, live: number, can: OfficeCan): SheetLine['may'] {
  const out = row.removed !== null
  const rows = can.manage ? beforeGoods(item.status) : HELD.manage
  const amount = amountRefusalOf({ status: item.status, decided: row.decision !== null, removed: out })
  return {
    change: rows ?? (out ? HELD.out : null),
    takeOut: rows ?? (out ? HELD.out : live <= 1 ? HELD.lastRow : row.decision !== null ? HELD.decided : row.received > 0 ? HELD.arrived : row.stays),
    putBack: rows,
    amount: !can.price ? HELD.price : !can.decide ? HELD.decide : amount === null ? null : AMOUNT_REFUSAL_WORDS[amount],
    photos: !can.inspect ? HELD.inspect : !can.filesUpload ? HELD.filesUpload : (finalHeld(item.status) ?? (out ? HELD.out : null)),
  }
}

/** The office's sheet: the returns of the customers it reaches, newest first, with the repairs the page brings. */
export function officeSheetOf(read: OfficeGrid, pictures: Pictures, options: OfficeSheetOptions): SheetRead {
  return {
    door: 'office',
    tab: read.tab,
    tabs: tabsOf('office', read),
    cases: byDate([...read.cases.map((item) => officeCase(item, pictures, read.seesPrices, options)), ...(options.more ?? [])]),
    truncated: read.truncated,
    seesPrices: read.seesPrices,
    mayRequest: options.can.manage ? null : HELD.manage,
    asOf: read.asOf,
  }
}

function officeCase(item: OfficeCase, pictures: Pictures, seesPrices: boolean, { prefix, can, people }: OfficeSheetOptions): SheetCase {
  const { lines, out } = placed(item.rows, (row: OfficeRow, place, live): SheetLine => ({
    id: row.id,
    place,
    free: row.kind === 'FREE',
    item: {
      description: row.item.description,
      order: row.item.order ? { id: row.item.order.id, label: { en: row.item.order.number, it: row.item.order.number } } : null,
      style: row.item.style?.name ?? null,
      colourway: row.item.colourway?.name ?? null,
      size: row.item.size,
    },
    pieces: row.pieces,
    received: row.received,
    reason: row.reason,
    reasonNote: row.reasonNote,
    wish: row.wish,
    state: row.state,
    photos: photosOf(row.photos, pictures),
    productUrl: pictures.products.get(row.id)?.url ?? null,
    decision: decisionOf(row, seesPrices),
    money: moneyOf(row.money, seesPrices),
    // By "you" = by the factory.
    removed: row.removed === null ? null : { at: row.removed.at, byYou: row.removed.byOffice, reason: row.removed.reason },
    may: officeMayOf(item, row, live, can),
  }))
  const rows = can.manage ? beforeGoods(item.status) : HELD.manage
  const next = officeNextOf(item)
  return {
    key: `RETURN:${item.id}`,
    kind: 'RETURN',
    id: item.id,
    number: item.number,
    yourRef: item.customerRef,
    customer: { id: item.party.id, name: item.party.legalName, code: item.party.code },
    channel: item.channel,
    wish: item.wish?.words ?? null,
    note: item.customerNote,
    status: { code: item.status, ...OFFICE_STATUS[item.status] },
    // "Your move" is the customer's word; in the office the step itself says who acts (design, the office's face).
    next: next === null ? null : { words: next, yours: false },
    owner: item.ownerId === null ? null : (people.get(item.ownerId) ?? null),
    late: item.late,
    readOnly: false,
    href: returnHref(prefix, item.id),
    version: item.version,
    opened: item.requestedAt,
    lastUpdate: item.updatedAt,
    photos: photosOf(item.photos, pictures),
    pictureUrl: casePicture(item.mainPhotoId, lines, pictures),
    lines,
    out,
    may: {
      addRows: rows,
      addPhotos: can.filesUpload ? finalHeld(item.status) : HELD.filesUpload,
      cancel: !can.manage ? HELD.manage : BEFORE_GOODS.includes(item.status) ? null : (finalHeld(item.status) ?? HELD.closeInstead),
    },
  }
}

// ---- the writes -----------------------------------------------------------------------------------------------------------------------------------

export type RowAct = { readonly kind: 'change'; readonly change: RowChange } | { readonly kind: 'takeOut'; readonly reason: string | null } | { readonly kind: 'putBack' }
export type AmountAct =
  | { readonly kind: 'set'; readonly amount: number | null }
  | { readonly kind: 'take'; readonly seen: number; readonly why: string | null }
  | { readonly kind: 'takeBack'; readonly why: string | null }

const seg = encodeURIComponent
const linePath = (door: Door, at: RowAt): string => `${door === 'portal' ? '/portal/returns' : '/sales/returns'}/${seg(at.caseId)}/lines/${seg(at.lineId)}`
const blank = (text: string | null): string | null => (text === null || text.trim() === '' ? null : text.trim())

/** One request of the sheet: what makes the Idempotency-Key's "one body, one key" (`requestText`). */
export interface WriteRequest {
  readonly method: 'PATCH' | 'PUT' | 'POST' | 'DELETE'
  readonly path: string
  readonly body?: Readonly<Record<string, unknown>> | undefined
  readonly query?: Readonly<Record<string, string | number>> | undefined
}
export const requestText = (request: WriteRequest): string => JSON.stringify([request.method, request.path, request.query ?? null, request.body ?? null])

/** A write of a row at the case's version. */
export function rowRequest(door: Door, at: RowAt, act: RowAct, version: number): WriteRequest {
  const path = linePath(door, at)
  if (act.kind === 'putBack') return { method: 'POST', path: `${path}/put-back`, body: { version } }
  if (act.kind === 'takeOut') {
    const reason = blank(act.reason)
    if (door === 'portal') return { method: 'POST', path: `${path}/take-out`, body: { version, ...(reason === null ? {} : { reason }) } }
    return { method: 'DELETE', path, query: { version, ...(reason === null ? {} : { reason }) } }
  }
  const { pieces, reason, words: said, wish } = act.change
  return {
    method: 'PATCH',
    path,
    body: {
      version,
      ...(pieces === undefined ? {} : { quantity: pieces }),
      ...(reason === undefined ? {} : { reasonCode: reason.code, reasonNote: blank(reason.note) }),
      ...(said === undefined ? {} : { description: said.trim() }),
      ...(wish === undefined ? {} : { wish }),
    },
  }
}

/** A write of this side's amount: no version (the server orders them by the row's lock; taking the other's names the amount as read). */
export function amountRequest(door: Door, at: RowAt, act: AmountAct): WriteRequest {
  const path = `${linePath(door, at)}/amount`
  const why = act.kind === 'set' ? null : blank(act.why)
  switch (act.kind) {
    case 'set':
      return { method: 'PUT', path, body: { amount: act.amount, note: null } }
    case 'take':
      return { method: 'POST', path: `${path}/accept`, body: door === 'portal' ? { factoryAmount: act.seen, ...(why === null ? {} : { note: why }) } : { brandAmount: act.seen, reason: why ?? '' } }
    case 'takeBack':
      return { method: 'POST', path: `${path}/take-back`, body: door === 'office' ? { reason: why ?? '' } : why === null ? {} : { reason: why } }
  }
}

/** The photos of a row (the portal: of the whole case too) in a new order. No version: the server takes the order as the newest word. */
export function photoOrderRequest(door: Door, { caseId, lineId }: PhotosAt, ids: readonly string[]): WriteRequest {
  if (door === 'portal') return { method: 'PUT', path: `/portal/returns/${seg(caseId)}/photos/order`, body: { lineId, ids } }
  return { method: 'PUT', path: `/sales/returns/${seg(caseId)}/lines/${seg(lineId ?? '')}/photos/order`, body: { ids } }
}

const rowAnswer = z.object({ return: z.object({ version: z.number() }) })
export const amountAnswerSchema = z.object({ lineId: z.string(), money: moneyCell, changed: z.boolean(), warnings: z.array(z.object({ code: z.string(), words })).optional() })
export type AmountAnswer = z.infer<typeof amountAnswerSchema>

const send = <T>(api: ApiClient, { method, path, body, query }: WriteRequest, schema: z.ZodType<T>, idempotencyKey: string): Promise<T> => api.request(method, path, { body, query, schema, idempotencyKey })
/** The case's version after the write (every row write bumps it by one). */
export const sendRow = (api: ApiClient, request: WriteRequest, idempotencyKey: string): Promise<number> => send(api, request, rowAnswer, idempotencyKey).then((answer) => answer.return.version)
export const sendAmount = (api: ApiClient, request: WriteRequest, idempotencyKey: string): Promise<AmountAnswer> => send(api, request, amountAnswerSchema, idempotencyKey)

const photoOrderAnswer = z.object({ photos: z.array(z.object({ id: z.string() })), unchanged: z.boolean() })
export const sendPhotoOrder = (api: ApiClient, request: WriteRequest, idempotencyKey: string): Promise<unknown> => send(api, request, photoOrderAnswer, idempotencyKey)

/** A photo full size (a logged open; the portal's is the copy without its place); null: the store answers it as a download only. */
export async function readPhoto(api: ApiClient, door: Door, id: string): Promise<Small | null> {
  const { mode, url, expiresAt } = door === 'portal' ? (await openCaseFile(api, id, 'preview')).download : (await previewLink(api, id)).preview
  return mode === 'inline' ? { url: browserAddress(url), until: Date.parse(expiresAt) - PICTURE_MARGIN_MS } : null
}

/** A photo's address to save it from (a logged open, both doors). */
export async function readPhotoToSave(api: ApiClient, door: Door, id: string): Promise<string> {
  const { download } = door === 'portal' ? await openCaseFile(api, id, 'download') : await downloadLink(api, id)
  return browserAddress(download.url)
}

// ---- a row's photos in their window -----------------------------------------------------------------------------------------------------------------

export const photoListSchema = z.object({
  photos: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      contentType: z.string(),
      sizeBytes: z.number(),
      shared: z.boolean(),
      small,
      removed: z.object({ at: z.string(), by: z.object({ side: z.enum(['CUSTOMER', 'FACTORY']), name: z.string() }) }).nullable(),
      held: words.nullable(),
      from: z.object({ side: z.enum(['CUSTOMER', 'FACTORY']), name: z.string(), at: z.string(), beforeGoods: z.boolean().optional() }).optional(),
    }),
  ),
})
const casePath = (door: Door, caseId: string): string => `${door === 'portal' ? '/portal' : '/sales'}/returns/${seg(caseId)}`
export async function readPhotoList(api: ApiClient, door: Door, { caseId, lineId }: PhotosAt): Promise<ListedPhoto[]> {
  const { photos } = await api.get(`${casePath(door, caseId)}/photos`, { query: lineId === null ? {} : { lineId }, schema: photoListSchema })
  return photos.map(({ small: picture, ...photo }) => ({ ...photo, url: picture?.url ?? null }))
}

/** One photo: announced, its bytes to the store, confirmed. The portal's goes on a row or on the whole case; the office's on a row. */
export async function uploadPhoto(api: ApiClient, door: Door, { caseId, lineId }: PhotosAt, photo: { readonly name: string; readonly contentType: string }, bytes: ArrayBuffer): Promise<{ readonly id: string; readonly status: string }> {
  const path = door === 'portal' ? `${casePath(door, caseId)}/photos` : `${casePath(door, caseId)}/lines/${seg(lineId ?? '')}/photos`
  const body = { originalName: photo.name, contentType: photo.contentType, sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes), ...(door === 'portal' ? { lineId } : {}) }
  const made = await api.post(path, { body, schema: z.object({ file: z.object({ id: z.string() }), upload: presignedSchema }), idempotencyKey: newIdempotencyKey() })
  await putToStore(made.upload, new Blob([bytes], { type: photo.contentType }))
  const done = await api.post(`${path}/${seg(made.file.id)}/complete`, { schema: z.object({ file: z.object({ id: z.string(), status: z.string() }) }), idempotencyKey: newIdempotencyKey() })
  return done.file
}

/** Session 3's routes: a file leaves the lists and comes back; its bytes stay. */
export const photoActRequest = (door: Door, id: string, act: 'remove' | 'put-back'): WriteRequest => ({ method: 'POST', path: `${door === 'portal' ? '/portal' : ''}/files/${seg(id)}/${act}`, body: {} })
export const sendPhotoAct = (api: ApiClient, request: WriteRequest, idempotencyKey: string): Promise<unknown> => send(api, request, z.object({}).passthrough(), idempotencyKey)

// ---- the reasons ------------------------------------------------------------------------------------------------------------------------------------

/** The active reasons of the return list, in their order: the portal's with what may come back, the office's from its reason list. */
export async function readReasons(api: ApiClient, door: Door, signal?: AbortSignal): Promise<ReasonOption[]> {
  if (door === 'portal') return api.get('/portal/returns/returnable', { schema: z.object({ reasons: z.array(codeWords.extend({ needsNote: z.boolean() })) }), signal }).then((answer) => answer.reasons)
  const option = z.object({ code: z.string(), labelIt: z.string(), labelEn: z.string(), needsDetail: z.boolean() })
  const answer = await api.get('/reasons', { query: { list: 'RETURN' }, schema: z.object({ reasons: z.array(option) }), signal })
  return answer.reasons.map((reason) => ({ code: reason.code, words: { en: reason.labelEn, it: reason.labelIt }, needsNote: reason.needsDetail }))
}

// ---- the history of a row's amounts --------------------------------------------------------------------------------------------------------------------

export const portalHistorySchema = z.object({
  lineId: z.string(),
  amounts: z
    .array(
      z.object({
        id: z.string(),
        by: z.enum(['YOU', 'THE_FACTORY']),
        amount: z.number().int(),
        currency: z.string(),
        at: z.string(),
        takesTheOther: z.boolean(),
        inForce: z.boolean(),
        withdrawnAt: z.string().nullable(),
        note: z.string().nullable(),
        withdrawnWords: words.nullable(),
      }),
    )
    .optional(),
})

const auditRow = z.object({ id: z.string(), at: z.string(), audience: z.string(), actorName: z.string().nullable(), action: z.string(), before: z.unknown(), after: z.unknown(), reason: z.string().nullable() })
export type AuditRow = z.infer<typeof auditRow>
/** What a `returnAmounts.*` audit row holds (apps/factory-api returns/amounts-store.ts `proposalAuditView`), its money shown for the price right. */
const proposalSchema = z.object({ proposalId: z.string(), side: z.enum(['BRAND', 'FACTORY']), amount: z.number().int(), currency: z.string(), note: z.string().nullable().optional(), acceptsId: z.string().nullable().optional(), unchanged: z.boolean().optional() })
const withdrawnSchema = z.object({ proposalId: z.string(), withdrawn: z.literal(true) })

/** The amounts of a row from its audit, oldest first: each amount given, and when and why it was taken away. */
export function officeHistoryOf(entries: readonly AuditRow[]): AmountStep[] {
  const steps = new Map<string, AmountStep>()
  for (const entry of [...entries].reverse()) {
    const gone = withdrawnSchema.safeParse(entry.after)
    if (gone.success) {
      const step = steps.get(gone.data.proposalId)
      const act = withdrawActOf(entry.reason)
      if (step) steps.set(step.id, { ...step, inForce: false, withdrawnAt: entry.at, withdrawnWords: act !== null ? WITHDRAW_REASON_WORDS[act] : entry.reason === null ? null : { en: entry.reason, it: entry.reason } })
      continue
    }
    const given = proposalSchema.safeParse(entry.after)
    if (!given.success || given.data.unchanged || steps.has(given.data.proposalId)) continue
    const { proposalId, side, amount, currency, note, acceptsId } = given.data
    steps.set(proposalId, {
      id: proposalId,
      side,
      // A name only of the office's own side: who typed the customer's amount is the customer's matter.
      person: side === 'FACTORY' && entry.audience === 'OFFICE' ? entry.actorName : null,
      amount,
      currency,
      at: entry.at,
      takesTheOther: (acceptsId ?? null) !== null,
      inForce: true,
      withdrawnAt: null,
      withdrawnWords: null,
      note: note ?? entry.reason,
    })
  }
  return [...steps.values()]
}

/** The most audit rows one read takes (the list's own limit). */
const AUDIT_MAX = 200

/**
 * Every amount of a row, oldest first. The office reads the row's audit (the list, not the record's route: only the list names the office
 * person); it needs the audit right. Null without the right to it.
 */
export async function readHistory(api: ApiClient, door: Door, at: RowAt, signal?: AbortSignal): Promise<AmountStep[] | null> {
  if (door === 'office') {
    const { entries } = await api.get('/audit', { query: { recordType: 'ReturnPriceProposal', recordId: at.lineId, limit: AUDIT_MAX }, schema: z.object({ entries: z.array(auditRow) }), signal })
    return officeHistoryOf(entries)
  }
  const { amounts } = await api.get(`${linePath('portal', at)}/amounts`, { schema: portalHistorySchema, signal })
  return amounts?.map(({ by, ...step }): AmountStep => ({ ...step, side: by === 'YOU' ? 'BRAND' : 'FACTORY', person: null })) ?? null
}
