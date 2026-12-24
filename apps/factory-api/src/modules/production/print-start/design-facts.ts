import { designStands, ownDesignOf, type AskedFile, type DesignFacts, type DesignStands, type Keys, type Question } from '@nexus/factory-domain/production/print-start/fresh'
import { PRINT_DRAWING_ACTION } from '@nexus/factory-domain/production/print-start/untold'
import { PICTURE_SET_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import { SPLIT_OFF_ACTION } from '@nexus/factory-domain/sales/orders-depth/rules'
import { lineDesigns, LIVE } from '../../sales/configurator/line-designs'
import { carriedRequestsOf, carriedWhere } from '../../sales/orders/design-records'
import { currentPictures } from '../../sales/orders/floor-picture'
import type { Reader } from '../scans/store'
import { cutPagesOf, isPageOf, seenOf, type CutPage } from './cut-pages'
import { hasSeveral } from './page-counts'
import { goodsLinesOf, type PrintLine } from './store'

/**
 * What the database knows of an order's designs, for the one rule of the print (factory-domain production/print-start/fresh): the questions to the customer and
 * what they showed, the order's picture, the whole drawings that went to the printer, and what each line prints, since when and for which product.
 *
 * An order that was split off reads the questions of the order it comes from too, up to the split: its garments are the ones they were about.
 */

/** A PDF or a picture: what a printer and the floor can show. */
export const isDrawing = (file: { readonly contentType: string }): boolean => file.contentType === 'application/pdf' || file.contentType.startsWith('image/')

export interface DrawingFile {
  readonly id: string
  readonly originalName: string
  readonly contentType: string
  readonly sha256: string | null
}
/** A drawing whose pages can be chosen, by the lines that can get one (the rule: fresh.ts Offer). The same content stands there once. */
export interface Offered {
  readonly file: DrawingFile
  /** When the customer said yes to it; null: a product's own design, which nobody asked about. */
  readonly yesAt: number | null
  readonly for: readonly string[]
  /** For these of them it is older than the customer's newest yes. */
  readonly olderFor: readonly string[]
  /** For these of them its one page is filled in. */
  readonly fillFor: readonly string[]
}
export interface ShownOnLine {
  readonly fileId: string
  readonly contentType: string
  readonly page: CutPage | null
}
export interface DesignRead {
  readonly facts: DesignFacts
  readonly stands: DesignStands
  readonly lines: readonly PrintLine[]
  /** What each line prints; one that prints nothing is left out. */
  readonly shows: ReadonlyMap<string, ShownOnLine>
  /** The files of the questions, and the designs of several pages. */
  readonly files: ReadonlyMap<string, DrawingFile>
  /** What a person can choose from, product by product. */
  readonly offered: readonly Offered[]
}

const FILE = { id: true, sha256: true, sourceFileId: true } as const
interface Known {
  readonly id: string
  readonly sha256: string | null
  readonly sourceFileId: string | null
}
const fromOf = (file: Known): Keys => [`id:${file.id}`, ...(file.sourceFileId ? [`id:${file.sourceFileId}`] : [])]
const keysOf = (file: Known): Keys => [...(file.sha256 ? [`sha:${file.sha256}`] : []), ...fromOf(file)]
const pageKeysOf = (page: CutPage): Keys => [`sha:${page.sha256}`, `id:${page.from}`]
export const productOf = (line: Pick<PrintLine, 'styleId' | 'colourwayId'>): string => `${line.styleId}:${line.colourwayId}`

/** What a file is when it is a design of its line (configurator/line-designs). */
const DESIGN = 'ARTWORK'
/** The states in which it lies there. */
const LIVE_DESIGN: ReadonlySet<string> = new Set(LIVE)
/** An order is split at most this many times in a row. */
const SPLITS_FOLLOWED = 10
/** The history's word for the app's copies of a customer's files (sales/portal-ordering/accept-artwork). */
const CARRY_ARTWORK_ACTION = 'portalOrdering.carryArtwork'
/** The records of an order that are the order itself: a line's file that was copied from one of them is still the order's drawing. */
const OF_THE_ORDER: ReadonlySet<string> = new Set(['SalesOrder', 'PortalOrderRequest', 'ApprovalRequest'])

/** The order itself and the ones it was split off from, each up to the split. */
async function originsOf(db: Reader, orderId: string): Promise<{ readonly id: string; readonly until: Date | null }[]> {
  const out: { id: string; until: Date | null }[] = [{ id: orderId, until: null }]
  for (let step = 0; step < SPLITS_FOLLOWED; step += 1) {
    const split = await db.auditLog.findFirst({ where: { action: SPLIT_OFF_ACTION, recordType: 'SalesOrder', recordId: out.at(-1)!.id }, select: { at: true, after: true } })
    const { splitFrom } = (split?.after ?? {}) as { readonly splitFrom?: unknown }
    if (!split || typeof splitFrom !== 'string' || out.some((one) => one.id === splitFrom)) return out
    out.push({ id: splitFrom, until: split.at })
  }
  return out
}

/**
 * Which picture a person had chosen for the order when somebody was asked, in any version of its file: every choice is kept in the history, of the order and of the
 * customer's new order that it was made from. A page that was taken out of a drawing is never the picture of the whole order.
 */
async function picturesChosen(db: Reader, records: readonly string[], askedOf: readonly string[]): Promise<(askedAt: Date, sourceFileId: string | null) => boolean> {
  const never = () => false
  if (askedOf.length === 0) return never
  const choices = (await db.auditLog.findMany({ where: { action: PICTURE_SET_ACTION, recordType: { in: ['SalesOrder', 'PortalOrderRequest'] }, recordId: { in: [...records] } }, select: { at: true, after: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })).map(({ at, after }) => {
    const { pictureFileId } = (after ?? {}) as { readonly pictureFileId?: unknown }
    return { at, fileId: typeof pictureFileId === 'string' ? pictureFileId : null }
  })
  const chosen = [...new Set(choices.flatMap((choice) => choice.fileId ?? []))]
  if (chosen.length === 0) return never
  const pages = await cutPagesOf(db, chosen)
  const seriesOf = new Map((await db.storedFile.findMany({ where: { id: { in: [...new Set([...chosen, ...askedOf])] } }, select: { id: true, seriesId: true } })).map((file) => [file.id, file.seriesId ?? file.id]))
  return (askedAt, sourceFileId) => {
    const picture = choices.find((choice) => choice.at <= askedAt)?.fileId ?? null
    return picture !== null && sourceFileId !== null && !pages.has(picture) && seriesOf.get(picture) === seriesOf.get(sourceFileId)
  }
}

async function questionsOf(db: Reader, orderId: string, lines: readonly PrintLine[]): Promise<{ readonly questions: Question[]; readonly files: Map<string, DrawingFile> }> {
  const origins = await originsOf(db, orderId)
  const untilOf = new Map(origins.map((origin) => [origin.id, origin.until]))
  const carried = await carriedRequestsOf(db, origins.map((origin) => origin.id))
  const fromRequests = carriedWhere(carried)
  const rows = await db.approvalRequest.findMany({
    where: {
      kind: { in: ['PROOF', 'ARTWORK'] },
      status: { not: 'WITHDRAWN' },
      OR: [{ recordType: 'SalesOrder', recordId: { in: origins.map((origin) => origin.id) } }, { recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) } }, ...(fromRequests ? [fromRequests] : [])],
    },
    select: { id: true, recordType: true, recordId: true, status: true, createdAt: true, answeredAt: true, reversedAt: true, markupFileId: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  const asks = rows.filter((row) => {
    const until = row.recordType === 'SalesOrder' ? untilOf.get(row.recordId) : row.recordType === 'PortalOrderRequest' ? untilOf.get(carried.get(row.recordId) ?? '') : null
    return !until || row.createdAt <= until
  })
  const files = asks.length === 0 ? [] : await db.storedFile.findMany({
    where: { recordType: 'ApprovalRequest', recordId: { in: asks.map((ask) => ask.id) }, status: { in: ['AVAILABLE', 'DELETED'] }, supersededAt: null, visibility: { hasSome: ['PARTNER', 'LINK'] } },
    select: { ...FILE, recordId: true, originalName: true, contentType: true, status: true, deletedAt: true, updatedAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const wasPicture = await picturesChosen(db, [...origins.map((origin) => origin.id), ...carried.keys()], files.flatMap((file) => file.sourceFileId ?? []))
  const questions = asks.map((ask): Question => {
    const at = ask.reversedAt ?? ask.answeredAt ?? ask.createdAt
    const all = files.filter((file) => file.recordId === ask.id && file.id !== ask.markupFileId).map((file): AskedFile => ({
      id: file.id,
      keys: keysOf(file),
      from: fromOf(file),
      goneAt: file.status === 'DELETED' ? (file.deletedAt ?? file.updatedAt).getTime() : null,
      prints: isDrawing(file),
      picture: wasPicture(ask.createdAt, file.sourceFileId),
    }))
    return {
      id: ask.id,
      line: ask.recordType === 'SalesOrderLine' ? ask.recordId : null,
      answer: ask.reversedAt === null && ask.status === 'OPEN' ? 'WAITS' : ask.reversedAt === null && ask.status === 'APPROVED' ? 'YES' : 'NO',
      askedAt: ask.createdAt.getTime(),
      at: at.getTime(),
      // One that was taken out again before the answer was not asked about, where others were.
      files: all.some((file) => file.goneAt === null) ? all.filter((file) => file.goneAt === null || file.goneAt > at.getTime()) : all,
    }
  })
  return { questions, files: new Map(files.map((file) => [file.id, { id: file.id, originalName: file.originalName, contentType: file.contentType, sha256: file.sha256 }])) }
}

/** The picture of the order that a person chose, in its newest version. */
async function pictureOf(db: Reader, orderId: string): Promise<DesignFacts['picture']> {
  const order = await db.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { pictureFileId: true, pictureSetAt: true } })
  if (!order.pictureFileId || !order.pictureSetAt) return null
  const id = (await currentPictures(db, [order.pictureFileId])).get(order.pictureFileId) ?? order.pictureFileId
  const file = await db.storedFile.findUnique({ where: { id }, select: { ...FILE, createdAt: true } })
  return file ? { id, keys: keysOf(file), from: fromOf(file), at: Math.max(order.pictureSetAt.getTime(), id === order.pictureFileId ? 0 : file.createdAt.getTime()) } : null
}

/** The whole drawings that went to the printer, by what is in them. */
async function printedOf(db: Reader, orderId: string): Promise<DesignFacts['printed']> {
  const prints = await db.auditLog.findMany({ where: { action: PRINT_DRAWING_ACTION, recordType: 'SalesOrder', recordId: orderId }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true, after: true } })
  const idsOf = (after: unknown): readonly string[] => ((after ?? {}) as { fileIds?: readonly string[] }).fileIds ?? []
  const ids = [...new Set(prints.flatMap((print) => idsOf(print.after)))]
  const files = new Map(ids.length === 0 ? [] : (await db.storedFile.findMany({ where: { id: { in: ids } }, select: FILE })).map((file) => [file.id, keysOf(file)]))
  return prints.map((print) => ({ at: print.at.getTime(), files: idsOf(print.after).map((id) => files.get(id) ?? [`id:${id}`]) }))
}

/** When a line got another product or colour the last time: a change of the order keeps each line as it was before and after. */
async function productChanges(db: Reader, orderId: string): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const linesOf = (side: unknown) => {
    const { lines } = (side ?? {}) as { lines?: readonly { id?: unknown; styleId?: unknown; colourwayId?: unknown }[] }
    return new Map((Array.isArray(lines) ? lines : []).flatMap((line) => (typeof line.id === 'string' ? [[line.id, `${String(line.styleId)}:${String(line.colourwayId)}`] as const] : [])))
  }
  for (const change of await db.salesOrderAmendment.findMany({ where: { orderId }, select: { before: true, after: true, createdAt: true }, orderBy: { createdAt: 'asc' } })) {
    const before = linesOf(change.before)
    for (const [id, product] of linesOf(change.after)) if (before.has(id) && before.get(id) !== product) out.set(id, change.createdAt.getTime())
  }
  return out
}

interface Made extends Known {
  readonly createdAt: Date
  readonly createdById: string | null
}
/**
 * When each of these files was put where it is, and whether a person of the office did. What the customer sent has no maker in the office: nobody chose it. A copy that the app made of
 * a file of theirs when the order was accepted (sales/portal-ordering/accept-artwork: one row, several lines) is as old as that file, and as little chosen.
 */
async function putOf(db: Reader, files: readonly Made[]): Promise<Map<string, { readonly at: number; readonly byOffice: boolean }>> {
  const copies = files.filter((file) => file.sourceFileId !== null)
  const carried = new Set(copies.length === 0 ? [] : (await db.auditLog.findMany({ where: { action: CARRY_ARTWORK_ACTION, recordType: 'StoredFile', recordId: { in: copies.map((file) => file.id) } }, select: { recordId: true } })).map((row) => row.recordId))
  const sourceIds = [...new Set(copies.flatMap((file) => (carried.has(file.id) ? [file.sourceFileId!] : [])))]
  const sources = new Map(sourceIds.length === 0 ? [] : (await db.storedFile.findMany({ where: { id: { in: sourceIds } }, select: { id: true, createdAt: true, createdById: true } })).map((file) => [file.id, file]))
  return new Map(files.flatMap((file) => {
    const made = carried.has(file.id) ? sources.get(file.sourceFileId!) : file
    return made ? [[file.id, { at: made.createdAt.getTime(), byOffice: made.createdById !== null }] as const] : []
  }))
}

export async function readDesigns(db: Reader, orderId: string): Promise<DesignRead> {
  const lines = await goodsLinesOf(db, orderId)
  const { questions, files } = await questionsOf(db, orderId, lines)
  const designs = await lineDesigns(db, lines)
  const shown = [...designs.values()].map((design) => design.fileId)
  // Every file that lies on a line, also one that was taken off since.
  const on = lines.length === 0 ? [] : await db.storedFile.findMany({
    where: { OR: [{ recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) } }, { id: { in: shown } }] },
    select: { ...FILE, recordId: true, category: true, status: true, createdAt: true, createdById: true, originalName: true, contentType: true },
  })
  const cut = await cutPagesOf(db, on.map((file) => file.id))
  // Of these its designs. A drawing that the customer sent for a line, a file they were asked for, is no design of that line: nobody made it one. It is a drawing of
  // the order, and when they say yes to it, its pages are given to the products. A page that was taken off is still that line's.
  const ever = on.filter((file) => file.category === DESIGN || cut.has(file.id) || shown.includes(file.id))
  const sources = [...new Set(ever.flatMap((file) => (file.sourceFileId && !cut.has(file.id) ? [file.sourceFileId] : [])))]
  const ofALine = new Set(sources.length === 0 ? [] : (await db.storedFile.findMany({ where: { id: { in: sources } }, select: { id: true, recordType: true, category: true } })).flatMap((file) => (OF_THE_ORDER.has(file.recordType) || file.category !== DESIGN ? [] : [file.id])))
  const seen = await seenOf(db, ever.map((file) => file.id))
  const put = await putOf(db, ever)
  const chosen = new Map([...put].flatMap(([id, { at, byOffice }]) => (byOffice ? [[id, at] as const] : [])))
  const added = new Map(lines.length === 0 ? [] : (await db.salesOrderLine.findMany({ where: { id: { in: lines.map((line) => line.id) } }, select: { id: true, createdAt: true } })).map((row) => [row.id, row.createdAt.getTime()]))
  const changed = await productChanges(db, orderId)
  const facts: DesignFacts = {
    questions,
    picture: await pictureOf(db, orderId),
    printed: await printedOf(db, orderId),
    lines: lines.map((line) => {
      const design = designs.get(line.id)
      const file = design && ever.find((one) => one.id === design.fileId)
      const page = file ? (cut.get(file.id) ?? null) : null
      const said = file ? seen.get(file.id) : undefined
      return {
        id: line.id,
        product: productOf(line),
        addedAt: added.get(line.id) ?? 0,
        productAt: changed.get(line.id) ?? null,
        shows: file ? { fileId: file.id, keys: keysOf(file), at: chosen.get(file.id) ?? null, page: page ? { of: pageKeysOf(page), product: said?.product ?? null } : null, several: page === null && hasSeveral(file), seen: said?.said ?? [] } : null,
        chosenAt: Math.max(0, ...ever.filter((one) => one.recordId === line.id && one.category === DESIGN).flatMap((one) => [chosen.get(one.id) ?? 0, ...(seen.get(one.id)?.said ?? []).map((said) => said.at)])) || null,
        own: ever.filter((one) => one.recordId === line.id || one.id === file?.id).flatMap((one) => [`id:${one.id}`, ...(one.sourceFileId && ofALine.has(one.sourceFileId) ? [`id:${one.sourceFileId}`] : [])]),
        designs: ever.filter((one) => (one.recordId === line.id || one.id === file?.id) && !cut.has(one.id) && LIVE_DESIGN.has(one.status)).map((one) => ({ keys: keysOf(one), since: put.get(one.id)?.at ?? one.createdAt.getTime() })),
        // A sheet of measures is no drawing.
        cameFor: on.filter((one) => one.recordId === line.id && one.category !== 'MEASUREMENTS' && !cut.has(one.id)).map((one) => `id:${one.id}`),
      }
    }),
  }
  const stands = designStands(facts)
  const shows = new Map([...designs].map(([lineId, { fileId, contentType }]) => [lineId, { fileId, contentType, page: cut.get(fileId) ?? null }] as const))
  const known = new Map([...files, ...ever.map(({ id, originalName, contentType, sha256 }) => [id, { id, originalName, contentType, sha256 }] as const)])
  const own = new Map(lines.map((line) => [line.id, ever.filter((one) => (one.recordId === line.id || one.id === shows.get(line.id)?.fileId) && !cut.has(one.id) && LIVE_DESIGN.has(one.status)).map((one) => known.get(one.id)!)]))
  return { facts, stands, lines, shows, files: known, offered: offeredOf(facts, stands, shows, known, own) }
}

/** The design of its own that the page of this line was taken out of lies under it: it can get another page of it, and is never without one. */
export const isOfOwnDesign = (facts: DesignFacts, lineId: string): boolean => facts.lines.some((line) => line.id === lineId && ownDesignOf(line) !== null)

/** What a person can choose from: the approved drawings that the rule offers each line, and a line's own design of several pages. */
function offeredOf(facts: DesignFacts, stands: DesignStands, shows: ReadonlyMap<string, ShownOnLine>, files: ReadonlyMap<string, DrawingFile>, designs: ReadonlyMap<string, readonly DrawingFile[]>): Offered[] {
  const out: { file: DrawingFile; yesAt: number | null; for: string[]; olderFor: string[]; fillFor: string[] }[] = []
  const offer = (lineId: string, file: DrawingFile, { yesAt, older, fill }: { readonly yesAt: number | null; readonly older: boolean; readonly fill: boolean }): void => {
    const there = out.find((one) => sameContent(one.file, file)) ?? out[out.push({ file, yesAt, for: [], olderFor: [], fillFor: [] }) - 1]!
    if (there.for.includes(lineId)) return
    there.for.push(lineId)
    if (older) there.olderFor.push(lineId)
    if (fill) there.fillFor.push(lineId)
  }
  for (const line of facts.lines) {
    const stand = stands.lines.get(line.id)!
    const shown = shows.get(line.id)
    // It prints a design of its own, and nothing is to be said about it.
    if (shown?.page === null && stand.state === 'FRESH') continue
    for (const one of stands.offers.get(line.id)!) offer(line.id, files.get(one.fileId)!, one)
    // Its own design of several pages: which one prints, also after one was chosen (the way back). Never against a question that waits, or their "no".
    const own = stand.which ? designs.get(line.id)?.find((file) => file.id === shown?.fileId) : isOfOwnDesign(facts, line.id) ? designs.get(line.id)?.find((file) => isPageOf(shown!.page!, file)) : undefined
    if (own && (stand.state === 'FRESH' || stand.than === 'WHICH' || (stand.last !== 'WAITS' && stand.last !== 'NO'))) offer(line.id, own, { yesAt: null, older: stand.which && stand.than === 'YES', fill: false })
  }
  return out
}
const sameContent = (a: DrawingFile, b: DrawingFile): boolean => a.id === b.id || (a.sha256 !== null && a.sha256 === b.sha256)
