import { namedFor, type ReaderLocale } from '../../../platform/portal/product-name'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { DraftChoice } from '@nexus/factory-domain/sales/portal-ordering/choices'
import { draftFilePartOf } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import type { LineShipTo } from '@nexus/factory-domain/sales/portal-ordering/grid'
import type { Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { ASK_MISSING_WORDS, askConfirmLine, askMissing, askPieces, askMoveProblem, LINE_ASK_WORDS, type LineAskCells } from '@nexus/factory-domain/sales/line-asks/rules'
import type { CommandTx } from '../../../core/command'
import { LIVE_FILE_STATUS } from '../../../platform/files/live'
import type { CanChange, FileActsFace, SenderFace } from '../file-acts/acts'

/**
 * s2-lines-tabs (session 2 PR 3, O1): the reads of the new lines a customer asks for after Confirm (OrderLineAsk), for both doors. Every
 * read of rows runs in the reader's own scope (the portal: its party's only, by row-level security; the office: the order it was found
 * on); names of products and colours in the tenant's scope. Never who answered, never a price: the table has none.
 */

export type Reader = FactoryClient | CommandTx

export const ASK_COLUMNS = {
  id: true,
  companyId: true,
  partyId: true,
  orderId: true,
  clientKey: true,
  status: true,
  kind: true,
  styleId: true,
  colourwayId: true,
  description: true,
  garmentType: true,
  colourText: true,
  size: true,
  quantity: true,
  choices: true,
  note: true,
  ownValues: true,
  shipTo: true,
  shipToAddressId: true,
  againOfId: true,
  refuseReason: true,
  answeredAt: true,
  withdrawnAt: true,
  salesOrderLineId: true,
  version: true,
  createdAt: true,
  createdById: true,
} as const satisfies Prisma.OrderLineAskSelect
export type AskRow = Prisma.OrderLineAskGetPayload<{ select: typeof ASK_COLUMNS }>

/** The record type an ask's files sit on (StoredFile.recordType). */
export const ASK_FILE_RECORD = 'OrderLineAsk'
/** At most this many files on one ask (its own). */
export const ASK_FILES_MAX = 20

export type OwnValues = Readonly<Record<string, string | number | boolean>>
export const ownValuesOf = (value: unknown): OwnValues => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as OwnValues) : {})
export const choicesOfAsk = (value: unknown): readonly DraftChoice[] | null => (Array.isArray(value) && value.length > 0 ? (value as unknown as DraftChoice[]) : null)

/** The ask's cells as the pure rules read them. */
export const cellsOfAsk = (row: AskRow): LineAskCells => ({
  kind: row.kind,
  styleId: row.styleId,
  colourwayId: row.colourwayId,
  description: row.description,
  garmentType: row.garmentType,
  colourText: row.colourText,
  size: row.size,
  quantity: row.quantity,
  note: row.note,
})

/** Every ask of an order, oldest first (the row order of the tab). */
export const readAsks = (db: Reader, orderId: string): Promise<AskRow[]> => db.orderLineAsk.findMany({ where: { orderId }, select: ASK_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 2000 })

/** One ask of THIS order, or 404 in the words of an unknown id (another customer's, another order's). */
export async function readAsk(db: Reader, orderId: string, askId: string): Promise<AskRow> {
  const row = isUuid(askId) ? await db.orderLineAsk.findFirst({ where: { id: askId, orderId }, select: ASK_COLUMNS }) : null
  if (!row) throw new NotFoundError('Line not found.', 'La riga non si trova.')
  return row
}

/**
 * The asks whose files an ask shows and takes to its order line: its own and, asked again, the ones it repeats (the files are not sent
 * twice; a refused ask keeps showing its own until the new one is confirmed).
 */
export function fileRecordsOf(ask: Pick<AskRow, 'id' | 'againOfId'>, all: ReadonlyMap<string, Pick<AskRow, 'id' | 'againOfId'>>): string[] {
  const ids = [ask.id]
  let next = ask.againOfId
  while (next !== null && !ids.includes(next)) {
    ids.push(next)
    next = all.get(next)?.againOfId ?? null
  }
  return ids
}

/**
 * The customer changes no file of an ask refused or withdrawn and not asked again since (as a Draft / Sent order withdrawn or not
 * accepted). Asked again, the new ask shows the earlier one's files: they follow the newest ask's state.
 */
export function askEnded(ask: Pick<AskRow, 'id' | 'status'>, all: Iterable<Pick<AskRow, 'id' | 'status' | 'againOfId'>>): boolean {
  const nextOf = new Map([...all].flatMap((other) => (other.againOfId !== null ? [[other.againOfId, other] as const] : [])))
  const seen = new Set<string>()
  let at: Pick<AskRow, 'id' | 'status'> | undefined = ask
  while (at && !seen.has(at.id)) {
    if (at.status !== 'REFUSED' && at.status !== 'WITHDRAWN') return false
    seen.add(at.id)
    at = nextOf.get(at.id)
  }
  return true
}

export const ASK_FILE_COLUMNS = { id: true, recordType: true, recordId: true, seriesId: true, category: true, kind: true, originalName: true, contentType: true, sizeBytes: true, sha256: true, priced: true, status: true, version: true, createdAt: true, updatedAt: true } as const satisfies Prisma.StoredFileSelect
export type AskFileRow = Prisma.StoredFileGetPayload<{ select: typeof ASK_FILE_COLUMNS }>

/**
 * The files of these asks in the reader's scope, each document once by the version in force (as a draft's: portal-ordering/store.ts
 * draftFilesWhere). A file taken out is not there; `removed`: those taken out instead.
 */
export async function readAskFiles(db: Reader, askIds: readonly string[], removed = false): Promise<AskFileRow[]> {
  if (askIds.length === 0) return []
  return db.storedFile.findMany({ where: { recordType: ASK_FILE_RECORD, recordId: { in: [...askIds] }, status: removed ? 'REMOVED' : LIVE_FILE_STATUS, supersededAt: null, NOT: { versionNo: { gt: 1 }, status: { in: ['PENDING_UPLOAD', 'QUARANTINED'] } } }, select: ASK_FILE_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 2000 })
}

/** The names of the asks' products and colours (the tenant's scope: each was checked against the customer's own catalogue when asked). */
export async function readAskNames(db: Reader, asks: readonly Pick<AskRow, 'styleId' | 'colourwayId'>[], /** the customer reads them */ locale?: ReaderLocale) {
  const styleIds = [...new Set(asks.map((ask) => ask.styleId).filter((id): id is string => id !== null))]
  const colourwayIds = [...new Set(asks.map((ask) => ask.colourwayId).filter((id): id is string => id !== null))]
  const styles = styleIds.length === 0 ? [] : await namedFor(db, await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true } }), locale)
  const colourways = colourwayIds.length === 0 ? [] : await db.colourway.findMany({ where: { id: { in: colourwayIds } }, select: { id: true, code: true, name: true } })
  return { styles: new Map(styles.map((row) => [row.id, row])), colourways: new Map(colourways.map((row) => [row.id, row])) }
}
export type AskNames = Awaited<ReturnType<typeof readAskNames>>

/** A file of an ask as both doors show it; `locked`: body data this office person may not open (no name). */
export const askFileView = (file: AskFileRow, locked = false) => ({
  id: file.id,
  askId: file.recordId,
  part: draftFilePartOf(file.category),
  originalName: locked ? null : file.originalName,
  kind: file.kind,
  contentType: file.contentType,
  sizeBytes: file.sizeBytes,
  status: file.status,
  version: file.version,
  createdAt: toUtcIso(file.createdAt),
  locked,
})

/** A file taken out of an ask (both doors; ./files.ts): by whom, when, and whether the reader may put it back. */
export interface RemovedAskFile {
  readonly file: AskFileRow
  readonly removedAt: Date
  readonly removedBy: SenderFace
  readonly canPutBack: boolean
}
const NOTHING: CanChange = { rename: false, replace: false, remove: false }

export interface AskViewFacts {
  readonly all: ReadonlyMap<string, AskRow>
  readonly names: AskNames
  readonly files: readonly AskFileRow[]
  readonly removed: readonly RemovedAskFile[]
  /** By file: who sent it and what the reader may change on it (./files.ts). */
  readonly faces: ReadonlyMap<string, FileActsFace>
  /** The reader opens measurement sheets (the customer its own; the office by its right). */
  readonly seesSheets: boolean
}

/** One ask as both doors read it. */
export function askView(row: AskRow, facts: AskViewFacts) {
  const own = new Set(fileRecordsOf(row, facts.all))
  const files = facts.files.filter((file) => own.has(file.recordId))
  const lockedSheet = (file: AskFileRow): boolean => file.category === 'MEASUREMENTS' && !facts.seesSheets
  const cells = cellsOfAsk(row)
  const style = row.styleId ? facts.names.styles.get(row.styleId) : undefined
  const colourway = row.colourwayId ? facts.names.colourways.get(row.colourwayId) : undefined
  return {
    id: row.id,
    clientKey: row.clientKey,
    version: row.version,
    status: row.status,
    words: LINE_ASK_WORDS[row.status] as Words,
    kind: row.kind,
    style: row.styleId ? { id: row.styleId, code: style?.code ?? '', name: style?.name ?? '' } : null,
    colourway: row.colourwayId ? { id: row.colourwayId, code: colourway?.code ?? '', name: colourway?.name ?? '' } : null,
    description: row.description,
    garmentType: row.garmentType,
    colourText: row.colourText,
    size: row.size,
    madeToMeasure: row.kind === 'MADE_TO_MEASURE',
    pieces: askPieces(cells),
    choices: choicesOfAsk(row.choices)?.map((choice) => ({ topic: choice.topic, options: [...choice.options], picked: choice.picked })) ?? null,
    note: row.note,
    ownValues: Object.entries(ownValuesOf(row.ownValues)).map(([columnId, value]) => ({ columnId, value })),
    shipTo: (row.shipTo ?? null) as LineShipTo | null,
    shipToAddressId: row.shipToAddressId,
    againOfId: row.againOfId,
    /** A refused or withdrawn ask may be asked again (once: then the new one is). */
    canAskAgain: askMoveProblem(row.status, 'ASK_AGAIN') === null && ![...facts.all.values()].some((other) => other.againOfId === row.id),
    refuseReason: row.refuseReason,
    createdAt: toUtcIso(row.createdAt),
    answeredAt: row.answeredAt ? toUtcIso(row.answeredAt) : null,
    withdrawnAt: row.withdrawnAt ? toUtcIso(row.withdrawnAt) : null,
    /** CONFIRMED: the order line it became. */
    lineId: row.salesOrderLineId,
    /** What its order line still needs before the factory can confirm it (empty: nothing). */
    missing: row.status === 'ASKED' ? askMissing(askConfirmLine(cells)).map((code) => ({ code, words: ASK_MISSING_WORDS[code] as Words })) : [],
    files: files.map((file) => {
      const face = facts.faces.get(file.id)
      return { ...askFileView(file, lockedSheet(file)), ...(face ? { from: face.from, canChange: lockedSheet(file) ? NOTHING : face.canChange } : {}) }
    }),
    filesCount: files.length,
    removedFiles: facts.removed
      .filter((entry) => own.has(entry.file.recordId))
      .map(({ file, removedAt, removedBy, canPutBack }) => ({ ...askFileView(file, lockedSheet(file)), removedAt: toUtcIso(removedAt), removedBy, canPutBack: canPutBack && !lockedSheet(file) })),
  }
}

// ---- the finder for session 3's one map of record types ----------------------------------------------------------------------

/**
 * Where an ask's files belong (session 3's FamilyPlace, modules/sales/file-acts/family.ts: ORDER_FAMILY names it, familyRecordsOf the
 * order's asks): its order, its customer, the order's request; an ask is no line of the order yet (lineId null). `askEnded`: above.
 */
export async function orderLineAskPlace(db: Reader, recordId: string) {
  const ask = await db.orderLineAsk.findUnique({ where: { id: recordId }, select: { id: true, status: true, orderId: true, companyId: true, partyId: true, order: { select: { status: true } } } })
  if (!ask) return null
  const others = await db.orderLineAsk.findMany({ where: { orderId: ask.orderId, againOfId: { not: null } }, select: { id: true, status: true, againOfId: true } })
  const request = await db.portalOrderRequest.findFirst({ where: { salesOrderId: ask.orderId }, select: { id: true, status: true }, orderBy: { createdAt: 'desc' } })
  return { recordType: ASK_FILE_RECORD, recordId, companyId: ask.companyId, partyId: ask.partyId, orderId: ask.orderId, requestId: request?.id ?? null, lineId: null, orderStatus: ask.order.status as string, requestStatus: (request?.status ?? null) as string | null, askEnded: askEnded(ask, others) }
}

/** The records of an order's asks that may hold files (every state: nothing is deleted). */
export async function askRecordsOfOrder(db: Reader, orderId: string): Promise<{ recordType: string; recordId: string }[]> {
  return (await db.orderLineAsk.findMany({ where: { orderId }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((row) => ({ recordType: ASK_FILE_RECORD, recordId: row.id }))
}
