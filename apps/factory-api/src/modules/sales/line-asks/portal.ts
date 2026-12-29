import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { inWords, DomainError, ForbiddenError, InvalidStateError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { askAsGridLine, askMoveProblem, askRowWords, gridLineAsAsk, MAX_WAITING_ASKS, newLineVerdict, type LineAskCells, type LineAskRowCode } from '@nexus/factory-domain/sales/line-asks/rules'
import { isUseOn, ownValueFields, OWN_COLUMN_WORDS, type OwnColumnKind } from '@nexus/factory-domain/sales/own-columns/rules'
import { choiceProblems } from '@nexus/factory-domain/sales/portal-ordering/choices'
import { DRAFT_FILE_CATEGORY, type DraftFilePart } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import { gridLineAfter, invalidRowWords, lineShipToOf, repeatedKeys, type LineShipTo } from '@nexus/factory-domain/sales/portal-ordering/grid'
import { lineShapeProblems, type Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { portalFileKindOf, portalUploadWords } from '@nexus/factory-domain/threads/partner/uploads'
import { LINE_ASK_CHANGED_ACTION, LINE_ASK_WITHDRAWN_ACTION, LINE_ASKED_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import type { CommandTools } from '../../../core/command'
import { completeUpload, requestUpload } from '../../../platform/files/files'
import { assertOutsideUploadsOpen } from '../../../platform/files/multipart/outside'
import { normaliseContentType } from '../../../platform/files/rules'
import type { FilesRuntime } from '../../../platform/files/service'
import { appClock, commandOn } from '../../../platform/portal/tasks/clock'
import { partnerUploader } from '../../../platform/threads/partner/service'
import { dayOrNull, readCutoffs } from '../change-requests/store'
import { COLUMN_SELECT, readRecordUses } from '../own-columns/store'
import { factsOf, readCatalogue, type CustomerCatalogue } from '../portal-ordering/catalogue'
import { checkCustomLine, choicesData, madeToMeasureOf, type MadeToMeasure } from '../portal-ordering/people'
import type { GridRowBody } from '../portal-ordering/rows'
import { lineAskFor } from '../../brand-privacy/mask' // N22 (session 6)
import { orderPrivacy } from '../../brand-privacy/portal' // N22
import { partnerOrder, portalReader, type PortalReader } from '../portal-orders/access'
import type { PortalOrderRow } from '../portal-orders/store'
import { askFilesOf } from './files'
import { answerOf, NothingWritten } from './nothing-written'
import { ASK_FILE_COLUMNS, ASK_FILE_RECORD, ASK_FILES_MAX, askFileView, askView, cellsOfAsk, ownValuesOf, readAsk, readAskFiles, readAskNames, readAsks, type AskRow, type OwnValues } from './store'
import { companyDay } from '../../../core/zones'
import { portalDay } from '../../../platform/portal/clock'

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan 2026-12-17 O1, N10, D9): the customer's side of the new lines after Confirm.
 *
 *   read      GET  /portal/sales-orders/:orderId/line-asks                     portal.salesOrders.view (the Designer reads too)
 *   rows      PUT  /portal/sales-orders/:orderId/line-asks/rows                portal.salesOrders.ask: many rows in ONE write, a verdict per
 *                                                                               row (the good rows are asked). A row with `askId`, or with
 *                                                                               the key of an ask of this order, changes it while it waits
 *   withdraw  POST /portal/sales-orders/:orderId/line-asks/:askId/withdraw     portal.salesOrders.ask: ASKED → WITHDRAWN, at the version read
 *   again     POST /portal/sales-orders/:orderId/line-asks/:askId/again        portal.salesOrders.ask: a NEW ask with the cells of a refused or
 *                                                                               withdrawn one (its files come with it)
 *   files     POST /portal/sales-orders/:orderId/line-asks/:askId/files        the two steps of a draft's files (portal.upload too), while it
 *             POST …/files/:fileId/complete                                     waits; a sheet is MEASUREMENTS, a logo ARTWORK, as on a draft
 *
 * The rows are the grid's own (portal-ordering/grid: one row = one product in ONE size) and each is checked by the draft's checks (its
 * catalogue, the custom line's, the choices'); nothing is required of a row but a value. No price in a body or an answer. Every write runs
 * in the customer's own scope (row-level security: its party's orders only; another customer's is "Order not found."); a preview of the
 * portal reads only. The office is told once per write (order_line_ask.asked, `added`).
 */


export interface AskRowBody extends Omit<GridRowBody, 'lineId' | 'lineSize' | 'brandUnitPrice'> {
  /** The ask this row changes (absent: a new row, or the ask of its key). */
  readonly askId?: string | undefined
  /** The ask's version as read (absent: laid over what it is now). */
  readonly version?: number | undefined
}

export type AskRowVerdict =
  | { readonly key: string; readonly ok: true; readonly askId: string }
  | { readonly key: string; readonly ok: false; readonly askId: string | null; readonly code: LineAskRowCode; readonly words: Words; readonly issues: Issue[] }

interface AskPlan {
  readonly index: number
  readonly key: string
  readonly row: AskRow | null
  readonly cells: LineAskCells
  readonly choices: AskRowBody['choices']
  readonly shipTo: { readonly copy: LineShipTo; readonly addressId: string | null } | null | undefined
  readonly ownValues: OwnValues | undefined
}

const refusal = (key: string, askId: string | null, code: LineAskRowCode, issues: Issue[] = [], size?: string): AskRowVerdict => ({ key, askId, ok: false, code, words: askRowWords(code, size), issues })
/**
 * FR-2 (R1 PR-25 b): an INVALID ask row's words name its first issue (the product, its colour, its garment type; else the server's words),
 * as the order grid's rows do (../portal-ordering/rows.ts refusedInvalid) — never only "not valid".
 */
const refusedInvalid = (key: string, askId: string | null, issues: Issue[]): AskRowVerdict => ({ key, askId, ok: false, code: 'INVALID', words: invalidRowWords(issues[0], 'portal'), issues })

interface AskPlace {
  readonly reader: PortalReader
  readonly order: PortalOrderRow
  readonly locale: 'it' | 'en'
}

async function ownOrder(app: FastifyInstance, request: FastifyRequest, orderId: string): Promise<AskPlace> {
  const reader = portalReader(app, request)
  return { reader, order: await partnerOrder(request, reader, orderId), locale: partnerLocaleOf(reader.session.person.locale) }
}

/** The order as the person may ask on it now: theirs, not a preview; `askable`: it still takes a new line (its state, the cut-off). */
async function askPlace(app: FastifyInstance, request: FastifyRequest, orderId: string): Promise<AskPlace> {
  const place = await ownOrder(app, request, orderId)
  if (place.reader.session.preview) throw new ForbiddenError('A preview reads only.', 'Questa è solo un’anteprima: qui non si cambia niente.')
  return place
}
async function verdictOf(place: AskPlace, now: Date) {
  const { cutoffs, today } = await place.reader.inTenant(async (db) => ({ ...(await readCutoffs(db, place.reader.session.tenantId, place.order.companyId)), today: await companyDay(db, place.order.companyId, now) }))
  return newLineVerdict({ status: place.order.status, promiseDate: dayOrNull(place.order.promiseDate) }, cutoffs, today)
}
async function assertTakesLines(place: AskPlace, now: Date): Promise<void> {
  const verdict = await verdictOf(place, now)
  if (!verdict.possible) throw new DomainError('invalid_state', verdict.words![place.locale], [{ path: 'body/NOT_ASKABLE', message: verdict.words![place.locale] }])
}
const moveRefused = (place: AskPlace, row: AskRow, move: 'WITHDRAW' | 'ASK_AGAIN' | 'CHANGE'): void => {
  const words = askMoveProblem(row.status, move)
  if (words) throw new InvalidStateError(words[place.locale])
}

// ---- read --------------------------------------------------------------------------------------------------------------------

async function listOf(request: FastifyRequest, place: AskPlace, now: Date) {
  const asks = await request.withClient((client) => readAsks(client, place.order.id))
  const { reader } = place
  const files = await askFilesOf({ door: 'portal', preview: reader.session.preview, actor: reader.actor, seesPrices: reader.seesPrices, scoped: (work) => request.withClient(work), inTenant: (work) => reader.inTenant(work) }, place.order, asks)
  const names = await place.reader.inTenant((db) => readAskNames(db, asks, place.locale))
  const all = new Map(asks.map((ask) => [ask.id, ask]))
  const verdict = await verdictOf(place, now)
  const { sees } = await orderPrivacy(request, reader, { salesOrderId: place.order.id }) // N22 (session 6)
  return {
    asOf: toUtcIso(now),
    orderId: place.order.id,
    /** Whether the order takes a new line now, and why not. */
    newLines: verdict,
    asks: asks.map((ask) => ({ ...lineAskFor(askView(ask, { all, names, ...files, seesSheets: true }), sees), mine: ask.createdById === place.reader.session.userId })),
  }
}

export const portalAsks = async (app: FastifyInstance, request: FastifyRequest, orderId: string) => listOf(request, await ownOrder(app, request, orderId), appClock(app).now())

// ---- the batch of rows ---------------------------------------------------------------------------------------------------------

const ADDRESS_SELECT = { id: true, name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, contactName: true, phone: true } as const satisfies Prisma.PartyAddressSelect

export interface WriteFacts {
  readonly byId: ReadonlyMap<string, AskRow>
  readonly byKey: ReadonlyMap<string, AskRow>
  readonly catalogue: CustomerCatalogue
  readonly mtm: MadeToMeasure
  readonly addresses: ReadonlyMap<string, Prisma.PartyAddressGetPayload<{ select: typeof ADDRESS_SELECT }>>
  readonly columns: ReadonlyMap<string, Prisma.PartyLineColumnGetPayload<{ select: typeof COLUMN_SELECT }>>
}

async function writeFactsOf(app: FastifyInstance, request: FastifyRequest, place: AskPlace, rows: readonly AskRowBody[]): Promise<WriteFacts> {
  const { order, reader } = place
  const asks = await request.withClient((client) => readAsks(client, order.id))
  const styleIds = [...new Set([...asks.filter((ask) => ask.status === 'ASKED').map((ask) => ask.styleId), ...rows.map((asked) => asked.styleId)].filter((id): id is string => typeof id === 'string'))]
  const day = await portalDay(request, appClock(app).now())
  const { catalogue, mtm } = await reader.inTenant(async (db) => ({ catalogue: await readCatalogue(db, { companyId: order.companyId, partyId: order.partyId, day, styleIds }), mtm: await madeToMeasureOf(db, order.companyId, order.partyId) }))
  const addressIds = [...new Set(rows.map((asked) => asked.shipToAddressId).filter((id): id is string => typeof id === 'string'))]
  const addresses = addressIds.length === 0 ? [] : await request.withClient((client) => client.partyAddress.findMany({ where: { id: { in: addressIds }, partyId: order.partyId, status: 'ACTIVE', kinds: { has: 'SHIP_TO' } }, select: ADDRESS_SELECT }))
  const columnIds = [...new Set(rows.flatMap((asked) => (asked.ownValues ?? []).map((value) => value.columnId)))]
  const columns = columnIds.length === 0 ? [] : await request.withClient((client) => client.partyLineColumn.findMany({ where: { id: { in: columnIds }, partyId: order.partyId, closedAt: null }, select: COLUMN_SELECT }))
  const on = columnIds.length === 0 ? new Set<string>() : new Set((await request.withClient((client) => readRecordUses(client, { orderId: order.id }))).filter((use) => isUseOn(use.seq)).map((use) => use.columnId))
  return {
    byId: new Map(asks.map((ask) => [ask.id, ask])),
    byKey: new Map(asks.filter((ask) => ask.clientKey !== null).map((ask) => [ask.clientKey!, ask])),
    catalogue,
    mtm,
    addresses: new Map(addresses.map((address) => [address.id, address])),
    columns: new Map(columns.filter((column) => on.has(column.id)).map((column) => [column.id, column])),
  }
}

/**
 * One row checked over its ask (or a new one): what it writes, or its verdict. Pure of writes. The product it names is checked by the
 * draft's own rule (people.ts checkCustomLine): the customer's catalogue, or a design of its own the catalogue does not offer yet.
 */
export function planRow(facts: WriteFacts, asked: AskRowBody, index: number, locale: 'it' | 'en'): AskPlan | AskRowVerdict {
  const at = `body/rows/${index}`
  const row = asked.askId !== undefined ? (facts.byId.get(asked.askId) ?? null) : (facts.byKey.get(asked.key) ?? null)
  if (asked.askId !== undefined && !row) return refusal(asked.key, asked.askId, 'LINE_NOT_FOUND')
  if (row && row.status !== 'ASKED') return refusal(asked.key, row.id, 'ASK_ANSWERED')
  if (row && asked.version !== undefined && asked.version !== row.version) return refusal(asked.key, row.id, 'CHANGED_MEANWHILE')
  const askId = row?.id ?? null
  const now = row ? askAsGridLine(cellsOfAsk(row)) : null
  const laid = gridLineAfter(now, asked, (styleId, colourwayId) => {
    const colour = factsOf(facts.catalogue, styleId, colourwayId)
    return colour && colour.sold && colour.colourwayActive ? colour.offered : []
  })
  if (!laid.ok) return refusal(asked.key, askId, laid.refusal, [], laid.size)
  const line = laid.line
  if (line.kind === 'MADE_TO_MEASURE' && now?.kind !== 'MADE_TO_MEASURE' && !facts.mtm.open) return refusal(asked.key, askId, 'MTM_CLOSED')
  if ((laid.people ?? 1) > 1) return refusal(asked.key, askId, 'MTM_ONE_PERSON') // made to measure: one ask is one person (never 3 read as 1)

  // The draft's own checks: the catalogue's shape for a catalogue row, the custom line's for the others (only what the row changes is held
  // against today's catalogue), the choices' always.
  const issues: Issue[] = []
  if (asked.choices && asked.choices.length > 0) issues.push(...choiceProblems(asked.choices, `${at}/choices`))
  if (line.kind === 'CATALOGUE') {
    for (const message of lineShapeProblems({ styleId: line.styleId ?? '', colourwayId: line.colourwayId ?? '', sizes: line.sizes, note: line.note })) if (!laid.kept || message.includes('note')) issues.push({ path: message.includes('note') ? `${at}/note` : `${at}/size`, message })
  } else {
    const productChanged = now === null || line.styleId !== now.styleId || line.colourwayId !== now.colourwayId
    const garmentChanged = now === null || line.garmentType !== now.garmentType
    issues.push(...checkCustomLine({ ...line, kind: line.kind }, facts.catalogue, facts.mtm, at).filter((issue) => (productChanged || !/\/(styleId|colourwayId)$/.test(issue.path)) && (garmentChanged || !issue.path.endsWith('/garmentType'))))
  }

  let shipTo: AskPlan['shipTo']
  if (asked.shipToAddressId !== undefined && asked.shipToAddressId !== null) {
    if (asked.shipTo !== undefined && asked.shipTo !== null) issues.push({ path: `${at}/shipTo`, ...inWords('Pick an address or type one, not both.', 'Scegliete un indirizzo oppure scrivetene uno: non tutti e due.') })
    const address = facts.addresses.get(asked.shipToAddressId)
    if (!address) return refusal(asked.key, askId, 'ADDRESS_NOT_FOUND', [{ path: `${at}/shipToAddressId`, ...inWords('Choose one of your active delivery addresses.', 'Scegliete uno dei vostri indirizzi di consegna in uso.') }])
    shipTo = { copy: lineShipToOf(address), addressId: address.id }
  } else if (asked.shipTo !== undefined && asked.shipTo !== null) shipTo = { copy: lineShipToOf(asked.shipTo), addressId: null }
  else if (asked.shipTo === null || asked.shipToAddressId === null) shipTo = null

  let ownValues: Record<string, string | number | boolean> | undefined
  for (const [at2, value] of (asked.ownValues ?? []).entries()) {
    const column = facts.columns.get(value.columnId)
    if (!column) return refusal(asked.key, askId, 'COLUMN_NOT_FOUND', [{ path: `${at}/ownValues/${at2}/columnId`, ...inWords(OWN_COLUMN_WORDS.NOT_USED.en, OWN_COLUMN_WORDS.NOT_USED.it) }])
    const parsed = ownValueFields(column.kind as OwnColumnKind, column.choices, value.value)
    if (!parsed.ok) issues.push({ path: `${at}/ownValues/${at2}/value`, message: parsed.words[locale] })
    ownValues ??= { ...ownValuesOf(row?.ownValues) }
    if (value.value === null || value.value === '') delete ownValues[column.id]
    else ownValues[column.id] = value.value
  }
  if (issues.length > 0) return refusedInvalid(asked.key, askId, issues)
  const cells = gridLineAsAsk(line)
  if (row === null && isEmptyAsk(cells, asked, shipTo, ownValues)) return refusal(asked.key, null, 'NOTHING_ASKED')
  return { index, key: asked.key, row, cells, choices: asked.choices, shipTo, ownValues }
}

/** A new row with no value at all is never asked (the grid's own rule: any cell is a value). */
const isEmptyAsk = (cells: LineAskCells, asked: AskRowBody, shipTo: AskPlan['shipTo'], ownValues: OwnValues | undefined): boolean =>
  cells.kind === 'DESCRIBED' &&
  [cells.styleId, cells.description, cells.garmentType, cells.colourText, cells.size, cells.quantity, cells.note].every((value) => value === null) &&
  !(asked.choices && asked.choices.length > 0) &&
  !shipTo &&
  !(ownValues && Object.keys(ownValues).length > 0)

/** The words of an ask as its history row keeps them (values only: what was asked, never a price). */
const auditOf = (cells: LineAskCells, more: { readonly choices?: unknown; readonly shipTo?: unknown; readonly ownValues?: unknown }) => ({ ...cells, choices: more.choices ?? null, shipTo: more.shipTo ?? null, ownValues: more.ownValues ?? {} })

/** One order's asks written one write after the other (the row keys and the count are read under it). */
const lockOrderAsks = (tools: CommandTools, orderId: string) => tools.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`factory.order-line-ask|${orderId}`}::text))`

export async function saveAskRows(app: FastifyInstance, request: FastifyRequest, orderId: string, body: { readonly rows: readonly AskRowBody[] }, idempotencyKey?: string) {
  const place = await askPlace(app, request, orderId)
  await assertTakesLines(place, appClock(app).now())
  const { order } = place
  const facts = await writeFactsOf(app, request, place, body.rows)
  const twice = new Set(repeatedKeys(body.rows.map((asked) => asked.key)))
  const seen = new Set<string>()
  const planned = body.rows.map((asked, index): AskPlan | AskRowVerdict => {
    if (twice.has(asked.key)) return refusal(asked.key, asked.askId ?? null, 'KEY_REPEATED')
    const plan = planRow(facts, asked, index, place.locale)
    if ('ok' in plan || plan.row === null) return plan
    if (seen.has(plan.row.id)) return refusal(asked.key, plan.row.id, 'KEY_REPEATED') // one ask by its id and by its key in one write
    seen.add(plan.row.id)
    return plan
  })
  // The rows refused already still go through the command: the same request sent again answers from its receipt, never from today's checks.
  const verdicts = await answerOf(() => commandOn(app, request, { name: 'portal.askOrderLines', idempotencyKey, input: { orderId, rows: body.rows } }, async (tools) => {
    const { tx } = tools
    await lockOrderAsks(tools, order.id)
    const waiting = await tx.orderLineAsk.findMany({ where: { orderId: order.id }, select: { id: true, clientKey: true, status: true } })
    const idOfKey = new Map(waiting.filter((ask) => ask.clientKey !== null).map((ask) => [ask.clientKey!, ask.id]))
    let room = MAX_WAITING_ASKS - waiting.filter((ask) => ask.status === 'ASKED').length
    const added: string[] = []
    const changed: string[] = []
    const out: AskRowVerdict[] = []
    for (const plan of planned) {
      if ('ok' in plan) {
        out.push(plan)
        continue
      }
      const same = plan.row === null ? idOfKey.get(plan.key) : undefined
      if (same !== undefined) {
        out.push({ key: plan.key, ok: true, askId: same }) // the same row asked by another tab meanwhile: one ask
        continue
      }
      if (plan.row === null) {
        if (room <= 0) {
          out.push(refusal(plan.key, null, 'LINES_FULL'))
          continue
        }
        room -= 1
        const id = await createAsk(tools, place, plan)
        added.push(id)
        out.push({ key: plan.key, ok: true, askId: id })
        continue
      }
      const written = await changeAsk(tools, place, plan, plan.row)
      if (written) changed.push(plan.row.id)
      out.push(written ? { key: plan.key, ok: true, askId: plan.row.id } : refusal(plan.key, plan.row.id, 'CHANGED_MEANWHILE'))
    }
    for (const [askIds, isNew] of [[added, true], [changed, false]] as const) {
      if (askIds.length > 0) tools.emit({ type: 'order_line_ask.asked', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, partyId: order.partyId, askIds, added: isNew } })
    }
    if (added.length + changed.length === 0) throw new NothingWritten(out)
    return out
  }))
  return { ...(await listOf(request, place, appClock(app).now())), rows: verdicts }
}

async function createAsk(tools: CommandTools, place: AskPlace, plan: Pick<AskPlan, 'cells' | 'choices' | 'shipTo' | 'ownValues'> & { readonly key: string | null }, again: AskRow | null = null): Promise<string> {
  const { tx, now } = tools
  const { order, reader } = place
  const id = newId()
  const own = plan.ownValues && Object.keys(plan.ownValues).length > 0 ? plan.ownValues : null
  await tx.orderLineAsk.create({
    data: {
      id,
      companyId: order.companyId,
      partyId: order.partyId,
      orderId: order.id,
      clientKey: plan.key,
      status: 'ASKED',
      ...plan.cells,
      ...choicesData(plan.choices),
      ...(own ? { ownValues: own as Prisma.InputJsonValue } : {}),
      ...(plan.shipTo ? { shipTo: plan.shipTo.copy as unknown as Prisma.InputJsonValue, shipToAddressId: plan.shipTo.addressId } : {}),
      againOfId: again?.id ?? null,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdById: reader.session.userId,
    },
    select: { id: true },
  })
  tools.audit({ action: LINE_ASKED_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { askId: id, ...(again ? { againOfId: again.id } : {}), ...auditOf(plan.cells, { choices: plan.choices, shipTo: plan.shipTo?.copy, ownValues: own }), byPartner: true } })
  return id
}

/** The ask changed at the version read while it still waits; false: answered, withdrawn or changed meanwhile (nothing written). */
async function changeAsk(tools: CommandTools, place: AskPlace, plan: AskPlan, row: AskRow): Promise<boolean> {
  const { tx } = tools
  const own = plan.ownValues === undefined ? undefined : Object.keys(plan.ownValues).length > 0 ? plan.ownValues : null
  const { count } = await tx.orderLineAsk.updateMany({
    where: { id: row.id, orderId: place.order.id, status: 'ASKED', version: row.version },
    data: {
      ...plan.cells,
      ...choicesData(plan.choices),
      ...(own ? { ownValues: own as Prisma.InputJsonValue } : {}),
      ...(plan.shipTo ? { shipTo: plan.shipTo.copy as unknown as Prisma.InputJsonValue, shipToAddressId: plan.shipTo.addressId } : {}),
      version: { increment: 1 },
      updatedAt: tools.now,
    },
  })
  if (count === 0) return false
  // A JSON cell is cleared in SQL (factory-db exports Prisma's types, not its runtime DbNull), in the same version.
  if (plan.choices !== undefined && (plan.choices === null || plan.choices.length === 0) && row.choices !== null) await tx.$executeRaw`UPDATE "OrderLineAsk" SET "choices" = NULL WHERE "id" = ${row.id}::uuid`
  if (own === null && row.ownValues !== null) await tx.$executeRaw`UPDATE "OrderLineAsk" SET "ownValues" = NULL WHERE "id" = ${row.id}::uuid`
  if (plan.shipTo === null && row.shipTo !== null) await tx.$executeRaw`UPDATE "OrderLineAsk" SET "shipTo" = NULL, "shipToAddressId" = NULL WHERE "id" = ${row.id}::uuid`
  tools.audit({
    action: LINE_ASK_CHANGED_ACTION,
    recordType: 'SalesOrder',
    recordId: place.order.id,
    companyId: place.order.companyId,
    before: { askId: row.id, ...auditOf(cellsOfAsk(row), { choices: row.choices, shipTo: row.shipTo, ownValues: row.ownValues }) },
    after: { askId: row.id, ...auditOf(plan.cells, { choices: plan.choices === undefined ? row.choices : plan.choices, shipTo: plan.shipTo === undefined ? row.shipTo : plan.shipTo?.copy, ownValues: own === undefined ? row.ownValues : own }), byPartner: true },
  })
  return true
}

// ---- withdraw, ask again --------------------------------------------------------------------------------------------------------

/** One ask of the order, its row held for the move (the office's answer and the customer's withdrawal wait for each other). */
async function lockedAsk(tools: CommandTools, orderId: string, askId: string): Promise<AskRow> {
  if (isUuid(askId)) await tools.tx.$queryRaw`SELECT a.id FROM "OrderLineAsk" a WHERE a.id = ${askId}::uuid FOR UPDATE`
  return readAsk(tools.tx, orderId, askId)
}

export async function withdrawAsk(app: FastifyInstance, request: FastifyRequest, orderId: string, askId: string, version: number, idempotencyKey?: string) {
  const place = await askPlace(app, request, orderId)
  const { order } = place
  await commandOn(app, request, { name: 'portal.withdrawOrderLineAsk', idempotencyKey, input: { orderId, askId, version } }, async (tools) => {
    const row = await lockedAsk(tools, order.id, askId)
    moveRefused(place, row, 'WITHDRAW')
    if (row.version !== version) throw new DomainError('conflict', askRowWords('CHANGED_MEANWHILE')[place.locale], [{ path: 'body/version', ...inWords(`The current version is ${row.version}.`, 'Questa riga è cambiata nel frattempo: rileggetela.') }])
    await tools.tx.orderLineAsk.update({ where: { id: row.id }, data: { status: 'WITHDRAWN', withdrawnAt: tools.now, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: LINE_ASK_WITHDRAWN_ACTION, recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { askId: row.id, status: row.status }, after: { askId: row.id, status: 'WITHDRAWN', ...cellsOfAsk(row), byPartner: true } })
    tools.emit({ type: 'order_line_ask.withdrawn', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, partyId: order.partyId, askIds: [row.id] } })
    return null
  })
  return listOf(request, place, appClock(app).now())
}

export async function askAgain(app: FastifyInstance, request: FastifyRequest, orderId: string, askId: string, idempotencyKey?: string) {
  const place = await askPlace(app, request, orderId)
  await assertTakesLines(place, appClock(app).now())
  const { order } = place
  const result = await answerOf(() => commandOn(app, request, { name: 'portal.askOrderLineAgain', idempotencyKey, input: { orderId, askId } }, async (tools) => {
    await lockOrderAsks(tools, order.id)
    const row = await readAsk(tools.tx, order.id, askId)
    moveRefused(place, row, 'ASK_AGAIN')
    const already = await tools.tx.orderLineAsk.findFirst({ where: { orderId: order.id, againOfId: row.id }, select: { id: true } })
    if (already) throw new NothingWritten({ askId: already.id }) // asked again already (a second click): that one
    const shipTo = row.shipTo === null ? undefined : { copy: row.shipTo as unknown as LineShipTo, addressId: row.shipToAddressId }
    const id = await createAsk(tools, place, { key: null, cells: cellsOfAsk(row), choices: (row.choices ?? undefined) as AskRowBody['choices'], shipTo, ownValues: ownValuesOf(row.ownValues) }, row)
    tools.emit({ type: 'order_line_ask.asked', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, partyId: order.partyId, askIds: [id], added: true } })
    return { askId: id }
  }))
  return { ...(await listOf(request, place, appClock(app).now())), askId: result.askId }
}

// ---- its files ------------------------------------------------------------------------------------------------------------------

export interface AskFileBody {
  readonly part: DraftFilePart
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
}

/** A waiting ask of the customer's own order it may add a file to (portal.upload), and the files module's caller over its party only. */
async function filePlace(app: FastifyInstance, request: FastifyRequest, orderId: string, askId: string, completing = false) {
  const place = await askPlace(app, request, orderId)
  const { order, reader, locale } = place
  if (!can(reader.actor, PORTAL_UPLOAD, { companyId: order.companyId, partyId: order.partyId })) {
    const words = portalUploadWords('NO_UPLOAD', locale)
    throw new DomainError('forbidden', words, [{ path: 'refusal/NO_UPLOAD', message: words }])
  }
  const ask = await request.withClient((client) => readAsk(client, order.id, askId))
  // An upload that was on its way when the factory confirmed the line still arrives: its file went with the line (completeAskFile).
  if (!(completing && ask.status === 'CONFIRMED')) moveRefused(place, ask, 'CHANGE')
  return { ...place, ask, uploader: partnerUploader(request, reader.session.tenantId, order.companyId, order.partyId) }
}

const FULL_WORDS = { it: `Questa riga ha già ${ASK_FILES_MAX} file: scriveteci nei messaggi per il resto.`, en: `This line already holds ${ASK_FILES_MAX} files: write to us in the messages for the rest.` } as const

export async function announceAskFile(files: FilesRuntime, app: FastifyInstance, request: FastifyRequest, orderId: string, askId: string, body: AskFileBody, idempotencyKey?: string) {
  await assertOutsideUploadsOpen(request)
  const { order, ask, uploader, locale } = await filePlace(app, request, orderId, askId)
  if ((await uploader.withClient((client) => readAskFiles(client, [ask.id]))).length >= ASK_FILES_MAX) throw new DomainError('conflict', FULL_WORDS[locale], [{ path: 'refusal/TOO_MANY_FILES', message: FULL_WORDS[locale] }])
  const contentType = normaliseContentType(body.contentType)
  const category = DRAFT_FILE_CATEGORY[body.part]
  const answer = await requestUpload(
    files,
    uploader,
    {
      companyId: order.companyId,
      recordType: ASK_FILE_RECORD,
      recordId: ask.id,
      kind: portalFileKindOf(contentType),
      originalName: body.originalName,
      contentType,
      sizeBytes: body.sizeBytes,
      sha256: body.sha256,
      visibility: ['OFFICE', 'PARTNER'],
      partyId: order.partyId,
      ...(category === 'MEASUREMENTS' ? { measurementSheet: true } : category === 'ARTWORK' ? { category } : {}),
    },
    idempotencyKey,
  )
  const file = await uploader.withClient((client) => client.storedFile.findUniqueOrThrow({ where: { id: answer.file.id }, select: ASK_FILE_COLUMNS }))
  return { file: askFileView(file), upload: answer.upload }
}

export async function completeAskFile(files: FilesRuntime, app: FastifyInstance, request: FastifyRequest, orderId: string, askId: string, fileId: string, idempotencyKey?: string) {
  const { order, ask, uploader } = await filePlace(app, request, orderId, askId, true)
  const where = { id: fileId, partyId: order.partyId, ...(ask.salesOrderLineId === null ? { recordType: ASK_FILE_RECORD, recordId: ask.id } : { recordType: 'SalesOrderLine', recordId: ask.salesOrderLineId }) }
  if (!isUuid(fileId) || !(await uploader.withClient((client) => client.storedFile.findFirst({ where, select: { id: true } })))) throw new NotFoundError('File not found.', 'Il file non si trova.')
  await completeUpload(files, uploader, fileId, idempotencyKey)
  // The order's own "added a file" row (session 3 reads the adder of a file from it: the customer's own files).
  await commandOn(app, request, { name: 'portalOrders.addFile', idempotencyKey: idempotencyKey ? `${idempotencyKey}:order` : undefined, input: { orderId: order.id, fileId, askId: ask.id } }, async ({ audit }) => {
    audit({ action: 'portalOrders.addFile', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { fileId, lineId: ask.salesOrderLineId, askId: ask.id, byPartner: true } })
    return null
  })
  return { file: askFileView(await uploader.withClient((client) => client.storedFile.findUniqueOrThrow({ where: { id: fileId }, select: ASK_FILE_COLUMNS }))) }
}
