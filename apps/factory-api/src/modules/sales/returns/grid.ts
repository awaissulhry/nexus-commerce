import type { Prisma } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, holds, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { photoOrder } from '@nexus/factory-domain/files/order'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { QUALITY_COMPLAINTS_VIEW } from '@nexus/factory-domain/quality/complaints/permissions'
import { inForceOf, amountCheckOf } from '@nexus/factory-domain/sales/returns/amounts'
import { DISPOSITION_WORDS, OUTCOME_WANTED_WORDS, RETURN_STATE_WORDS, returnStateOf, rowWishWords, isRowWish } from '@nexus/factory-domain/sales/portal-returns/rules'
import { SALES_RETURNS_INSPECT } from '@nexus/factory-domain/sales/returns/permissions'
import { expectsGoods, isFinal, OPEN_RETURN_STATUSES, RETURN_LIMITS, RETURN_REASON_LIST, statusWords, type ReturnStatus, type Words } from '@nexus/factory-domain/sales/returns/rules'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { orderPhotosInCommand } from '../../../platform/files/order'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { reasonWords } from '../../../platform/reasons/service'
import { linePictureFiles, linePictureKey, PICTURES_MAX, smallAddresses, type PresignFile } from '../../product/images/small-pictures'
import { NOT_A_PRICE_HOLDER, PRICE_PERMISSION } from '../brand-prices/store'
import { officeOf, officeReturn, mayOn } from './access'
import { amountCellsOf, amountCellView, amountSumsOf, proposalsByLine, proposalsOf, type AmountCell } from './amounts-store'
import { returnsBarWhere, returnWall } from './bar'
import type { RETURNS_GRID_TABS } from './contract'
import { caseWishOf, dayOrNull, lineKeyOf, LINE_RECORD, RETURN_RECORD, RMA_COLUMNS, soldFactsOf, w2aDispositionOf, type Reader, type RmaRow } from './store'
import { groupToday } from '../../../core/today'

/**
 * s4 (session 4 of the Owner round 2026-12-17, N28-N30; plan S5, S8): the office's returns and claims as ONE grid — a CASE row (the
 * RMA) with its ROWS (the lines) under it, the orders grid's look — and its two side reads:
 *
 *   GET  /sales/returns/grid?tab=&q=&partyId=&removed=&f=   sales.returns.view over the RMA's company, site and customer (scopeWhere,
 *                                                       as list.ts); newest first, at most RETURN_LIMITS.list (`truncated`).
 *                                                       Tabs ALL · OPEN · ASKED (the customer's own requests to authorise) · NOT_EQUAL
 *                                                       (a live, undecided row whose two amounts differ: the price grain, else
 *                                                       403 on the tab and no count) · CLOSED. Per case: the customer, channel,
 *                                                       the customer's wish and words, status words (the status and the lines'
 *                                                       progress, never the amounts: review #14), the complaints of the return
 *                                                       only with quality.complaints.view over them (review #18), its photos.
 *                                                       Per row: what it names (or the customer's free words), the customer's
 *                                                       wish, received, the decision, the credit (price), the photos in their
 *                                                       order (incl. office-only: `shared` says whether the customer sees it),
 *                                                       the two amounts (price, per RMA: the grain over its company and
 *                                                       customer); taken-out rows only with `removed=1`.
 *   POST /sales/returns/pictures {returnIds}             the small pictures of those returns' photos and of their rows' products,
 *                                                       per RMA only where the reader reaches it (review #8: scopeWhere as the
 *                                                       grid, files.read over its company, the content wall): an id it does not
 *                                                       reach is dropped without a word, as an unknown one
 *   PUT  /sales/returns/:returnId/lines/:lineId/photos/order {ids}   the row's photos in a new order (the first is the main one):
 *                                                       office only, sales.returns.inspect (the floor never reads the order's
 *                                                       number); not on a final return (platform/files/order.ts)
 *
 * Photos everywhere: PHOTO, AVAILABLE, not replaced, in their order (factory-domain files/order photoOrder); only with files.read over
 * the RMA's company; a photo whose content is another customer's is left out (content wall). `seq` never leaves the API.
 */

type GridTab = (typeof RETURNS_GRID_TABS)[number]

export interface GridQuery {
  readonly tab?: GridTab | undefined
  readonly q?: string | undefined
  readonly partyId?: string | undefined
  readonly removed?: '0' | '1' | undefined
  /** N33: the filter bar's term. */
  readonly f?: string | undefined
}

const COMPLAINT_SCOPE = { company: 'companyId', party: 'partyId' } as const
const CLOSED_STATUSES: readonly ReturnStatus[] = ['CLOSED', 'CANCELLED', 'REJECTED']
/** The customer's own requests waiting for the office's yes (the "Asked by the customer — to authorise" tile). */
export const ASKED_WHERE: Prisma.ReturnAuthorisationWhereInput = { status: 'REQUESTED', channel: { in: ['PORTAL', 'LINK'] } }

export const GRID_LINE = {
  id: true,
  returnId: true,
  seq: true,
  kind: true,
  salesOrderLineId: true,
  size: true,
  invoiceLineId: true,
  description: true,
  serial: true,
  quantity: true,
  reasonCode: true,
  reasonNote: true,
  receivedQuantity: true,
  disposition: true,
  goodsOutcome: true,
  creditAmount: true,
  creditWithoutReturn: true,
  outcomeWanted: true,
  parentLineId: true,
  removedAt: true,
  removedById: true,
  removeReason: true,
  version: true,
} as const satisfies Prisma.ReturnLineSelect
export type GridLine = Prisma.ReturnLineGetPayload<{ select: typeof GRID_LINE }>

/** A row's state in words, both doors: decided, back (how many), no goods expected, else the case's state (never an amount). */
export function rowStateWords(status: ReturnStatus, line: Pick<GridLine, 'disposition' | 'receivedQuantity' | 'quantity' | 'outcomeWanted'>): Words {
  const decided = w2aDispositionOf(line.disposition)
  if (decided) return DISPOSITION_WORDS[decided]
  if (line.receivedQuantity > 0) return { en: `Back with us: ${line.receivedQuantity} of ${line.quantity}`, it: `Arrivati da noi: ${line.receivedQuantity} su ${line.quantity}` }
  if (!expectsGoods(line)) return { en: 'Nothing to send back', it: 'Nulla da rispedire' }
  return RETURN_STATE_WORDS[returnStateOf(status)]
}

/** Why a row may not be taken out although nothing came back (rma.ts takeOutInCommand, review #11): credited without the goods, or waiting for that yes. */
const STAYS: Readonly<Record<'CREDITED' | 'WAITS', Words>> = Object.freeze({
  CREDITED: { en: 'This row was credited without the goods: it stays on the return.', it: 'Questa riga è stata accreditata senza la merce: resta nel reso.' },
  WAITS: { en: 'This row waits for a yes to be credited without the goods: it is not taken out while it waits.', it: 'Questa riga attende un sì per essere accreditata senza la merce: finché attende non si toglie.' },
})

/** The row's wish in words ("Let us decide" when none); a case wish is never a row's. */
export function rowWishOf(wish: string | null) {
  const code = isRowWish(wish) ? wish : null
  return { code, words: rowWishWords(code) }
}

/** The case's wish with its words (store caseWishOf: NOTICE_ONLY is a row's wish only, review #22). */
export function caseWishWords(wish: RmaRow['outcomeWanted']) {
  const code = caseWishOf(wish)
  return code ? { code, words: OUTCOME_WANTED_WORDS[code] } : null
}

/** The photos of some records (RMAs and lines) an office reader may see: live (or, `status` REMOVED, the ones taken out), in their order; per record id. */
export async function officePhotosOf(db: Reader, actor: Actor, rmas: readonly Pick<RmaRow, 'id' | 'companyId' | 'partyId'>[], lineIds: ReadonlyMap<string, string>, status: 'AVAILABLE' | 'REMOVED' = 'AVAILABLE') {
  const readable = rmas.filter((rma) => can(actor, FILES_READ, { companyId: rma.companyId }))
  const out = new Map<string, { id: string; shared: boolean; contentType: string }[]>()
  if (readable.length === 0) return out
  const ids = new Set(readable.map((rma) => rma.id))
  const lines = [...lineIds].filter(([, returnId]) => ids.has(returnId)).map(([lineId]) => lineId)
  const rows = await db.storedFile.findMany({
    where: { kind: 'PHOTO', status, supersededAt: null, OR: [{ recordType: RETURN_RECORD, recordId: { in: [...ids] } }, ...(lines.length ? [{ recordType: LINE_RECORD, recordId: { in: lines } }] : [])] },
    select: { id: true, recordType: true, recordId: true, seq: true, createdAt: true, visibility: true, contentType: true },
  })
  // The content wall per customer: a photo whose content is another customer's is left out.
  const partyOf = new Map(readable.map((rma) => [rma.id, rma.partyId]))
  const rmaOfRecord = (row: { recordType: string; recordId: string }) => (row.recordType === RETURN_RECORD ? row.recordId : lineIds.get(row.recordId)!)
  const walled = new Set<string>()
  for (const partyId of new Set(partyOf.values())) {
    const mine = rows.filter((row) => partyOf.get(rmaOfRecord(row)) === partyId)
    for (const id of await contentWalledFor(db, partyId, mine.map((row) => row.id))) walled.add(id)
  }
  for (const row of photoOrder(rows.filter((entry) => !walled.has(entry.id)))) {
    const list = out.get(row.recordId) ?? []
    list.push({ id: row.id, shared: row.visibility.includes('PARTNER') || row.visibility.includes('LINK'), contentType: row.contentType })
    out.set(row.recordId, list)
  }
  return out
}

/** The RMAs of the reader's scope among `ids` with a live, undecided row whose two amounts differ (the price grain over each). */
async function notEqualIds(db: Reader, actor: Actor, scope: Prisma.ReturnAuthorisationWhereInput): Promise<Set<string>> {
  const withAmounts = await db.returnAuthorisation.findMany({ where: { AND: [scope, { proposals: { some: { withdrawnAt: null } } }] }, select: { id: true, companyId: true, siteId: true, partyId: true } })
  const priced = withAmounts.filter((rma) => can(actor, PRICE_PERMISSION, { companyId: rma.companyId, siteId: rma.siteId, partyId: rma.partyId }))
  if (priced.length === 0) return new Set()
  const proposals = await proposalsOf(db, priced.map((rma) => rma.id))
  const open = new Set((await db.returnLine.findMany({ where: { returnId: { in: priced.map((rma) => rma.id) }, removedAt: null, disposition: null }, select: { id: true } })).map((line) => line.id))
  const found = new Set<string>()
  for (const [lineId, rows] of proposalsByLine(proposals)) {
    if (!open.has(lineId)) continue
    if (amountCheckOf({ brand: inForceOf(rows, 'BRAND'), factory: inForceOf(rows, 'FACTORY'), value: null }).amountMatch === 'NOT_EQUAL') found.add(rows[0]!.returnId)
  }
  return found
}

function tabWhere(tab: Exclude<GridTab, 'NOT_EQUAL'>): Prisma.ReturnAuthorisationWhereInput {
  switch (tab) {
    case 'ALL':
      return {}
    case 'OPEN':
      return { status: { in: [...OPEN_RETURN_STATUSES] } }
    case 'ASKED':
      return ASKED_WHERE
    case 'CLOSED':
      return { status: { in: [...CLOSED_STATUSES] } }
  }
}

/** GET /sales/returns/grid (see the module's head). */
export async function returnsGrid(caller: CommandCaller, query: GridQuery) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const tab = query.tab ?? 'OPEN'
  const today = await caller.withClient((client) => groupToday(client, serverClock.now()))
  const seesPrices = heldGrains(actor).has('price')
  if (tab === 'NOT_EQUAL' && !seesPrices) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  const withRemoved = query.removed === '1'
  const q = (query.q ?? '').trim()
  const base: Prisma.ReturnAuthorisationWhereInput = {
    AND: [
      returnWall(actor),
      returnsBarWhere(actor, query.f, today), // N33: the tabs count under the bar
      query.partyId ? { partyId: query.partyId } : {},
      q ? { OR: [{ number: { contains: q, mode: 'insensitive' } }, { customerRef: { contains: q, mode: 'insensitive' } }, { party: { legalName: { contains: q, mode: 'insensitive' } } }, { party: { code: { contains: q, mode: 'insensitive' } } }] } : {},
    ],
  }
  const read = await caller.withClient(async (client) => {
    const differ = seesPrices ? await notEqualIds(client, actor, base) : new Set<string>()
    const tabs = []
    for (const entry of ['ALL', 'OPEN', 'ASKED', 'CLOSED'] as const) tabs.push({ tab: entry, count: await client.returnAuthorisation.count({ where: { AND: [base, tabWhere(entry)] } }) })
    const where = { AND: [base, tab === 'NOT_EQUAL' ? { id: { in: [...differ] } } : tabWhere(tab)] }
    const rows = await client.returnAuthorisation.findMany({ where, select: RMA_COLUMNS, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], take: RETURN_LIMITS.list + 1 })
    const shown = rows.slice(0, RETURN_LIMITS.list)
    const ids = shown.map((row) => row.id)
    const lines = ids.length ? await client.returnLine.findMany({ where: { returnId: { in: ids } }, select: GRID_LINE, orderBy: [{ returnId: 'asc' }, { seq: 'asc' }] }) : []
    const live = lines.filter((line) => line.removedAt === null)
    const sold = await soldFactsOf(client, lines)
    const priced = shown.filter((rma) => mayOn(context, PRICE_PERMISSION, rma))
    const pricedIds = new Set(priced.map((rma) => rma.id))
    const cells = priced.length ? await amountCellsOf(client, priced, live.filter((line) => pricedIds.has(line.returnId)), sold) : new Map<string, AmountCell>()
    const parties = shown.length ? await client.party.findMany({ where: { id: { in: [...new Set(shown.map((row) => row.partyId))] } }, select: { id: true, code: true, legalName: true } }) : []
    const sites = shown.length ? await client.site.findMany({ where: { id: { in: [...new Set(shown.map((row) => row.siteId))] } }, select: { id: true, code: true } }) : []
    const orders = shown.some((row) => row.salesOrderId) ? await client.salesOrder.findMany({ where: { id: { in: shown.flatMap((row) => (row.salesOrderId ? [row.salesOrderId] : [])) } }, select: { id: true, number: true } }) : []
    const reasons = await reasonWords(client, RETURN_REASON_LIST)
    const photos = await officePhotosOf(client, actor, shown, new Map(lines.map((line) => [line.id, line.returnId])))
    // Who took a row out: an office person has no customer of its own, a portal person has.
    const removers = [...new Set(lines.flatMap((line) => (line.removedById ? [line.removedById] : [])))]
    const office = new Set(removers.length ? (await client.user.findMany({ where: { id: { in: removers }, partyId: null }, select: { id: true } })).map((row) => row.id) : [])
    const waits = new Set(live.length ? (await client.approvalTask.findMany({ where: { kind: 'CREDIT_WITHOUT_RETURN', recordType: LINE_RECORD, recordId: { in: live.map((line) => line.id) }, status: 'PENDING' }, select: { recordId: true } })).map((row) => row.recordId) : [])
    const complaints = holds(actor, QUALITY_COMPLAINTS_VIEW) && ids.length
      ? await client.complaint.findMany({ where: { AND: [scopeWhere(actor, QUALITY_COMPLAINTS_VIEW, COMPLAINT_SCOPE) as Prisma.ComplaintWhereInput, { returnId: { in: ids } }] }, select: { id: true, number: true, status: true, returnId: true }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }] })
      : null
    return { differ, tabs, shown, truncated: rows.length > RETURN_LIMITS.list, lines, sold, cells, pricedIds, parties, sites, orders, reasons, photos, complaints, office, waits }
  })
  const partyOf = new Map(read.parties.map((row) => [row.id, row]))
  const siteOf = new Map(read.sites.map((row) => [row.id, row]))
  const orderOf = new Map(read.orders.map((row) => [row.id, row]))
  const reasonOf = (code: string): Words => {
    const fact = read.reasons.get(code)
    return fact ? { en: fact.labelEn, it: fact.labelIt } : { en: code, it: code }
  }
  return {
    tab,
    tabs: read.tabs,
    notEqualCount: asMoney('price', read.differ.size),
    cases: read.shown.map((rma) => {
      const status = rma.status as ReturnStatus
      const own = read.lines.filter((line) => line.returnId === rma.id)
      const live = own.filter((line) => line.removedAt === null)
      const received = live.filter((line) => line.receivedQuantity > 0)
      const casePhotos = (read.photos.get(rma.id) ?? []).map((photo) => ({ id: photo.id, shared: photo.shared }))
      const rowsShown = withRemoved ? own : live
      const firstRowPhoto = live.map((line) => read.photos.get(line.id)?.[0]).find((photo) => photo !== undefined)
      const cells = live.flatMap((line) => (read.cells.has(line.id) ? [read.cells.get(line.id)!] : []))
      const party = partyOf.get(rma.partyId)
      const site = siteOf.get(rma.siteId)
      const order = rma.salesOrderId ? orderOf.get(rma.salesOrderId) : undefined
      return {
        id: rma.id,
        number: rma.number,
        customerRef: rma.customerRef,
        party: party ?? { id: rma.partyId, code: '', legalName: '' },
        site: site ?? null,
        status,
        statusWords: statusWords({ status, goodsDueBy: dayOrNull(rma.goodsDueBy), linesReceived: received.length, linesDecided: received.filter((line) => line.disposition !== null).length }, today.of(rma.companyId)),
        channel: rma.channel,
        wish: caseWishWords(rma.outcomeWanted),
        customerNote: rma.customerNote,
        ownerId: rma.ownerId,
        salesOrder: order ? { id: order.id, number: order.number } : null,
        goodsDueBy: dayOrNull(rma.goodsDueBy),
        late: status === 'AUTHORISED' && rma.goodsDueBy !== null && dayOrNull(rma.goodsDueBy)! < today.of(rma.companyId) && live.some((line) => expectsGoods(line)),
        requestedAt: toUtcIso(rma.requestedAt),
        updatedAt: toUtcIso(rma.updatedAt),
        version: rma.version,
        complaints: read.complaints === null ? null : read.complaints.filter((row) => row.returnId === rma.id).map((row) => ({ id: row.id, number: row.number, status: row.status })),
        photos: casePhotos,
        mainPhotoId: casePhotos[0]?.id ?? firstRowPhoto?.id ?? null,
        rows: rowsShown.map((line) => {
          const facts = read.sold.get(lineKeyOf(line))
          const orderLine = facts?.orderLine ?? null
          const invoiceLine = facts?.invoiceLine ?? null
          const decided = w2aDispositionOf(line.disposition)
          return {
            id: line.id,
            seq: line.seq,
            kind: line.kind,
            item: {
              description: line.description,
              order: orderLine ? { id: orderLine.orderId, number: orderLine.orderNumber } : null,
              invoice: invoiceLine ? { id: invoiceLine.invoiceId, number: invoiceLine.invoiceNumber } : null,
              style: facts?.style ? { code: facts.style.code, name: facts.style.name } : null,
              colourway: facts?.colourway ? { code: facts.colourway.code, name: facts.colourway.name } : null,
              size: line.size,
            },
            pieces: line.quantity,
            received: line.receivedQuantity,
            reason: { code: line.reasonCode, words: reasonOf(line.reasonCode) },
            reasonNote: line.reasonNote,
            serial: line.serial,
            wish: rowWishOf(line.outcomeWanted),
            state: rowStateWords(status, line),
            decision: decided ? { disposition: decided, goodsOutcome: line.goodsOutcome } : null,
            creditAmount: asMoney('price', read.pricedIds.has(rma.id) ? line.creditAmount : null),
            photos: (read.photos.get(line.id) ?? []).map((photo) => ({ id: photo.id, shared: photo.shared })),
            removed: line.removedAt ? { at: toUtcIso(line.removedAt), byId: line.removedById, byOffice: line.removedById === null || read.office.has(line.removedById), reason: line.removeReason } : null,
            stays: line.creditWithoutReturn ? STAYS.CREDITED : read.waits.has(line.id) ? STAYS.WAITS : null,
            money: amountCellView(read.cells.get(line.id)),
            version: line.version,
          }
        }),
        rowsTakenOut: own.length - live.length,
        sums: read.pricedIds.has(rma.id) ? amountSumsOf(cells, cells.find((cell) => cell.currency !== null)?.currency ?? null) : asMoney('price', null),
      }
    }),
    truncated: read.truncated,
    seesPrices,
    asOf: toUtcIso(serverClock.now()),
  }
}

/** POST /sales/returns/pictures (see the module's head; review #8). */
export async function returnPictures(caller: CommandCaller, returnIds: readonly string[]) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  if (new Set(returnIds).size !== returnIds.length) throw new ValidationError('Each id once: the same return was asked twice.', [{ path: 'body/returnIds', ...inWords('Each id once.', 'Ogni reso una volta sola.') }], 'Ogni reso una volta sola: lo stesso è chiesto due volte.')
  if (returnIds.length > PICTURES_MAX) throw new ValidationError(`Ask for 1 to ${PICTURES_MAX} returns at once.`, [{ path: 'body/returnIds', ...inWords(`1 to ${PICTURES_MAX} ids.`, `Da 1 a ${PICTURES_MAX} resi.`) }], `Chiedi da 1 a ${PICTURES_MAX} resi alla volta.`)
  const read = await caller.withClient(async (client) => {
    const rmas = await client.returnAuthorisation.findMany({ where: { AND: [returnWall(actor), { id: { in: [...returnIds] } }] }, select: { id: true, companyId: true, partyId: true } })
    const reachable = rmas.filter((rma) => can(actor, FILES_READ, { companyId: rma.companyId }))
    if (reachable.length === 0) return { photos: [] as PresignFile[], products: [] as { lineId: string; file: PresignFile }[] }
    const lines = await client.returnLine.findMany({ where: { returnId: { in: reachable.map((rma) => rma.id) }, removedAt: null }, select: { id: true, returnId: true, salesOrderLineId: true, invoiceLineId: true }, orderBy: [{ returnId: 'asc' }, { seq: 'asc' }] })
    const shown = await officePhotosOf(client, actor, reachable, new Map(lines.map((line) => [line.id, line.returnId])))
    const photoIds = [...shown.values()].flat().map((photo) => photo.id)
    const photos = photoIds.length ? await client.storedFile.findMany({ where: { id: { in: photoIds } }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } }) : []
    // The product picture of each row that names what was sold (the colourway's own, else the style's main: files.read is held).
    const sold = await soldFactsOf(client, lines)
    const goods = lines.flatMap((line) => {
      const orderLine = sold.get(lineKeyOf(line))?.orderLine
      return orderLine ? [{ lineId: line.id, styleId: orderLine.styleId, colourwayId: orderLine.colourwayId }] : []
    })
    const pictures = await linePictureFiles(client, actor, goods)
    const products = goods.flatMap((line) => {
      const file = pictures.get(linePictureKey(line))
      return file ? [{ lineId: line.lineId, file }] : []
    })
    return { photos, products }
  })
  const addresses = await smallAddresses(caller, [...read.photos, ...read.products.map((entry) => entry.file)])
  return {
    photos: read.photos.map((file) => ({ id: file.id, contentType: file.contentType, small: addresses.get(file.id) ?? null })),
    products: read.products.map((entry) => ({ lineId: entry.lineId, small: addresses.get(entry.file.id) ?? null })),
    asOf: toUtcIso(serverClock.now()),
  }
}

/** PUT /sales/returns/:returnId/lines/:lineId/photos/order (see the module's head). */
export async function orderLinePhotos(caller: CommandCaller, returnId: string, lineId: string, body: { readonly ids: readonly string[] }, idempotencyKey?: string) {
  const { rma } = await officeReturn(caller, returnId, SALES_RETURNS_INSPECT)
  if (!isUuid(lineId)) throw new NotFoundError('Return line not found.')
  if (isFinal(rma.status as ReturnStatus)) throw new InvalidStateError(`Return ${rma.number} is ${rma.status.toLowerCase()}: its photos stay as they are.`, `Il reso ${rma.number} è chiuso: le sue foto restano come sono.`)
  const { result } = await command(caller, { name: 'returns.orderPhotos', idempotencyKey, input: { returnId, lineId, ...body } }, async (tools) => {
    const line = await tools.tx.returnLine.findFirst({ where: { id: lineId, returnId: rma.id }, select: { id: true } })
    if (!line) throw new NotFoundError('Return line not found.')
    return orderPhotosInCommand(tools, { type: LINE_RECORD, id: line.id, companyId: rma.companyId, siteId: rma.siteId }, body.ids, { visible: null })
  })
  return { photos: result.photos.map((id) => ({ id })), unchanged: result.unchanged }
}
