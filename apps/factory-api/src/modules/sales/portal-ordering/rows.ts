import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import { inWords, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { choiceProblems, type DraftChoice } from '@nexus/factory-domain/sales/portal-ordering/choices'
import {
  gridLineAfter,
  gridRowWords,
  invalidRowWords,
  isCustomKind,
  lineLayoutOf,
  lineLayoutProblems,
  lineShipToOf,
  repeatedKeys,
  type GridLineCells,
  type GridRowCode,
  type LineLayout,
  type LineShipTo,
} from '@nexus/factory-domain/sales/portal-ordering/grid'
import { BLANK_PERSON, isBlankPerson, rosterChange } from '@nexus/factory-domain/sales/portal-ordering/people'
import { lineShapeProblems, ORDERING_LIMITS, type LineKind, type SizeAsk, type Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { isUseOn, ownValueFields, OWN_COLUMN_WORDS, type OwnColumnKind, type ValueFields } from '@nexus/factory-domain/sales/own-columns/rules'
import { SENT_HEADER_CHANGED_ACTION, SENT_LINE_ADDED_ACTION, SENT_LINE_CHANGED_ACTION, SENT_PEOPLE_CHANGED_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import type { CommandTools } from '../../../core/command'
import { requestLinePricesOf } from '../../pricing/portal'
import { writeOwnValueInCommand } from '../own-columns/commands'
import { COLUMN_SELECT, lockParty, readRecordUses } from '../own-columns/store'
import { factsOf, factsOfLine, readCatalogue, type CustomerCatalogue } from './catalogue'
import { choiceLeatherOf } from './choice-leather'
import { checkCustomLine, choicesData, customLineData, madeToMeasureOf, writeChoices, type MadeToMeasure } from './people'
import { editableRequest, onEdit, ownRequest, requestView, staleDraftError } from './requests'
import { nextLineSeq, priceOrNull, readLines, readPeople, type LineRow, type PersonRow, type RequestRow } from './store'
import { officeAddLineWriter, portalWriter, refuseOwnPrice, type DraftWriter, draftDay } from './writer'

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
 *   one line   rows of ONE line in one write (an old line with several sizes: a row per size; or one row by `lineId`, another by the
 *              line's key) are laid over each other in their order: each row over what the row before it left (factory-domain grid
 *              gridLineAfter), a cell asked twice takes the later row's. The line is written ONCE, as they all leave it, with one audit
 *              row (as stored → as written). A refused row leaves the line as the rows before it made it.
 *   people     on a made-to-measure row the number typed is how many people it is for (session 2 PR 4; factory-domain people rosterChange):
 *              more adds people with no name yet, measured later ("Person 2" by its place); fewer takes away only people nobody filled in,
 *              and the row is refused, naming them, when others would have to go. No number (or null) keeps its people. On a SENT request
 *              the office does the same, and the customer reads "from → to" in the history (SENT_PEOPLE_CHANGED_ACTION, never a name).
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

/** What the good rows of ONE line write, decided before the command. */
interface LinePlan {
  /** The rows of the write that make it, in their order, and their keys. */
  readonly indexes: readonly number[]
  readonly keys: readonly string[]
  /** The line as stored; null: a new line (its id is made in the command). */
  readonly line: LineRow | null
  /** The line's kind, product, words, sizes and note after its rows. */
  readonly cells: GridLineCells
  readonly choices: readonly DraftChoice[] | null | undefined
  /** The leather of its material choice (undefined: untouched). */
  readonly leather: string | null | undefined
  readonly brandUnitPrice: string | null | undefined
  /** The line's own address (undefined: untouched; null: cleared). */
  readonly shipTo: { readonly copy: LineShipTo; readonly addressId: string | null } | null | undefined
  readonly ownValues: readonly { readonly column: { readonly id: string; readonly name: string; readonly kind: string }; readonly fields: ValueFields }[]
  /** The number of people typed on it (made to measure; undefined: none typed), and what it does to the line's people: `was` of them now. */
  readonly peopleWanted: number | undefined
  readonly people: PeopleMove
}
interface PeopleMove {
  readonly was: number
  readonly lastSeq: number
  readonly add: number
  readonly remove: readonly string[]
}

const refusal = (key: string, lineId: string | null, code: GridRowCode, issues: Issue[] = [], size?: string, who?: Words): RowVerdict => ({ key, lineId, ok: false, code, words: gridRowWords(code, size, who), issues })
/** PR-25: an INVALID row's words name its first issue (the product, its colour, its garment type; else the server's words), never only "not valid". */
const refusedInvalid = (key: string, lineId: string | null, issues: Issue[], door: 'portal' | 'office'): RowVerdict => ({ key, lineId, ok: false, code: 'INVALID', words: invalidRowWords(issues[0], door), issues })
const keep = <T>(asked: T | undefined, now: T): T => (asked === undefined ? now : asked)
const sizeRowsOf = (sizes: readonly SizeAsk[]): SizeAsk[] => sizes.map((entry) => ({ size: entry.size, quantity: entry.quantity }))

/** A stored line's cells as the grid's rule reads them. */
const cellsOf = (line: LineRow): GridLineCells => ({
  kind: line.kind,
  styleId: line.styleId,
  colourwayId: line.colourwayId,
  description: line.description,
  garmentType: line.garmentType,
  colourText: line.colourText,
  sizing: line.sizing,
  quantity: line.quantity,
  byPerson: line.byPerson,
  sizes: sizeRowsOf(line.sizes),
  note: line.note,
})

/** The facts every row of one write is checked against: read once, before the command. */
interface WriteFacts {
  readonly live: ReadonlyMap<string, LineRow>
  readonly liveByKey: ReadonlyMap<string, LineRow>
  readonly takenOut: ReadonlySet<string>
  readonly takenOutKeys: ReadonlySet<string>
  /** The people of each line, in their order. */
  readonly people: ReadonlyMap<string, readonly PersonRow[]>
  readonly sent: boolean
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
  const people = new Map<string, PersonRow[]>()
  for (const person of await writer.scoped((client) => readPeople(client, [row.id]))) people.set(person.lineId, [...(people.get(person.lineId) ?? []), person])
  const styleIds = [...new Set([...lines.map((line) => line.styleId), ...body.rows.map((asked) => asked.styleId)].filter((id): id is string => typeof id === 'string'))]
  const day = await draftDay(writer)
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
    people,
    sent: row.status === 'SENT',
    catalogue,
    mtm,
    addresses: new Map(addresses.map((address) => [address.id, address])),
    columns: new Map(columns.map((column) => [column.id, column])),
    columnsOn: new Set(uses.filter((use) => isUseOn(use.seq)).map((use) => use.columnId)),
  }
}

/**
 * One row checked over its line as the rows before it in this write left it (`plans`, by line id): the line's plan with this row in it, or
 * the row's verdict (refused: the plan before it stands). Pure of writes; the leather is read for a sold style only.
 */
async function planRow(writer: DraftWriter, facts: WriteFacts, plans: ReadonlyMap<string, LinePlan>, asked: GridRowBody, index: number): Promise<LinePlan | RowVerdict> {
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
  const before = lineId === null ? undefined : plans.get(lineId)
  const now = before?.cells ?? (line ? cellsOf(line) : null)

  // The row's cells laid over the line's (its kind follows them; a row that changes none of them keeps it).
  const laid = gridLineAfter(now, asked, (styleId, colourwayId) => {
    const colour = factsOf(facts.catalogue, styleId, colourwayId)
    return colour && colour.sold && colour.colourwayActive ? colour.offered : []
  })
  if (!laid.ok) return refusal(asked.key, lineId, laid.refusal, laid.refusal === 'NAME_THE_SIZE' ? [{ path: `${at}/lineSize`, ...inWords('Name the size this row stands for.', 'Scrivete per quale taglia è questa riga.') }] : [], laid.size)
  const cells = laid.line
  const { kind, styleId, colourwayId } = cells
  if (kind === 'MADE_TO_MEASURE' && now?.kind !== 'MADE_TO_MEASURE' && !facts.mtm.open) return refusal(asked.key, lineId, 'MTM_CLOSED')
  // A line that stops being by person loses the people nobody filled in; one somebody filled in holds it.
  const roster = (line && facts.people.get(line.id)) ?? []
  if (line && now?.byPerson && !cells.byPerson && roster.some((person) => !isBlankPerson(person))) return refusal(asked.key, lineId, 'KIND_CHANGE', [{ path: `${at}/size`, ...inWords(`Line ${line.seq} has its people: take them off before it stops being by person.`, `La riga ${line.seq} ha i nomi delle persone: prima toglieteli, poi la riga può tornare senza nomi.`) }])
  // The number typed on a made-to-measure row: how many people it is for.
  const peopleWanted = kind === 'MADE_TO_MEASURE' ? keep(laid.people, before?.peopleWanted) : undefined
  const counted = rosterChange(roster, cells.byPerson ? (peopleWanted ?? roster.length) : 0)
  if (!counted.ok) {
    const named = counted.refusal === 'PEOPLE_NAMED'
    return refusal(asked.key, lineId, named && facts.sent ? 'PEOPLE_NAMED_SENT' : counted.refusal, [], undefined, named ? counted.who : undefined)
  }

  // Today's single-row checks: the catalogue's for a catalogue row, the custom line's for the others, the choices' always.
  const choices = asked.choices
  const styleChanged = styleId !== (now?.styleId ?? null)
  const issues: Issue[] = []
  if (choices !== undefined && choices !== null && choices.length > 0) issues.push(...choiceProblems(choices, `${at}/choices`))
  if (kind === 'CATALOGUE') {
    // Of the catalogue only by its rule (gridRowKind: sold, its colour active, its sizes offered); its shape here — a kept line's note only
    // (as changeLine: a note alone keeps the line as it was).
    const shape = lineShapeProblems({ styleId: styleId ?? '', colourwayId: colourwayId ?? '', sizes: cells.sizes, note: cells.note })
    for (const message of shape) if (!laid.kept || message.includes('note')) issues.push({ path: message.includes('note') ? `${at}/note` : `${at}/size`, message })
  } else {
    // Against today's catalogue and garment types only what this row changes (as changeCustomLine): a style no longer sold stays a
    // problem of the line, never a refusal of an unrelated cell.
    const productChanged = now === null || styleChanged || colourwayId !== now.colourwayId
    const garmentChanged = now === null || cells.garmentType !== now.garmentType
    issues.push(...checkCustomLine({ ...cells, kind }, facts.catalogue, facts.mtm, at, writer.door).filter((issue) => (productChanged || !/\/(styleId|colourwayId)$/.test(issue.path)) && (garmentChanged || !issue.path.endsWith('/garmentType'))))
  }

  // The line's own delivery address.
  let shipTo: LinePlan['shipTo']
  if (asked.shipToAddressId !== undefined && asked.shipToAddressId !== null) {
    if (asked.shipTo !== undefined && asked.shipTo !== null) issues.push({ path: `${at}/shipTo`, ...inWords('Pick an address or type one, not both.', 'Scegliete un indirizzo oppure scrivetene uno: non tutti e due.') })
    const address = facts.addresses.get(asked.shipToAddressId)
    if (!address) return refusal(asked.key, lineId, 'ADDRESS_NOT_FOUND', [{ path: `${at}/shipToAddressId`, ...inWords('Choose one of your active delivery addresses.', 'Scegliete uno dei vostri indirizzi di consegna in uso.') }])
    shipTo = { copy: lineShipToOf(address), addressId: address.id }
  } else if (asked.shipTo !== undefined && asked.shipTo !== null) shipTo = { copy: lineShipToOf(asked.shipTo), addressId: null }
  else if (asked.shipTo === null || asked.shipToAddressId === null) shipTo = null

  // Its own values: a column of the customer's, open, ON this draft; a value of its kind.
  const ownValues: { column: { id: string; name: string; kind: string }; fields: ValueFields }[] = []
  for (const [at2, value] of (asked.ownValues ?? []).entries()) {
    const column = facts.columns.get(value.columnId)
    if (!column || !facts.columnsOn.has(column.id)) return refusal(asked.key, lineId, 'COLUMN_NOT_FOUND', [{ path: `${at}/ownValues/${at2}/columnId`, ...inWords(OWN_COLUMN_WORDS.NOT_USED.en, OWN_COLUMN_WORDS.NOT_USED.it) }])
    const parsed = ownValueFields(column.kind as OwnColumnKind, column.choices, value.value)
    if (!parsed.ok) issues.push({ path: `${at}/ownValues/${at2}/value`, message: parsed.words[writer.locale] })
    else ownValues.push({ column: { id: column.id, name: column.name, kind: column.kind }, fields: parsed.fields })
  }
  if (issues.length > 0) return refusedInvalid(asked.key, lineId, issues, writer.door) // PR-25: its words say why

  // owr-b-78 / owr-s1-f4s: the line's leather follows its material choice for a style the customer may order today (choice-leather.ts).
  const choicesNow = choices !== undefined ? choices : before?.choices !== undefined ? before.choices : (line?.choices ?? null)
  const leather = choices === undefined && !styleChanged ? undefined : styleId !== null && facts.catalogue.styles.has(styleId) ? await writer.inTenant((db) => choiceLeatherOf(db, { styleId, choices: choicesNow })) : null
  return {
    indexes: [...(before?.indexes ?? []), index],
    keys: [...(before?.keys ?? []), asked.key],
    line,
    cells,
    choices: keep(choices, before?.choices),
    leather: keep(leather, before?.leather),
    brandUnitPrice: keep(asked.brandUnitPrice, before?.brandUnitPrice),
    shipTo: keep(shipTo, before?.shipTo),
    ownValues: [...(before?.ownValues ?? []).filter((value) => !ownValues.some((later) => later.column.id === value.column.id)), ...ownValues],
    peopleWanted,
    people: { was: roster.length, lastSeq: roster.reduce((last, person) => Math.max(last, person.seq), 0), add: counted.add, remove: counted.remove },
  }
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
  const planned = new Map<string, LinePlan>() // by line; a new line by its row's place
  let room = ORDERING_LIMITS.lines - facts.live.size
  for (const [index, asked] of body.rows.entries()) {
    if (twice.has(asked.key)) {
      verdicts[index] = refusal(asked.key, asked.lineId ?? null, 'KEY_REPEATED')
      continue
    }
    const plan = await planRow(writer, facts, planned, asked, index)
    if ('ok' in plan) {
      verdicts[index] = plan
      continue
    }
    if (plan.line === null) {
      if (room <= 0) {
        verdicts[index] = refusal(asked.key, null, 'LINES_FULL')
        continue
      }
      room -= 1
    }
    planned.set(plan.line?.id ?? `new:${index}`, plan)
  }
  const plans = [...planned.values()]
  // Nothing to write (every row refused, or none asked) and no layout: no command — nothing changes, so no version, no audit row. The
  // answer is the request as it is with each row's reason; a page that read an older version is told so, as a write tells it (409).
  if (plans.length === 0 && body.lineLayout === undefined) {
    if (row.version !== body.version) throw await staleDraftError(writer, row.id)
    return { ...(await requestView(writer, row)), rows: verdicts.flatMap((verdict) => (verdict ? [verdict] : [])) }
  }

  // The price shown (a DRAFT's only; never on a sent line): a new catalogue row takes the catalogue's price today (as addLines); a line
  // that becomes a catalogue line or changes product or colour takes the ONE price of the line (as changeLine); a line that stops
  // being one shows none (as catalogueToCustomSize).
  const prices = new Map<LinePlan, string | null>()
  if (!sent) {
    const changed = new Set(plans.filter((plan) => plan.line !== null && plan.cells.kind === 'CATALOGUE' && (plan.line.kind !== 'CATALOGUE' || plan.cells.styleId !== plan.line.styleId || plan.cells.colourwayId !== plan.line.colourwayId)))
    // Every catalogue line as this write leaves it: the pieces of its key count over the whole request.
    const after = [
      ...[...facts.live.values()].map((line) => ({ id: line.id, plan: planned.get(line.id), cells: planned.get(line.id)?.cells ?? cellsOf(line), leather: line.materialValueId, handUnitPrice: line.handUnitPrice })),
      ...[...planned].filter(([, plan]) => plan.line === null).map(([id, plan]) => ({ id, plan, cells: plan.cells, leather: null, handUnitPrice: null })),
    ]
    const all = after.flatMap(({ id, plan, cells, leather, handUnitPrice }) =>
      cells.kind === 'CATALOGUE' && cells.styleId !== null && cells.colourwayId !== null ? [{ id, styleId: cells.styleId, colourwayId: cells.colourwayId, materialValueId: keep(plan?.leather, leather), sizes: cells.sizes, handUnitPrice }] : [],
    )
    const day = await draftDay(writer)
    const ofLines = writer.stampsPrices && changed.size > 0 ? await writer.inTenant((db) => requestLinePricesOf(db, row, day, facts.catalogue.chain.levels, all)) : new Map<string, string | null>()
    for (const plan of plans) {
      const { kind, styleId, colourwayId } = plan.cells
      if (kind === 'CATALOGUE' && plan.line === null) prices.set(plan, writer.stampsPrices ? (factsOf(facts.catalogue, styleId!, colourwayId!)?.priceNow ?? null) : null)
      else if (changed.has(plan)) prices.set(plan, writer.stampsPrices ? (factsOfLine(facts.catalogue, styleId!, colourwayId!, ofLines.get(plan.line!.id))?.priceNow ?? null) : null)
      else if (kind !== 'CATALOGUE' && plan.line?.kind === 'CATALOGUE') prices.set(plan, null)
    }
  }

  const layout = body.lineLayout === undefined ? undefined : lineLayoutOf(body.lineLayout)
  const input = { requestId, rows: body.rows.map((asked) => ({ ...asked, brandUnitPrice: markMoney('price', asked.brandUnitPrice ?? null) })), ...(layout !== undefined ? { lineLayout: layout } : {}) }
  const { result: written } = await onEdit(writer, { draft: 'portalOrdering.saveRows', sent: SENT_LINE_CHANGED_ACTION }, row, body.version, input, idempotencyKey, async (tools) => {
    const ids = new Map<number, string>()
    let seq = (await nextLineSeq(tools.tx, row.id)) - 1
    for (const plan of plans) {
      seq += plan.line === null ? 1 : 0
      const lineId = await writePlan(tools, writer, row, plan, plan.line === null ? seq : null, prices.get(plan), sent)
      for (const index of plan.indexes) ids.set(index, lineId)
    }
    if (layout !== undefined) {
      if (layout === null) await tools.tx.$executeRaw`UPDATE "PortalOrderRequest" SET "lineLayout" = NULL WHERE "id" = ${row.id}::uuid AND "lineLayout" IS NOT NULL`
      else await tools.tx.portalOrderRequest.update({ where: { id: row.id }, data: { lineLayout: layout as unknown as Prisma.InputJsonValue }, select: { id: true } })
      tools.audit({ action: sent ? SENT_HEADER_CHANGED_ACTION : 'portalOrdering.changeDraft', recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { lineLayout: row.lineLayout ?? null }, after: { lineLayout: layout, ...(sent ? { afterSend: true } : {}) } })
    }
    return [...ids.entries()]
  })
  const lineIds = new Map(written)
  const rows: RowVerdict[] = body.rows.map((asked, index) => verdicts[index] ?? { key: asked.key, ok: true, lineId: lineIds.get(index)! }) // every planned row is in one line's plan: writePlan gives its line
  return { ...(await requestView(writer, await ownRequest(writer, requestId))), rows }
}

/** A line's cells as its audit row keeps them (the order log shows none of them: typed values only). */
const auditCellsOf = (cells: GridLineCells) => ({ ...cells, sizes: sizeRowsOf(cells.sizes) })
const sameSizes = (a: readonly SizeAsk[], b: readonly SizeAsk[]): boolean => a.length === b.length && a.every((entry) => b.some((other) => other.size === entry.size && other.quantity === entry.quantity))

/** Whether the write changes nothing of the line but how many people it is for. */
const onlyPeople = (plan: LinePlan, was: LineRow): boolean =>
  plan.choices === undefined && plan.leather === undefined && plan.brandUnitPrice === undefined && plan.shipTo === undefined && plan.ownValues.length === 0 && JSON.stringify(auditCellsOf(plan.cells)) === JSON.stringify(auditCellsOf(cellsOf(was)))

/** Inside the write's command: one line's plan written — the line made or changed, its sizes, choices and own values, its audit row. */
async function writePlan(tools: CommandTools, writer: DraftWriter, row: RequestRow, plan: LinePlan, seq: number | null, price: string | null | undefined, sent: boolean): Promise<string> {
  const { tx, now } = tools
  const cells = plan.cells
  const { kind, styleId, colourwayId } = cells
  const fields = {
    kind,
    ...(kind === 'CATALOGUE' ? { styleId, colourwayId, description: null, colourText: null, garmentType: null, quantity: null, byPerson: false, note: cells.note, sizing: cells.sizing } : customLineData({ ...cells, kind })),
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
        clientKey: plan.keys[0]!,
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
    const source = styleId !== plan.line.styleId ? { sourceOrderLineId: null } : {}
    // People go before the line changes (one that has people stays by person), and come after it is by person (below).
    if (plan.people.remove.length > 0) await tx.portalOrderRequestPerson.deleteMany({ where: { id: { in: [...plan.people.remove] }, lineId } })
    await tx.portalOrderRequestLine.update({ where: { id: lineId }, data: { ...fields, ...shown, ...own, ...source, version: { increment: 1 } }, select: { id: true } })
    await writeChoices(tx, lineId, plan.choices)
    if (plan.shipTo === null && (plan.line.shipTo !== null || plan.line.shipToAddressId !== null)) await tx.$executeRaw`UPDATE "PortalOrderRequestLine" SET "shipTo" = NULL, "shipToAddressId" = NULL WHERE "id" = ${lineId}::uuid`
  }
  if (!sameSizes(plan.line?.sizes ?? [], cells.sizes)) {
    if (plan.line !== null) await tx.portalOrderRequestSize.deleteMany({ where: { lineId } })
    if (cells.sizes.length > 0) await tx.portalOrderRequestSize.createMany({ data: cells.sizes.map((ask) => ({ id: newId(), partyId: row.partyId, lineId, size: ask.size.trim(), quantity: ask.quantity, createdById: writer.userId, createdAt: now, updatedAt: now })) })
  }
  const { was: peopleWas, lastSeq, add, remove } = plan.people
  const peopleNow = peopleWas + add - remove.length
  if (add > 0) await tx.portalOrderRequestPerson.createMany({ data: Array.from({ length: add }, (_, place) => ({ id: newId(), partyId: row.partyId, requestId: row.id, lineId, seq: lastSeq + place + 1, ...BLANK_PERSON, createdById: writer.userId, createdAt: now, updatedAt: now })) })
  if (plan.ownValues.length > 0) {
    await lockParty(tx, row.partyId)
    const on = new Set((await readRecordUses(tx, { requestId: row.id })).filter((use) => isUseOn(use.seq)).map((use) => use.columnId))
    for (const value of plan.ownValues) {
      if (!on.has(value.column.id)) continue // switched off meanwhile: the version check would have said so; kept quiet, never half a value
      await writeOwnValueInCommand(tools, { partyId: row.partyId, userId: writer.userId, record: { requestId: row.id, companyId: row.companyId }, lineId, column: value.column, fields: value.fields })
    }
  }
  // Its ONE audit row, whatever the rows of it in this write: as stored → as written, under today's action of the same single-row write (the
  // order log reads it as ever). On a SENT line a new number of people is the customer's news by itself ("People changed", 2 → 5): its own
  // row, and the only one when nothing else of the line changed.
  const action = sent ? (plan.line === null ? SENT_LINE_ADDED_ACTION : SENT_LINE_CHANGED_ACTION) : plan.line === null ? (kind === 'CATALOGUE' ? 'portalOrdering.addLines' : 'portalOrdering.addCustomLine') : isCustomKind(kind) ? 'portalOrdering.changeCustomLine' : 'portalOrdering.changeLine'
  const was = plan.line
  if (sent && was !== null && peopleNow !== peopleWas) {
    tools.audit({ action: SENT_PEOPLE_CHANGED_ACTION, recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { lineId, seq: was.seq, people: peopleWas }, after: { lineId, seq: was.seq, people: peopleNow, byGrid: true, afterSend: true } })
    if (onlyPeople(plan, was)) return lineId
  }
  const shownWas = priceOrNull(was?.unitPriceShown ?? null)
  const ownWas = priceOrNull(was?.brandUnitPrice ?? null)
  const after = {
    lineId,
    keys: plan.keys,
    ...auditCellsOf(cells),
    ...(plan.choices !== undefined ? { choices: plan.choices } : {}),
    ...(plan.shipTo !== undefined ? { shipTo: plan.shipTo === null ? null : plan.shipTo.copy } : {}),
    unitPriceShown: markMoney('price', sent ? shownWas : keep(price, shownWas)),
    brandUnitPrice: markMoney('price', sent && was === null ? null : keep(plan.brandUnitPrice, ownWas)),
    ...(cells.byPerson ? { people: peopleNow } : {}), // how many, never who
    byGrid: true,
    ...(sent ? { afterSend: true } : {}),
  }
  tools.audit({
    action,
    recordType: 'PortalOrderRequest',
    recordId: row.id,
    companyId: row.companyId,
    ...(was
      ? {
          before: {
            lineId,
            ...auditCellsOf(cellsOf(was)),
            ...(was.byPerson ? { people: peopleWas } : {}),
            ...(plan.choices !== undefined ? { choices: was.choices } : {}),
            ...(plan.shipTo !== undefined ? { shipTo: was.shipTo } : {}),
            unitPriceShown: markMoney('price', shownWas),
            brandUnitPrice: markMoney('price', ownWas),
          },
        }
      : {}),
    after: was === null ? { added: lineId, seq, ...after } : after,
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
