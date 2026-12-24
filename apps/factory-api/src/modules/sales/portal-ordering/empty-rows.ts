import { rowHasValue, type RowValueFacts } from '@nexus/factory-domain/sales/portal-ordering/grid'
import type { CommandTools } from '../../../core/command'
import { LIVE_FILE_STATUS } from '../../../platform/files/live'
import { readLines, type LineRow, type Reader } from './store'

/**
 * The rows a Confirm's body fills (its map names them: the office typed their product, colour and pieces in the window): never empty, so
 * never dropped, whatever the row held before.
 */
export type FilledRows = ReadonlySet<string>
const NONE_FILLED: FilledRows = new Set()
export const filledByMap = (body: { readonly map?: readonly { readonly lineId: string }[] | undefined } | null | undefined): FilledRows => new Set((body?.map ?? []).map((entry) => entry.lineId))

/**
 * s2-grid (session 2 PR 1, the Owner's plan of 2026-12-17 N3): a row with NO value is never sent and never becomes an order line. A
 * value is any cell, a file, an own value or a person (factory-domain grid rowHasValue). At Send (requests.ts sendRequest, the portal)
 * and at Confirm (office.ts acceptInCommand's command, before the plan is read), inside their command, every live line of the request
 * that holds none is taken out — softly, as "Take out" (removedAt, removedById; nothing deleted) — with ONE audit row of the office's
 * own (`portalOrdering.dropEmptyRows`: the order log's OTHER, never on the customer's log). The ids taken out. The Confirm's checks
 * before its command read the valued lines only (valuedLines), as its command will hold them. A row the Confirm's map fills (`filled`)
 * is not empty: the office gave it its values in the window.
 */
export async function dropEmptyRowsInCommand(tools: CommandTools, row: { readonly id: string; readonly companyId: string }, actorId: string, filled: FilledRows = NONE_FILLED): Promise<string[]> {
  const { tx, now } = tools
  const empty = (await emptyLinesOf(tx, await readLines(tx, [row.id]))).filter((line) => !filled.has(line.id))
  if (empty.length === 0) return []
  for (const line of empty) await tx.portalOrderRequestLine.update({ where: { id: line.id }, data: { removedAt: now, removedById: actorId, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: 'portalOrdering.dropEmptyRows', recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, after: { takenOut: empty.map((line) => ({ lineId: line.id, seq: line.seq })) } })
  return empty.map((line) => line.id)
}

/** The request's live lines that hold a value (a Confirm's checks before its command: the empty ones are dropped inside it). */
export async function valuedLines(db: Reader, requestId: string, filled: FilledRows = NONE_FILLED): Promise<LineRow[]> {
  const lines = await readLines(db, [requestId])
  const empty = new Set((await emptyLinesOf(db, lines)).filter((line) => !filled.has(line.id)).map((line) => line.id))
  return lines.filter((line) => !empty.has(line.id))
}

/** Of these requests, the ones with a line that holds a value: an empty row of the grid is nothing yet. */
export async function requestsWithValue(db: Reader, requestIds: readonly string[]): Promise<Set<string>> {
  const lines = await readLines(db, requestIds)
  const empty = new Set((await emptyLinesOf(db, lines)).map((line) => line.id))
  return new Set(lines.flatMap((line) => (empty.has(line.id) ? [] : [line.requestId])))
}

/** The lines with no value: no cell, no file, no own value, no person. */
async function emptyLinesOf(db: Reader, lines: readonly LineRow[]): Promise<LineRow[]> {
  if (lines.length === 0) return []
  const ids = lines.map((line) => line.id)
  const files = await db.storedFile.groupBy({ by: ['recordId'], where: { recordType: 'PortalOrderRequestLine', recordId: { in: ids }, status: LIVE_FILE_STATUS /* s3-files (N11): a removed file is no value */ }, _count: { _all: true } })
  const values = await db.orderLineOwnValue.groupBy({ by: ['portalOrderRequestLineId'], where: { portalOrderRequestLineId: { in: ids }, OR: [{ valueText: { not: null } }, { valueNumber: { not: null } }, { valueDate: { not: null } }, { valueBool: { not: null } }] }, _count: { _all: true } })
  const people = await db.portalOrderRequestPerson.groupBy({ by: ['lineId'], where: { lineId: { in: ids } }, _count: { _all: true } })
  const filesOf = new Map(files.map((entry) => [entry.recordId, entry._count._all]))
  const valuesOf = new Map(values.map((entry) => [entry.portalOrderRequestLineId, entry._count._all]))
  const peopleOf = new Map(people.map((entry) => [entry.lineId, entry._count._all]))
  return lines.filter((line) => !rowHasValue(valueFactsOf(line, filesOf.get(line.id) ?? 0, valuesOf.get(line.id) ?? 0, peopleOf.get(line.id) ?? 0)))
}

const valueFactsOf = (line: LineRow, files: number, ownValues: number, people: number): RowValueFacts => ({
  // PR-3 (B10): a row that says only "Made to measure" holds a value — it survives Send and Confirm.
  kind: line.kind,
  sizing: line.sizing,
  styleId: line.styleId,
  colourwayId: line.colourwayId,
  description: line.description,
  colourText: line.colourText,
  garmentType: line.garmentType,
  quantity: line.quantity,
  sizes: line.sizes.length,
  note: line.note,
  choices: line.choices,
  materialValueId: line.materialValueId,
  brandUnitPrice: line.brandUnitPrice,
  handUnitPrice: line.handUnitPrice,
  shipTo: line.shipTo,
  shipToAddressId: line.shipToAddressId,
  sourceOrderLineId: line.sourceOrderLineId,
  files,
  ownValues,
  people,
})
