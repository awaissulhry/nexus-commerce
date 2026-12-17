import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import { ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { choiceProblems, type DraftChoice } from '@nexus/factory-domain/sales/portal-ordering/choices'
import {
  GRID_ROW_WORDS,
  gridRowKind,
  gridRowSizes,
  isCustomKind,
  lineLayoutOf,
  lineLayoutProblems,
  lineShipToOf,
  repeatedKeys,
  sizesAfter,
  type GridRowCode,
  type LineLayout,
  type LineShipTo,
} from '@nexus/factory-domain/sales/portal-ordering/grid'
import { ORDERING_LIMITS, type CustomLineInput, type LineKind, type SizeAsk, type Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { isUseOn, ownValueFields, OWN_COLUMN_WORDS, type OwnColumnKind, type ValueFields } from '@nexus/factory-domain/sales/own-columns/rules'
import { SENT_HEADER_CHANGED_ACTION, SENT_LINE_ADDED_ACTION, SENT_LINE_CHANGED_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import type { CommandTools } from '../../../core/command'
import { appClock } from '../../../platform/portal/tasks/clock'
import { requestLinePricesOf } from '../../pricing/portal'
import { writeOwnValueInCommand } from '../own-columns/commands'
import { COLUMN_SELECT, lockParty, readRecordUses } from '../own-columns/store'
import { factsOf, factsOfLine, readCatalogue, type CustomerCatalogue } from './catalogue'
import { choiceLeatherOf } from './choice-leather'
import { checkCustomLine, choicesData, customLineData, madeToMeasureOf, writeChoices, type MadeToMeasure } from './people'
import { editableRequest, onEdit, ownRequest, requestView } from './requests'
import { nextLineSeq, priceOrNull, readLines, type LineRow, type RequestRow } from './store'
import { officeAddLineWriter, portalWriter, refuseOwnPrice, type DraftWriter } from './writer'

/**
 * s2-grid (session 2 PR 1, the Owner's plan of 2026-12-17 N3/N4/N8, D1): MANY grid rows in ONE write.
 *
 *   PUT /portal/order-requests/:requestId/rows   the customer's portal (portal.orderDrafts.edit, a DRAFT; as every single-row write)
 *   PUT /sales/order-requests/:requestId/rows    the office (orders.manage; a DRAFT, or a SENT request with the confirmed order's
 *                                                right — officeAddLineWriter, as "+"); never the customer's own price (400)
 *
 * One row = one product in ONE size (the Owner, O3): a size of its scale, made to measure, or the customer's own words; its pieces; a
 * note; its material (the row's choices); its own values; its own delivery address. A row is a request line; its kind follows what it
 * holds (factory-domain grid gridRowKind) — CATALOGUE, DESCRIBED or MADE_TO_MEASURE — and each row is checked by today's single-row
 * checks (checkNewLines' catalogue rule and lineShapeProblems for a catalogue row; checkCustomLine for the others; choiceProblems; the
 * line's leather by choice-leather; the price shown by the ONE price function, a draft's only).
 *
 *   row key    a row's `key` is the grid's own (clientKey): a row with no `lineId` whose key a line of this request already has changes
 *              that line — the same key twice is ONE line (a retried paste never doubles a line). A key is set when the line is made and
 *              never changes; a line taken out keeps its key (the row is refused until it is put back).
 *   one step   the whole write is ONE command at the version read (onEdit: a draft's "saved by", or the office's SENT branch): the
 *              request's version moves by one, whatever the rows; the Idempotency-Key replays the same answer.
 *   verdicts   every row is checked BEFORE the command; a row that fails gets its verdict (code, words, issues) and is not written —
 *              the good rows are written. The answer: the request as read after, and a verdict per row in the order asked.
 *   layout     `lineLayout` (optional) saves the grid's layout of the draft in the same step (null clears it).
 *   address    `shipToAddressId`: one of the customer's ACTIVE delivery addresses (its party's only — another's is "not found"),
 *              copied onto the line (`shipTo`, the order's shipTo shape); `shipTo`: an address typed for this line only, never added to
 *              the address book (no address-book right needed). Null clears both (the line goes "as the order").
 *
 * Never a price in a verdict. Session 6 adds its designer mask on the line views (requests.ts lineView, people.ts customLineView).
 */

export interface GridRowBody {
  readonly key: string
  readonly lineId?: string | undefined
  readonly lineSize?: string | undefined
  readonly kind?: LineKind | undefined
  readonly styleId?: string | null | undefined
  readonly colourwayId?: string | null | undefined
  readonly description?: string | null | undefined
  readonly colourText?: string | null | undefined
  readonly garmentType?: string | null | undefined
  readonly size?: string | null | undefined
  readonly madeToMeasure?: boolean | undefined
  readonly pieces?: number | null | undefined
  readonly note?: string | null | undefined
  readonly choices?: readonly DraftChoice[] | null | undefined
  readonly brandUnitPrice?: string | null | undefined
  readonly shipTo?: (Omit<LineShipTo, 'name' | 'line2' | 'province' | 'contactName' | 'phone'> & { readonly name?: string | null | undefined; readonly line2?: string | null | undefined; readonly province?: string | null | undefined; readonly contactName?: string | null | undefined; readonly phone?: string | null | undefined }) | null | undefined
  readonly shipToAddressId?: string | null | undefined
  readonly ownValues?: readonly { readonly columnId: string; readonly value: string | number | boolean | null }[] | undefined
}

export interface RowsBody {
  readonly version: number
  readonly rows: readonly GridRowBody[]
  readonly lineLayout?: LineLayout | null | undefined
}

/** A row's verdict: saved (`ok: true` and its line), or refused (`ok: false`, why: code, words, issues; the other rows were saved). */
export type RowVerdict =
  | { readonly key: string; readonly ok: true; readonly lineId: string }
  | { readonly key: string; readonly ok: false; readonly lineId: string | null; readonly code: GridRowCode; readonly words: Words; readonly issues: Issue[] }

/** What one good row writes, decided before the command. */
interface RowPlan {
  readonly index: number
  readonly key: string
  /** The line it changes; null: a new line (its id is made in the command). */
  readonly line: LineRow | null
  readonly kind: LineKind
  readonly styleId: string | null
  readonly colourwayId: string | null
  readonly custom: Omit<CustomLineInput, 'choices'> | null
  /** The line's size rows after the row (undefined: kept as they are). */
  readonly sizes: SizeAsk[] | undefined
  readonly note: string | null
  readonly choices: readonly DraftChoice[] | null | undefined
  /** The leather of its material choice (undefined: untouched). */
  readonly leather: string | null | undefined
  readonly brandUnitPrice: string | null | undefined
  /** The line's own address (undefined: untouched; null: cleared). */
  readonly shipTo: { readonly copy: LineShipTo; readonly addressId: string | null } | null | undefined
  readonly ownValues: readonly { readonly column: { readonly id: string; readonly name: string; readonly kind: string }; readonly fields: ValueFields }[]
}

const refusal = (key: string, lineId: string | null, code: GridRowCode, issues: Issue[] = []): RowVerdict => ({ key, lineId, ok: false, code, words: GRID_ROW_WORDS[code], issues })
const keep = <T>(asked: T | undefined, now: T): T => (asked === undefined ? now : asked)
const blank = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

/** The line's one size and pieces as the grid shows them (an old line of several sizes: the size its row names). */
function sizeAndPieces(line: LineRow, lineSize: string | null): { size: string | null; pieces: number | null } {
  const sizes = line.sizes
  if (lineSize !== null) {
    const named = sizes.find((row) => row.size === lineSize)
    return { size: named?.size ?? null, pieces: named?.quantity ?? null }
  }
  if (sizes.length === 1) return { size: sizes[0]!.size, pieces: line.kind === 'DESCRIBED' && line.quantity !== null ? line.quantity : sizes[0]!.quantity }
  return { size: null, pieces: line.kind === 'DESCRIBED' ? line.quantity : null }
}

/** The facts every row of one write is checked against: read once, before the command. */
interface WriteFacts {
  readonly live: ReadonlyMap<string, LineRow>
  readonly liveByKey: ReadonlyMap<string, LineRow>
  readonly takenOut: ReadonlySet<string>
  readonly takenOutKeys: ReadonlySet<string>
  readonly people: ReadonlyMap<string, number>
  readonly catalogue: CustomerCatalogue
  readonly mtm: MadeToMeasure
  readonly addresses: ReadonlyMap<string, Prisma.PartyAddressGetPayload<{ select: typeof ADDRESS_SELECT }>>
  readonly columns: ReadonlyMap<string, Prisma.PartyLineColumnGetPayload<{ select: typeof COLUMN_SELECT }>>
  readonly columnsOn: ReadonlySet<string>
}

const ADDRESS_SELECT = { id: true, name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, contactName: true, phone: true, status: true, kinds: true } as const satisfies Prisma.PartyAddressSelect

async function writeFactsOf(writer: DraftWriter, row: RequestRow, body: RowsBody): Promise<WriteFacts> {
  const lines = await writer.scoped((client) => readLines(client, [row.id]))
  const removed = await writer.scoped((client) => client.portalOrderRequestLine.findMany({ where: { requestId: row.id, removedAt: { not: null } }, select: { id: true, clientKey: true } }))
  const people = await writer.scoped((client) => client.portalOrderRequestPerson.groupBy({ by: ['lineId'], where: { lineId: { in: lines.map((line) => line.id) } }, _count: { _all: true } }))
  const styleIds = [...new Set([...lines.map((line) => line.styleId), ...body.rows.map((asked) => asked.styleId)].filter((id): id is string => typeof id === 'string'))]
  const day = businessDate(appClock(writer.app).now())
  const { catalogue, mtm } = await writer.inTenant(async (db) => ({ catalogue: await readCatalogue(db, { companyId: row.companyId, partyId: row.partyId, day, styleIds }), mtm: await madeToMeasureOf(db, row.companyId, row.partyId) }))
  const addressIds = [...new Set(body.rows.map((asked) => asked.shipToAddressId).filter((id): id is string => typeof id === 'string'))]
  // The customer's own addresses only (the office scope reads every customer's: by its party by name).
  const addresses = addressIds.length === 0 ? [] : await writer.scoped((client) => client.partyAddress.findMany({ where: { id: { in: addressIds }, partyId: row.partyId, status: 'ACTIVE', kinds: { has: 'SHIP_TO' } }, select: ADDRESS_SELECT }))
  const columnIds = [...new Set(body.rows.flatMap((asked) => (asked.ownValues ?? []).map((value) => value.columnId)))]
  const columns = columnIds.length === 0 ? [] : await writer.scoped((client) => client.partyLineColumn.findMany({ where: { id: { in: columnIds }, partyId: row.partyId, closedAt: null }, select: COLUMN_SELECT }))
  const uses = columnIds.length === 0 ? [] : await writer.scoped((client) => readRecordUses(client, { requestId: row.id }))
  return {
    live: new Map(lines.map((line) => [line.id, line])),
    liveByKey: new Map(lines.filter((line) => line.clientKey !== null).map((line) => [line.clientKey!, line])),
    takenOut: new Set(removed.map((line) => line.id)),
    takenOutKeys: new Set(removed.map((line) => line.clientKey).filter((key): key is string => key !== null)),
    people: new Map(people.map((entry) => [entry.lineId, entry._count._all])),
    catalogue,
    mtm,
    addresses: new Map(addresses.map((address) => [address.id, address])),
    columns: new Map(columns.map((column) => [column.id, column])),
    columnsOn: new Set(uses.filter((use) => isUseOn(use.seq)).map((use) => use.columnId)),
  }
}

/** One row checked: its plan, or its verdict (refused). Pure of writes; the leather is read for a sold style only. */
async function planRow(writer: DraftWriter, facts: WriteFacts, asked: GridRowBody, index: number): Promise<RowPlan | RowVerdict> {
  const at = `body/rows/${index}`
  // The line it changes: by id, else by its key; a line taken out is refused until it is put back.
  let line: LineRow | null = null
  if (asked.lineId !== undefined) {
    line = facts.live.get(asked.lineId) ?? null
    if (!line) return refusal(asked.key, asked.lineId, facts.takenOut.has(asked.lineId) ? 'LINE_TAKEN_OUT' : 'LINE_NOT_FOUND')
  } else {
    line = facts.liveByKey.get(asked.key) ?? null
    if (!line && facts.takenOutKeys.has(asked.key)) return refusal(asked.key, null, 'LINE_TAKEN_OUT')
  }
  const lineId = line?.id ?? null
  const lineSize = asked.lineSize ?? null

  // The row's cells laid over the line's.
  const styleId = blank(keep(asked.styleId, line?.styleId ?? null))
  const styleChanged = asked.styleId !== undefined && styleId !== (line?.styleId ?? null)
  const colourwayId = blank(asked.colourwayId !== undefined ? asked.colourwayId : styleChanged ? null : (line?.colourwayId ?? null))
  const description = blank(keep(asked.description, line?.description ?? null))
  const garmentType = blank(keep(asked.garmentType, line?.garmentType ?? null))
  const colourText = blank(keep(asked.colourText, line?.colourText ?? null))
  const was = line ? sizeAndPieces(line, lineSize) : { size: null, pieces: null }
  const sizeAsked = asked.size !== undefined || asked.pieces !== undefined
  const size = blank(keep(asked.size, was.size))
  const pieces = keep(asked.pieces, was.pieces) ?? null
  // A size or pieces typed takes the row off "Made to measure" unless the row says it still is.
  const madeToMeasure = asked.madeToMeasure ?? (sizeAsked && (size !== null || pieces !== null) ? false : line?.kind === 'MADE_TO_MEASURE')
  const people = lineId ? (facts.people.get(lineId) ?? 0) : 0
  const byPerson = madeToMeasure ? true : line?.byPerson === true && !sizeAsked
  const colour = styleId !== null && colourwayId !== null ? factsOf(facts.catalogue, styleId, colourwayId) : null
  const offered = colour && colour.sold && colour.colourwayActive ? colour.offered : []

  const decided = gridRowKind({ asked: asked.kind, styleId, colourwayId, size, pieces, madeToMeasure, offered, words: description !== null || garmentType !== null || colourText !== null, byPerson })
  if (!decided.ok) return refusal(asked.key, lineId, decided.refusal)
  const kind = decided.kind
  if (kind === 'MADE_TO_MEASURE' && line?.kind !== 'MADE_TO_MEASURE' && !facts.mtm.open) return refusal(asked.key, lineId, 'MTM_CLOSED')
  if (line && line.byPerson && !byPerson && people > 0) return refusal(asked.key, lineId, 'KIND_CHANGE', [{ path: `${at}/size`, message: `Line ${line.seq} has its people: take them off before it stops being by person.` }])

  // The size rows: kept unless the size, the pieces or the kind change; an old line of several sizes changes the size its row names.
  const kindChanged = line !== null && line.kind !== kind
  let sizes: SizeAsk[] | undefined
  if (kind === 'MADE_TO_MEASURE') sizes = line && line.sizes.length === 0 ? undefined : []
  else if (sizeAsked || kindChanged || line === null) {
    const current = (line?.sizes ?? []).map((entry) => ({ size: entry.size, quantity: entry.quantity }))
    const after = line && (current.length > 1 || lineSize !== null) ? sizesAfter(current, lineSize, size, pieces) : gridRowSizes(kind, size, pieces).sizes
    if (after === 'NAME_THE_SIZE') return refusal(asked.key, lineId, 'NAME_THE_SIZE', [{ path: `${at}/lineSize`, message: 'Name the size this row stands for.' }])
    sizes = after
  }
  const sizesNow = sizes ?? (line?.sizes ?? []).map((entry) => ({ size: entry.size, quantity: entry.quantity }))
  // A described row's total is its pieces (its one size's, or the sum of an old line's sizes); a line by person counts its people.
  const quantity = kind === 'DESCRIBED' && !byPerson ? (sizesNow.length > 0 ? sizesNow.reduce((sum, entry) => sum + entry.quantity, 0) : pieces) : null
  const note = blank(keep(asked.note, line?.note ?? null))
  const choices = asked.choices

  // Today's single-row checks: the catalogue's for a catalogue row, the custom line's for the others, the choices' always.
  const issues: Issue[] = []
  if (choices !== undefined && choices !== null && choices.length > 0) issues.push(...choiceProblems(choices, `${at}/choices`))
  let custom: Omit<CustomLineInput, 'choices'> | null = null
  if (kind === 'CATALOGUE') {
    const styleAsked = asked.styleId !== undefined || asked.colourwayId !== undefined || sizeAsked || kindChanged || line === null
    const sold = colour !== null && colour.sold && colour.colourwayActive
    if (styleAsked && !sold) issues.push({ path: `${at}/styleId`, message: 'Not a style and colour of your catalogue.' })
    if (note !== null && note.length > ORDERING_LIMITS.lineNote) issues.push({ path: `${at}/note`, message: `A line's note is at most ${ORDERING_LIMITS.lineNote} characters.` })
  } else {
    // Its sizing: made to measure; standard sizes once it has a size; else as it was (null: not decided yet).
    const sizing = kind === 'MADE_TO_MEASURE' ? 'MADE_TO_MEASURE' : size !== null ? 'STANDARD' : line?.sizing === 'MADE_TO_MEASURE' ? null : (line?.sizing ?? null)
    custom = { kind, sizing, description, colourText, styleId, colourwayId, garmentType, quantity, byPerson, sizes: sizesNow, note }
    // Against today's catalogue and garment types only what this row asks (as changeCustomLine): a style no longer sold stays a
    // problem of the line, never a refusal of an unrelated cell.
    const styleAsked = asked.styleId !== undefined || asked.colourwayId !== undefined || line === null
    issues.push(...checkCustomLine({ ...custom, choices: null }, facts.catalogue, facts.mtm, at).filter((issue) => (styleAsked || !/\/(styleId|colourwayId)$/.test(issue.path)) && (asked.garmentType !== undefined || line === null || !issue.path.endsWith('/garmentType'))))
  }

  // The line's own delivery address.
  let shipTo: RowPlan['shipTo']
  if (asked.shipToAddressId !== undefined && asked.shipToAddressId !== null) {
    if (asked.shipTo !== undefined && asked.shipTo !== null) issues.push({ path: `${at}/shipTo`, message: 'Pick an address or type one, not both.' })
    const address = facts.addresses.get(asked.shipToAddressId)
    if (!address) return refusal(asked.key, lineId, 'ADDRESS_NOT_FOUND', [{ path: `${at}/shipToAddressId`, message: 'Choose one of your active delivery addresses.' }])
    shipTo = { copy: lineShipToOf(address), addressId: address.id }
  } else if (asked.shipTo !== undefined && asked.shipTo !== null) shipTo = { copy: lineShipToOf(asked.shipTo), addressId: null }
  else if (asked.shipTo === null || asked.shipToAddressId === null) shipTo = null

  // Its own values: a column of the customer's, open, ON this draft; a value of its kind.
  const ownValues: { column: { id: string; name: string; kind: string }; fields: ValueFields }[] = []
  for (const [at2, value] of (asked.ownValues ?? []).entries()) {
    const column = facts.columns.get(value.columnId)
    if (!column || !facts.columnsOn.has(column.id)) return refusal(asked.key, lineId, 'COLUMN_NOT_FOUND', [{ path: `${at}/ownValues/${at2}/columnId`, message: OWN_COLUMN_WORDS.NOT_USED.en }])
    const parsed = ownValueFields(column.kind as OwnColumnKind, column.choices, value.value)
    if (!parsed.ok) issues.push({ path: `${at}/ownValues/${at2}/value`, message: parsed.words[writer.locale] })
    else ownValues.push({ column: { id: column.id, name: column.name, kind: column.kind }, fields: parsed.fields })
  }
  if (issues.length > 0) return refusal(asked.key, lineId, 'INVALID', issues)

  // owr-b-78 / owr-s1-f4s: the line's leather follows its material choice for a style the customer may order today (choice-leather.ts).
  const leather = choices === undefined && !styleChanged ? undefined : styleId !== null && facts.catalogue.styles.has(styleId) ? await writer.inTenant((db) => choiceLeatherOf(db, { styleId, choices: choices !== undefined ? choices : (line?.choices ?? null) })) : null
  return { index, key: asked.key, line, kind, styleId, colourwayId, custom, sizes, note, choices, leather, brandUnitPrice: asked.brandUnitPrice, shipTo, ownValues }
}

/** The JSON of a line's own address for Prisma (a copy; never null here: a cleared address is cleared in SQL). */
const shipToJson = (copy: LineShipTo): Prisma.InputJsonValue => copy as unknown as Prisma.InputJsonValue

/**
 * PUT …/order-requests/:requestId/rows — the grid's batch write (see the file's head). `writer` is the portal's or the office's (the
 * office route refused the customer's own price before).
 */
export async function saveRows(writer: DraftWriter, requestId: string, body: RowsBody, idempotencyKey?: string) {
  const row = await editableRequest(writer, requestId) // a DRAFT (either door); a SENT request for the office
  const sent = row.status === 'SENT'
  if (body.lineLayout !== undefined && body.lineLayout !== null) {
    const problems = lineLayoutProblems(body.lineLayout)
    if (problems.length > 0) throw new ValidationError(problems[0]!, problems.map((message) => ({ path: 'body/lineLayout', message })))
  }
  const facts = await writeFactsOf(writer, row, body)
  const verdicts: (RowVerdict | null)[] = body.rows.map(() => null)
  const twice = new Set(repeatedKeys(body.rows.map((asked) => asked.key)))
  const plans: RowPlan[] = []
  let room = ORDERING_LIMITS.lines - facts.live.size
  for (const [index, asked] of body.rows.entries()) {
    if (twice.has(asked.key)) {
      verdicts[index] = refusal(asked.key, asked.lineId ?? null, 'KEY_REPEATED')
      continue
    }
    const planned = await planRow(writer, facts, asked, index)
    if ('ok' in planned) {
      verdicts[index] = planned
      continue
    }
    if (planned.line === null) {
      if (room <= 0) {
        verdicts[index] = refusal(asked.key, null, 'LINES_FULL')
        continue
      }
      room -= 1
    }
    plans.push(planned)
  }

  // The price shown (a DRAFT's only; never on a sent line): a new catalogue row takes the catalogue's price today (as addLines); a line
  // that becomes a catalogue line or changes product or colour takes the ONE price of the line (as changeLine); a line that stops
  // being one shows none (as catalogueToCustomSize).
  const prices = new Map<number, string | null | undefined>()
  if (!sent) {
    const changed = plans.filter((plan) => plan.kind === 'CATALOGUE' && plan.line !== null && (plan.line.kind !== 'CATALOGUE' || plan.styleId !== plan.line.styleId || plan.colourwayId !== plan.line.colourwayId))
    const all = [...facts.live.values()].filter((line) => line.kind === 'CATALOGUE' && line.styleId !== null && line.colourwayId !== null).map((line) => {
      const plan = changed.find((entry) => entry.line!.id === line.id)
      return { ...line, styleId: plan ? plan.styleId! : line.styleId!, colourwayId: plan ? plan.colourwayId! : line.colourwayId!, materialValueId: plan && plan.leather !== undefined ? plan.leather : line.materialValueId, sizes: plan?.sizes ?? line.sizes }
    })
    for (const plan of changed) if (!all.some((line) => line.id === plan.line!.id)) all.push({ ...plan.line!, styleId: plan.styleId!, colourwayId: plan.colourwayId!, materialValueId: plan.leather !== undefined ? plan.leather : plan.line!.materialValueId, sizes: plan.sizes ?? plan.line!.sizes })
    const day = businessDate(appClock(writer.app).now())
    const ofLines = writer.stampsPrices && changed.length > 0 ? await writer.inTenant((db) => requestLinePricesOf(db, row, day, facts.catalogue.chain.levels, all)) : new Map<string, string | null>()
    for (const plan of plans) {
      if (plan.kind === 'CATALOGUE' && plan.line === null) prices.set(plan.index, writer.stampsPrices ? (factsOf(facts.catalogue, plan.styleId!, plan.colourwayId!)?.priceNow ?? null) : null)
      else if (changed.includes(plan)) prices.set(plan.index, writer.stampsPrices ? (factsOfLine(facts.catalogue, plan.styleId!, plan.colourwayId!, ofLines.get(plan.line!.id))?.priceNow ?? null) : null)
      else if (plan.kind !== 'CATALOGUE' && plan.line?.kind === 'CATALOGUE') prices.set(plan.index, null)
    }
  }

  const layout = body.lineLayout === undefined ? undefined : lineLayoutOf(body.lineLayout)
  const input = { requestId, rows: body.rows.map((asked) => ({ ...asked, brandUnitPrice: markMoney('price', asked.brandUnitPrice ?? null) })), ...(layout !== undefined ? { lineLayout: layout } : {}) }
  const { result: written } = await onEdit(writer, { draft: 'portalOrdering.saveRows', sent: SENT_LINE_CHANGED_ACTION }, row, body.version, input, idempotencyKey, async (tools) => {
    const ids = new Map<number, string>()
    let seq = (await nextLineSeq(tools.tx, row.id)) - 1
    for (const plan of plans) {
      seq += plan.line === null ? 1 : 0
      ids.set(plan.index, await writePlan(tools, writer, row, plan, plan.line === null ? seq : null, prices.get(plan.index), sent))
    }
    if (layout !== undefined) {
      if (layout === null) await tools.tx.$executeRaw`UPDATE "PortalOrderRequest" SET "lineLayout" = NULL WHERE "id" = ${row.id}::uuid AND "lineLayout" IS NOT NULL`
      else await tools.tx.portalOrderRequest.update({ where: { id: row.id }, data: { lineLayout: layout as unknown as Prisma.InputJsonValue }, select: { id: true } })
      tools.audit({ action: sent ? SENT_HEADER_CHANGED_ACTION : 'portalOrdering.changeDraft', recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { lineLayout: row.lineLayout ?? null }, after: { lineLayout: layout, ...(sent ? { afterSend: true } : {}) } })
    }
    return [...ids.entries()]
  })
  const lineIds = new Map(written)
  const rows: RowVerdict[] = body.rows.map((asked, index) => verdicts[index] ?? { key: asked.key, ok: true, lineId: lineIds.get(index)! }) // every planned row is written: writePlan gives its line
  return { ...(await requestView(writer, await ownRequest(writer, requestId))), rows }
}

/** Inside the write's command: one planned row written — the line made or changed, its sizes, choices and own values, its audit row. */
async function writePlan(tools: CommandTools, writer: DraftWriter, row: RequestRow, plan: RowPlan, seq: number | null, price: string | null | undefined, sent: boolean): Promise<string> {
  const { tx, now } = tools
  const custom = plan.custom
  const fields = {
    kind: plan.kind,
    ...(custom ? customLineData(custom) : { styleId: plan.styleId, colourwayId: plan.colourwayId, description: null, colourText: null, garmentType: null, quantity: null, byPerson: false, note: plan.note, sizing: 'STANDARD' as const }),
    ...(plan.leather !== undefined ? { materialValueId: plan.leather } : {}),
    ...(plan.shipTo ? { shipTo: shipToJson(plan.shipTo.copy), shipToAddressId: plan.shipTo.addressId } : {}),
  }
  let lineId: string
  if (plan.line === null) {
    lineId = newId()
    await tx.portalOrderRequestLine.create({
      data: {
        id: lineId,
        partyId: row.partyId,
        requestId: row.id,
        seq: seq!,
        clientKey: plan.key,
        ...fields,
        ...choicesData(plan.choices),
        sourceOrderLineId: null,
        unitPriceShown: sent ? null : (price ?? null),
        brandUnitPrice: sent ? null : (plan.brandUnitPrice ?? null),
        createdById: writer.userId,
        createdAt: now,
        updatedAt: now,
      },
      select: { id: true },
    })
  } else {
    lineId = plan.line.id
    const shown = !sent && price !== undefined ? { unitPriceShown: price } : {}
    const own = plan.brandUnitPrice !== undefined ? { brandUnitPrice: plan.brandUnitPrice } : {}
    // A line that stops coming from a past order line when its product changes (as changeLine).
    const source = plan.styleId !== plan.line.styleId ? { sourceOrderLineId: null } : {}
    await tx.portalOrderRequestLine.update({ where: { id: lineId }, data: { ...fields, ...shown, ...own, ...source, version: { increment: 1 } }, select: { id: true } })
    await writeChoices(tx, lineId, plan.choices)
    if (plan.shipTo === null && (plan.line.shipTo !== null || plan.line.shipToAddressId !== null)) await tx.$executeRaw`UPDATE "PortalOrderRequestLine" SET "shipTo" = NULL, "shipToAddressId" = NULL WHERE "id" = ${lineId}::uuid`
  }
  if (plan.sizes !== undefined) {
    if (plan.line !== null) await tx.portalOrderRequestSize.deleteMany({ where: { lineId } })
    if (plan.sizes.length > 0) await tx.portalOrderRequestSize.createMany({ data: plan.sizes.map((ask) => ({ id: newId(), partyId: row.partyId, lineId, size: ask.size.trim(), quantity: ask.quantity, createdById: writer.userId, createdAt: now, updatedAt: now })) })
  }
  if (plan.ownValues.length > 0) {
    await lockParty(tx, row.partyId)
    const on = new Set((await readRecordUses(tx, { requestId: row.id })).filter((use) => isUseOn(use.seq)).map((use) => use.columnId))
    for (const value of plan.ownValues) {
      if (!on.has(value.column.id)) continue // switched off meanwhile: the version check would have said so; kept quiet, never half a value
      await writeOwnValueInCommand(tools, { partyId: row.partyId, userId: writer.userId, record: { requestId: row.id, companyId: row.companyId }, lineId, column: value.column, fields: value.fields })
    }
  }
  // Its audit row, under today's action of the same single-row write (the order log reads it as ever).
  const action = sent ? (plan.line === null ? SENT_LINE_ADDED_ACTION : SENT_LINE_CHANGED_ACTION) : plan.line === null ? (plan.kind === 'CATALOGUE' ? 'portalOrdering.addLines' : 'portalOrdering.addCustomLine') : isCustomKind(plan.kind) ? 'portalOrdering.changeCustomLine' : 'portalOrdering.changeLine'
  const after = { lineId, key: plan.key, kind: plan.kind, styleId: plan.styleId, colourwayId: plan.colourwayId, sizes: plan.sizes ?? null, note: plan.note, ...(plan.choices !== undefined ? { choices: plan.choices } : {}), ...(plan.shipTo !== undefined ? { shipTo: plan.shipTo === null ? null : plan.shipTo.copy } : {}), unitPriceShown: markMoney('price', price ?? null), brandUnitPrice: markMoney('price', plan.brandUnitPrice ?? null), byGrid: true, ...(sent ? { afterSend: true } : {}) }
  tools.audit({
    action,
    recordType: 'PortalOrderRequest',
    recordId: row.id,
    companyId: row.companyId,
    ...(plan.line ? { before: { lineId, kind: plan.line.kind, styleId: plan.line.styleId, colourwayId: plan.line.colourwayId, sizes: plan.line.sizes.map((entry) => ({ size: entry.size, quantity: entry.quantity })), note: plan.line.note, unitPriceShown: markMoney('price', priceOrNull(plan.line.unitPriceShown)), brandUnitPrice: markMoney('price', priceOrNull(plan.line.brandUnitPrice)) } } : {}),
    after: plan.line === null ? { added: lineId, seq, ...after } : after,
  })
  return lineId
}

// ---- the routes' handlers ----------------------------------------------------------------------------------------------------

export const portalSaveRows = (app: FastifyInstance, request: FastifyRequest, requestId: string, body: RowsBody, idempotencyKey?: string) => saveRows(portalWriter(app, request), requestId, body, idempotencyKey)

/** The office's twin: a DRAFT, or a SENT request with the confirmed order's right (as "+"); never the customer's own price (400). */
export async function officeSaveRows(app: FastifyInstance, request: FastifyRequest, requestId: string, body: RowsBody, idempotencyKey?: string) {
  const { writer } = await officeAddLineWriter(app, request, requestId)
  for (const [index, asked] of body.rows.entries()) refuseOwnPrice(asked, `body/rows/${index}`)
  return saveRows(writer, requestId, body, idempotencyKey)
}
