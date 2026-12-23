import { reviewDraftOf } from '../../../lib/order-draft/review-send'
import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import type { Locale } from '../../../lib/i18n/locales'
import type { DraftRecord } from '../../../lib/order-draft/schema'
import { draftLineWaitsOf, draftPriceToSetOf, openableDraftFile } from '../../../lib/order-draft/waits' // owr-s1-f4d: both doors
import { portalFilesRead, type OrderFilesRead } from '../../../lib/record-thread/files-view/model'
import { fileNameOf, type OrderLine, type PortalFileAsk } from './api'
import type { PortalFilesSide } from './files-tab'
import { lifeSteps, type LifeStepModel } from './overview/look'
import { closedOf, type RequestFrame } from './request-record'
import type { Where } from './shipments-where'
import type { WaitRow } from './view/overview/LookCards'
import type { WaitingLine } from './line-waits' // owr-s1-p4 (FINISH PORTAL H5 + H6 on a Draft / Sent order)

/**
 * owr-portal-fb (PORTAL.md H7 · H8 · L31; prototype rec.js:83-138 `orderBody('portal', o)` for a Draft / Sent order, files.js:23-45
 * `filesTab`, rec.js:652 `moneyTab`, ship.js:147 `shipmentsTab`) — what the Draft / Sent order page needs to draw the SAME body as a
 * confirmed order: the request's lines as the order page's lines (Where your order is, Progress by line, Where every garment is, Add a
 * file's places), its five steps (a draft: every step to come; sent: Sent now), the rows of Asks & changes the server already returns for
 * a request (the factory reads it; the customer's own file asks), its files as the portal files body reads them, and the request's file
 * asks (GET / POST /portal/order-requests/:id/file-asks, the server's owr-s2-2). Pure, but for the two calls at the end. The customer's
 * own request only (the reads are the party's); never an office series, a worker or an office note.
 */

// ── the lines ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const sizeRowsOf = (sizes: readonly { readonly size: string; readonly quantity: number }[]): OrderLine['sizes'] =>
  sizes.filter((row) => row.quantity > 0).map((row) => ({ size: row.size, ordered: row.quantity, shipped: 0, open: row.quantity, closedShort: 0 }))

/** A file the customer may open: in the store, named (a request's own files are never locked for its own party). */
// owr-s1-f4d: the file rule and the request's waits live in lib/order-draft/waits.ts (both doors read them).
const openable = openableDraftFile

/** A line's design file: its newest mockup (a LOGO on the line, the New order window's "Attach a mockup"), as the order line's `mockup`. */
function mockupsOf(files: DraftRecord['request']['files']): Map<string, NonNullable<OrderLine['mockup']>> {
  const out = new Map<string, NonNullable<OrderLine['mockup']>>()
  const logos = [...(files?.logos ?? [])].filter(openable).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  for (const file of logos) if (file.lineId) out.set(file.lineId, { name: file.originalName, pages: 1, fileId: file.id })
  return out
}

/**
 * The request's lines (catalogue and own words, one draft by seq) as the order page's lines: product, material, pieces, sizes, picture and
 * design file. Nothing is shipped, nothing is promised and no price is drawn here (the factory sets its price when it confirms).
 */
export function requestLinesOf(record: DraftRecord, locale: Locale): OrderLine[] {
  const request = record.request
  const mockups = mockupsOf(request.files)
  const material = (named: { readonly code: string; readonly name: string } | null, words: string | null | undefined) => (named ? { code: named.code, name: named.name } : words?.trim() ? { code: '', name: words.trim() } : null)
  const common = (id: string, seq: number, pieces: number) => ({
    id,
    seq,
    measurement: null,
    baseSize: null,
    quantity: pieces,
    requestedDate: request.requestedDate,
    promiseDate: null,
    closedShort: null,
    pieces: { ordered: pieces, shipped: 0, open: pieces },
    mockup: mockups.get(id) ?? null,
    pictures: null,
  })
  // owr-b-83 (F16, W6; prototype rec.js:118): a catalogue line's Material is its LEATHER (the server's `leather`, read as Confirm reads it;
  // null: not decided yet); an older answer without it keeps today's words. A line in the customer's own words keeps its words (settle 4).
  const named = (words: { readonly name: string } | null): { name: string } | null => (words ? { name: words.name } : null)
  const catalogue = request.lines.map((line): OrderLine => ({
    ...common(line.id, line.seq, line.pieces),
    kind: 'SIZE_GRID',
    style: { code: line.style.code, name: line.style.name },
    colourway: material(line.colourway, line.material),
    material: line.leather !== undefined ? named(line.leather) : named(material(line.colourway, line.material)),
    description: null,
    sizes: sizeRowsOf(line.sizes),
    picture: line.picture ?? null,
  }))
  const own = (request.customLines ?? []).map((line): OrderLine => ({
    ...common(line.id, line.seq, line.pieces),
    kind: line.kind === 'MADE_TO_MEASURE' ? 'MADE_TO_MEASURE' : 'SIZE_GRID',
    style: line.style ? { code: line.style.code, name: line.style.name } : null,
    colourway: material(line.colourway, line.material ?? line.colourText),
    material: named(material(line.colourway, line.material ?? line.colourText)),
    description: line.description?.trim() || line.garmentType?.words[locale] || null,
    sizes: sizeRowsOf(line.sizes),
    picture: line.picture ?? null,
  }))
  return [...catalogue, ...own].sort((a, b) => a.seq - b.seq)
}

/** Order facts › Material: each line's material once — owr-b-83 (F16): a catalogue line's leather — ("Not decided yet" for a line without one). */
export const requestMaterialsOf = (lines: readonly OrderLine[], notDecided: string): string[] => [...new Set(lines.map((line) => line.material?.name ?? notDecided))]

/** Order facts › Delivery: the chosen delivery address, its name and town; null: none chosen yet. */
export function requestDeliveryOf(record: DraftRecord): string | null {
  const address = record.request.shipToAddressId ? record.addresses.find((one) => one.id === record.request.shipToAddressId) : undefined
  if (!address) return null
  const parts = [address.name?.trim() || null, address.city.trim() || null].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}

// ── the five steps ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** P/ui.js lifeLine: Sent · Confirmed · In production · Shipped · Delivered — a draft has none done or now (`draft: -1`), sent is now. */
export function requestStepsOf(status: DraftRecord['request']['status'], pieces: number, words: { readonly t: (key: string) => string }): LifeStepModel[] {
  const steps = lifeSteps({ life: 'sent', stage: null, shipped: 0, total: pieces, partly: false }, words)
  return status === 'DRAFT' ? steps.map((step) => ({ ...step, state: 'next' as const, sub: words.t('look.step.toCome') })) : steps
}

// ── Asks & changes ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The page of an offer. */
export const quoteHrefOf = (prefix: string, quoteId: string): string => `${prefix}/open/Quote/${encodeURIComponent(quoteId)}`
/** The offer that waits for the customer's yes or no, with the way to it: for who sees prices (an offer is prices, its page is shut for anybody else). */
export const offerAskOf = (frame: Pick<RequestFrame, 'offer' | 'seesPrices'>, prefix: string): { readonly number: string | null; readonly href: string } | null =>
  frame.offer?.state === 'SENT' && frame.seesPrices ? { number: frame.offer.number, href: quoteHrefOf(prefix, frame.offer.id) } : null

/**
 * The rows of Asks & changes the server returns for a request, in the words and order of the confirmed order's (OverviewTab waitRowsOf;
 * P/rec.js waitingOf `ptext`): ON YOU — the factory sent your file: check it (your ask that arrived) · ON THE FACTORY — the factory reads
 * your order and confirms it (sent) · you asked the factory for a file (your open ask). Each file row opens Files. owr-s1-r5-4: + ON YOU
 * — the design waits for your approval (its door opens the design window, as on the confirmed order).
 */
export function requestWaitRowsOf(input: { /** The factory's offer that waits for a yes or no, and its page. */ readonly offer?: { readonly number: string | null; readonly href: string } | null; readonly status: DraftRecord['request']['status']; readonly asks: readonly PortalFileAsk[]; readonly filesHref: string; /** owr-s1-p2 (H9): the customer's designer helps. */ readonly designerHelps?: boolean; /** The customer asked for help with the graphics: the office has it. */ readonly designerAsked?: boolean; /** owr-s1-p4 (H5): the lines that wait for a mockup or the sizes. */ readonly waitingLines?: number; /** owr-s1-p4 (H5): a line has no price yet (a Sent order, a price holder). */ readonly priceToSet?: boolean; /** owr-s1-r5-4: the design waits for you (its open artwork: the design window opens it). */ readonly designWaits?: boolean }, words: { readonly t: (key: string, params?: Readonly<Record<string, string | number>>) => string; readonly locale: Locale }): { readonly you: WaitRow[]; readonly factory: WaitRow[] } {
  // Refused or withdrawn: nobody waits for anything any more.
  if (closedOf(input.status)) return { you: [], factory: [] }
  const { t, locale } = words
  const door = { kind: 'link' as const, words: t('look.asks.openFiles'), href: input.filesHref }
  // owr-s1-r5-4 (no-stops row 5; P/rec.js:510 `pact` "Look at the design"): the confirmed order's row (OverviewTab), first on you.
  const designRow: WaitRow[] = input.designWaits ? [{ id: 'design', mark: 'approval', text: t('look.asks.design'), door: { kind: 'design' } }] : []
  const you: WaitRow[] = [...designRow, ...input.asks.filter((ask) => ask.from === 'YOU' && ask.state === 'ARRIVED').map((ask): WaitRow => ({ id: `file-${ask.id}`, mark: 'file', text: t('look.asks.fileSent', { what: ask.words[locale] }), door }))]
  // owr-s1-p4 (FINISH PORTAL H5; P/rec.js:521 `ptext`): "N lines still wait for a mockup or the sizes · Open Files" (draft and sent).
  if ((input.waitingLines ?? 0) > 0 && input.status !== 'ACCEPTED' /* the factory has it: nothing is added to it here */) you.push({ id: 'lines', mark: 'file', text: t('look.asks.linesWait', { count: input.waitingLines ?? 0 }), door })
  if (input.offer) you.unshift({ id: 'offer', mark: 'waiting', text: t('look.asks.offer', { number: input.offer.number ?? '' }), door: { kind: 'link', words: t('look.asks.openOffer'), href: input.offer.href } })
  const factory: WaitRow[] = []
  if (input.status === 'SENT') factory.push({ id: 'sent', mark: 'sent', text: t('look.asks.reads'), door: null })
  // owr-s1-p2 (FINISH PORTAL H9; P/rec.js waitingOf 'help' ptext): the confirmed order's row, the same words.
  if (input.designerHelps || input.designerAsked) factory.push({ id: 'designHelp', mark: 'approval', text: t(input.designerHelps ? 'look.asks.designHelp' : 'look.asks.designAsked'), door: null })
  // owr-s1-p4 (FINISH PORTAL H5; P/rec.js:517 `ptext`): "The factory still sets a price" — a Sent order's line with no price yet.
  if (input.priceToSet && input.status === 'SENT') factory.push({ id: 'price', mark: 'waiting', text: t('look.asks.priceToSet'), door: null })
  for (const ask of input.asks) if (ask.from === 'YOU' && ask.state === 'OPEN') factory.push({ id: `file-${ask.id}`, mark: 'file', text: t('look.asks.fileAskedFactory', { what: ask.words[locale] }), door })
  return { you, factory }
}

// ── owr-s1-p4 (FINISH PORTAL H5 + H6 on a Draft / Sent order; P/files.js:25 `waits`, P/rec.js waitingOf) ───────────────────────────────
/**
 * Each line that still waits: no mockup yet (no LOGO of its own and no picture: line-waits.ts) and / or its sizes come later (the read's
 * still-open SIZING or PIECES of that line, or a person of it measured later). The lines as requestLinesOf draws them.
 */
export function requestWaitingLinesOf(record: DraftRecord, lines: readonly OrderLine[]): WaitingLine[] {
  const waits = draftLineWaitsOf(record.request) // owr-s1-f4d: the ONE rule (lib/order-draft/waits.ts)
  return lines.flatMap((line) => {
    const wait = waits.get(line.id)
    return wait ? [{ line, noMockup: wait.noMockup, sizesLater: wait.sizesLater }] : []
  })
}

/** What the order makes at the prices agreed today, as the send window said it (lib/order-draft/review-send), until the factory answers; null: no price is agreed, or they see none. */
export function requestAgreedOf(record: DraftRecord): { readonly kind: 'AGREED' | 'PART'; readonly cents: number } | null {
  if (record.request.status !== 'DRAFT' && record.request.status !== 'SENT') return null
  const { price } = reviewDraftOf(record, '')
  return price === null || price.kind === 'FACTORY' ? null : { kind: price.kind, cents: Math.round(Number(price.amount) * 100) }
}

/** "The factory still sets a price" (P/rec.js:517): a line that names a product (not one in the customer's own words) with no price yet. */
export const requestPriceToSet = (record: DraftRecord): boolean => draftPriceToSetOf(record.request) // owr-s1-f4d: the ONE rule (lib/order-draft/waits.ts)

// ── Shipments ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Where every garment is, before the factory confirms: every piece "Not started" (P/rec.js pieceWhere for draft / sent). */
export function requestWhereOf(lines: readonly OrderLine[]): Where {
  const rows = lines.filter((line) => line.quantity > 0).map((line): Where['rows'][number] => ({ key: `${line.id}:waiting`, line, place: 'waiting', pieces: line.quantity }))
  const ordered = rows.reduce((sum, row) => sum + row.pieces, 0)
  return { ordered, parts: ordered > 0 ? [{ place: 'waiting', pieces: ordered }] : [], rows, delivered: 0, warehouse: 0, shipped: 0, ready: 0, left: 0 }
}

// ── Files ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CATEGORY: Readonly<Record<string, string | null>> = { logos: 'ARTWORK', references: null, sheets: 'MEASUREMENTS' }

/**
 * The request's files as the portal files body reads them (lib/record-thread/files-view, its customer face): Your order (the draft's own
 * files) · Lines & mockups (a line's), each file the customer may open (in the store, named). The words of the two groups are the tab's.
 */
export function requestFilesReadOf(record: DraftRecord, ownNumber: string, groupWords: (key: 'ORDER' | 'LINES') => string): OrderFilesRead {
  const request = record.request
  const seqOf = new Map([...request.lines, ...(request.customLines ?? [])].map((line) => [line.id, line.seq] as const))
  const files = (['logos', 'references', 'sheets'] as const).flatMap((part) => (request.files?.[part] ?? []).filter(openable).map((file) => ({ file, category: CATEGORY[part] ?? null })))
  const row = ({ file, category }: (typeof files)[number]) => ({
    id: file.id,
    name: file.originalName,
    kind: file.kind,
    category,
    documentWords: null,
    contentType: file.contentType,
    sizeBytes: file.sizeBytes,
    versionNo: 1,
    at: file.createdAt,
    // s3-files (Session 3 PR 1): the sender ("from you" / "from the factory") and the tile's acts, as the request read gives them
    from: { type: 'PortalOrderRequest', id: request.id, label: null, ...(file.from?.side ? { side: file.from.side } : {}), ...(file.from?.name ? { name: file.from.name } : {}) },
    line: file.lineId && seqOf.has(file.lineId) ? { id: file.lineId, seq: seqOf.get(file.lineId)! } : null,
    ...(file.canChange ? { canChange: file.canChange } : {}),
  })
  const order = files.filter(({ file }) => !file.lineId || !seqOf.has(file.lineId)).map(row)
  const lines = files.filter(({ file }) => file.lineId && seqOf.has(file.lineId)).map(row)
  const group = (key: 'ORDER' | 'LINES', list: ReturnType<typeof row>[]) => ({ key, words: { it: groupWords(key), en: groupWords(key) }, files: list })
  return portalFilesRead({ order: { id: request.id }, groups: [group('ORDER', order), group('LINES', lines)].filter((one) => one.files.length > 0), total: order.length + lines.length }, ownNumber)
}

/** s3-files (contract § 9): the request read's removed files for "Removed (n)" — never a measurement sheet (it goes with its people). */
export const requestRemovedFilesOf = (record: DraftRecord): NonNullable<DraftRecord['request']['removedFiles']> => (record.request.removedFiles ?? []).filter((file) => file.category !== 'MEASUREMENTS')

/** "Add a file…" on a request: only while it is a DRAFT (the server's rule), for who keeps drafts and adds files, uploads open, never a preview. */
export const mayAddRequestFile = (record: DraftRecord, rights: { readonly mayDraft: boolean; readonly mayUpload: boolean; readonly preview: boolean }): boolean =>
  record.request.status === 'DRAFT' && rights.mayDraft && rights.mayUpload && !rights.preview && record.request.uploads?.open !== false

// ── the request's file asks (the server's owr-s2-2, customer-file-asks/contract.ts) ─────────────────────────────────────────────────
const askView = z.object({
  id: z.string(),
  version: z.number(),
  what: z.string(),
  dueOn: z.string().nullable(),
  lateDays: z.number(),
  askedBy: z.object({ who: z.enum(['YOU', 'COLLEAGUE']), name: z.string().nullable() }),
  state: z.string(),
  answered: z.object({ file: z.object({ id: z.string(), name: z.string() }).nullable() }).nullable(),
  may: z.object({ withdraw: z.boolean() }),
})
const asksAnswer = z.object({ asks: z.array(askView), may: z.object({ ask: z.boolean() }) })

/** One ask as the Files tab's rows read it (the confirmed order's shape: your own ask, `from: 'YOU'`). */
export const portalAskOf = (view: z.infer<typeof askView>): PortalFileAsk | null =>
  view.state === 'OPEN' || view.state === 'ARRIVED'
    ? { id: view.id, from: 'YOU', words: { it: view.what, en: view.what }, dueOn: view.dueOn, lateDays: view.lateDays, state: view.state, version: view.version, askedBy: view.askedBy, file: view.answered?.file ?? null, mayWithdraw: view.may.withdraw }
    : null

const asksPath = (id: string) => `/portal/order-requests/${encodeURIComponent(id)}/file-asks`

/**
 * GET /portal/order-requests/:id/file-asks — the request's asks (OPEN and ARRIVED, oldest first) and whether this person may ask; a reader
 * the route refuses (no draft right: 403) reads none and may not ask.
 */
export async function fetchRequestAsks(api: ApiClient, id: string, signal?: AbortSignal): Promise<{ readonly asks: readonly PortalFileAsk[]; readonly mayAsk: boolean }> {
  try {
    const answer = await api.get(asksPath(id), { schema: asksAnswer, signal })
    return { asks: answer.asks.flatMap((view) => portalAskOf(view) ?? []), mayAsk: answer.may.ask }
  } catch (error) {
    if (isApiError(error) && (error.kind === 'forbidden' || error.kind === 'not_found')) return { asks: [], mayAsk: false }
    throw error
  }
}

/** The Files tab's side of a request: its asks, and what the person may do — add (a draft: mayAddRequestFile), ask, download all (a file listed: the tab's rule). */
export const requestFilesSideOf = (read: { readonly asks: readonly PortalFileAsk[]; readonly mayAsk: boolean } | null, mayAdd: boolean): PortalFilesSide => ({ asks: read?.asks ?? [], may: { add: mayAdd, ask: read?.mayAsk ?? false, zip: true } })

/** POST /portal/order-requests/:id/file-asks { what, dueOn? } — "Ask the factory for a file…" on a Draft or Sent order. */
export const askOnRequest = (api: ApiClient, id: string, body: { what: string; dueOn?: string }, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(asksPath(id), { body: { ...body }, schema: z.object({ ask: z.object({ id: z.string() }).passthrough() }), idempotencyKey })

/** "Download all" (P/files.js:39): POST /portal/order-requests/:id/files/zip — ONE zip of what the Files tab lists (the server's walls, logged). */
export async function downloadRequestFilesZip(api: ApiClient, id: string, idempotencyKey: string = newIdempotencyKey()): Promise<{ bytes: Uint8Array; fileName: string | null }> {
  let disposition: string | null = null
  const bytes = await api.bytes(`/portal/order-requests/${encodeURIComponent(id)}/files/zip`, { method: 'POST', body: {}, idempotencyKey, onHeaders: (headers) => (disposition = headers.get('content-disposition')) })
  return { bytes, fileName: fileNameOf(disposition) }
}
