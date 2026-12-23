import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { finalAtOf, undoSecondsOf } from '@nexus/factory-domain/approvals-out/hold'
import { PORTAL_COLLEAGUES_MANAGE } from '@nexus/factory-domain/auth/partners/permissions'
import { newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { AGREED_WORDS, isAgreedYear, nextStepFrom, portalAgreedSheet, priceText, wishProblem, yearOf, type AgreedWordKey } from '@nexus/factory-domain/pricing/agreed'
import type { AgreedRef, AgreedSheetView, AskBackBody, AskBody, AskRowBody, AskStepBody, PortalAgreedQuery, PortalAgreedView, YesBody, YesUndoBody } from '@nexus/factory-domain/pricing/contracts'
import { PORTAL_SALES_ORDERS_ASK } from '@nexus/factory-domain/sales/change-requests/permissions'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { PORTAL_AGREED_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal' // N33 F1
import type { Ask } from '@nexus/factory-domain/views/filters/spec'
import type { CommandTools } from '../../core/command'
import { NothingChanged } from '../../core/nothing-changed'
import type { FilterChoice } from '../../platform/list-filters/source'
import { asksOf } from '../../platform/list-filters/where' // N33
import { asPerson } from '../../platform/portal/tasks/as-person'
import { appClock, commandOn } from '../../platform/portal/tasks/clock'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import { namedByCustomer } from '../sales/portal-ordering/catalogue'
import { portalReader, type PortalReader } from '../sales/portal-orders/access'
import { ensureSteps, isChoiceOf, readSheet, refKey, rowRefsOf, sheetPartiesOf, sheetYearsOf, stepsOf, type SheetParty } from './sheet'

/**
 * owr-s4-2 step 2.2 — ORDERS › AGREED PRICES, the customer's portal (§ Shape; design § 5e "Customer: asks for a price, says Yes to a new
 * price (one, or all at once), adds a product, adds a step. A customer cannot change a price: it asks."; prototype core.js plYes,
 * plYesAll, plAsk, plBulkAsk, plAddRow, plAddTier).
 *
 *   GET  /portal/pricing/agreed?year=   portal.salesOrders.view (the manifest, the session's party) AND the price grain of the person's
 *                                       role (else 403 "Prices are not part of your access."): the customer's OWN sheet (./sheet.ts;
 *                                       the session's party only — customer B never reads A's) and what this person may do: Yes and
 *                                       Ask need portal.salesOrders.ask + the price grain (lead 68 answer 1: the Buyer, the Admin;
 *                                       Finance and the other roles read only).
 *        &f=                            N33 F1: the filter bar (PORTAL_AGREED_FILTERS, every field behind the price grain): the rows it
 *                                       keeps, their counts and the new row's choices (pricing/agreed `portalAgreedSheet`, the web's rule
 *                                       for an act's answer too). The acts answer the whole sheet.
 *   POST /portal/pricing/agreed/yes     Yes to offers (one, the ticked rows', or all): the yes waits some seconds on the server
 *                                       (`yesHeldUntil`), then the worker makes it AGREED with the person and the time of the press
 *                                       (./held-yes.ts). A cell that is no offer is refused (409 in words), a changed one too.
 *   POST /portal/pricing/agreed/yes/undo   Undo while it waits: the price is an offer again, and the factory heard nothing.
 *   POST /portal/pricing/agreed/asks/take-back   an ask nobody answered is withdrawn.
 *   POST /portal/pricing/agreed/asks    an Ask on cells, with a wish or none; a cell with an open ask already is skipped. No price
 *                                       changes before the factory answers.
 *   POST /portal/pricing/agreed/rows    "Ask the factory for a price": an ask on each step of a product + leather not in the list
 *                                       yet (409 when it is); a year the factory has not started: ONE ask for every quantity.
 *   POST /portal/pricing/agreed/steps   "Quantity step" (owr-s4-9, walk 17; core.js plAddTier): a new step after the last one (+50,
 *                                       +100 from 101 pieces on; a year never started stores its three first steps first) AND an
 *                                       OPEN ask with no wish on every row of the year at it, in ONE command: each new cell reads
 *                                       "asked" on both doors. The step names no person (the portal writes no createdById; the audit
 *                                       row names who). The step the screen drew (`fromQty`) that is not the next one any more (a
 *                                       second press), or the same quantity stored just now, is refused 409 in words.
 *
 * The customer never sets a price: there is no portal write of a price (the money wall test says so). Every Yes is audited (a price
 * agreement: who, when, the cell, the price), every ask and every step; ONE event `agreed_price.changed` per act (ids only; the office
 * re-reads).
 * The writes run in the partner scope (row-level security by party: another customer's row is as unknown as a wrong id); the sheet
 * and the product checks are read in the tenant's scope as the person, for the session's party only.
 */

interface PortalScope {
  readonly reader: PortalReader
  readonly party: SheetParty
  readonly companyId: string
  readonly locale: 'it' | 'en'
  readonly today: BusinessDate
}

const words = (key: AgreedWordKey, locale: 'it' | 'en'): string => AGREED_WORDS[key][locale]

/** The session's customer with the price grain (else 403 in words). */
async function portalScope(app: FastifyInstance, request: FastifyRequest): Promise<PortalScope> {
  const reader = portalReader(app, request)
  const locale: 'it' | 'en' = partnerLocaleOf(reader.session.person.locale)
  if (!reader.seesPrices) throw new ForbiddenError(words('forbiddenPortal', locale))
  const partyId = reader.session.partyId
  const [party] = await reader.inTenant((client) => sheetPartiesOf(client, [partyId]))
  if (!party) throw new NotFoundError('Not found.')
  return { reader, party, companyId: reader.session.company.id, locale, today: businessDate(appClock(app).now()) }
}

/** May this person say Yes and ask (portal.salesOrders.ask over its company and party, with the price grain checked above). */
const mayAct = (scope: PortalScope): boolean => can(scope.reader.actor, PORTAL_SALES_ORDERS_ASK, { companyId: scope.companyId, partyId: scope.party.id })

function assertMayAct(scope: PortalScope): void {
  if (!mayAct(scope)) throw new ForbiddenError(words('readsOnlyPortal', scope.locale))
}

const todayYear = (app: FastifyInstance): number => yearOf(businessDate(appClock(app).now()))

function assertYear(year: number): void {
  if (!isAgreedYear(year)) throw new ValidationError('A year from 2000 to 2999.', [{ path: 'body/year', message: 'A year from 2000 to 2999.' }])
}

/** The products this customer may name, today: what it is offered, and its own label's. */
const namedBy = (scope: PortalScope, client: Parameters<typeof namedByCustomer>[0]) => namedByCustomer(client, { companyId: scope.companyId, partyId: scope.party.id, day: scope.today })

const sheetOf = (scope: PortalScope, year: number): Promise<AgreedSheetView> =>
  scope.reader.inTenant(async (client) => {
    const whole = await readSheet(client, { party: scope.party, year, companyId: scope.companyId })
    // The office picks from every product without a label; the customer only from what it may name.
    const named = await namedBy(scope, client)
    const sheet = { ...whole, choices: whole.choices.filter((choice) => named.has(choice.styleId)) }
    // Only the customer reads that a yes waits.
    const held = new Set((await client.agreedPrice.findMany({ where: { partyId: scope.party.id, year, yesHeldUntil: { not: null } }, select: { id: true } })).map((row) => row.id))
    const waits = sheet.rows.reduce((sum, row) => sum + row.cells.filter((cell) => cell.priceId !== null && held.has(cell.priceId)).length, 0)
    // It waits for nobody's yes any more: not counted as new.
    return held.size === 0 ? sheet : { ...sheet, counts: { ...sheet.counts, offers: sheet.counts.offers - waits }, rows: sheet.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => (cell.priceId !== null && held.has(cell.priceId) ? { ...cell, yesWaits: true } : cell)) })) }
  })

/** The year the page shows (the one asked, else the one that holds today) and every year the customer has. */
async function yearsOf(app: FastifyInstance, scope: PortalScope, asked: number | undefined): Promise<{ year: number; years: number[] }> {
  const today = todayYear(app)
  const { yearOf: years, years: all } = await scope.reader.inTenant((client) => sheetYearsOf(client, [scope.party.id], asked, today))
  return { year: years.get(scope.party.id) ?? today, years: all }
}

/** N33 F1: what the portal's Agreed prices bar asks (400: a field the list does not have; 403: a field the person may not use — every one without the price grain). */
export const portalAgreedAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_AGREED_FILTERS, term)

/** GET /portal/pricing/agreed (see the module's head). */
export async function readPortalAgreed(app: FastifyInstance, request: FastifyRequest, query: PortalAgreedQuery): Promise<PortalAgreedView> {
  const scope = await portalScope(app, request)
  if (query.year !== undefined && !isAgreedYear(query.year)) throw new ValidationError('A year from 2000 to 2999.', [{ path: 'querystring/year', message: 'A year from 2000 to 2999.' }])
  const asks = portalAgreedAsks(scope.reader.actor, query.f) // N33 F1: 400 / 403 in words before anything is read
  const { year, years: all } = await yearsOf(app, scope, query.year)
  const may = mayAct(scope)
  return { year, years: all, sheet: portalAgreedSheet(await sheetOf(scope, year), asks), may: { yes: may, ask: may }, waiting: may ? await ownWaiting(app, scope, year) : [] }
}

/** The person's own yeses that wait and whose Undo still stands, press by press (the prices of one press end at one moment). */
async function ownWaiting(app: FastifyInstance, scope: PortalScope, year: number): Promise<PortalAgreedView['waiting']> {
  const now = appClock(app).now()
  const rows = await scope.reader.inTenant((client) =>
    client.agreedPrice.findMany({ where: { partyId: scope.party.id, year, state: 'OFFER', yesHeldById: scope.reader.session.userId, yesHeldUntil: { gt: now } }, select: { styleId: true, materialValueId: true, stepId: true, yesHeldUntil: true }, orderBy: [{ yesHeldUntil: 'asc' }, { id: 'asc' }] }),
  )
  const presses = new Map<number, typeof rows>()
  for (const row of rows) presses.set(row.yesHeldUntil!.getTime(), [...(presses.get(row.yesHeldUntil!.getTime()) ?? []), row])
  return [...presses].flatMap(([finalAt, press]) => {
    const undoSeconds = undoSecondsOf({ state: 'WAITING', finalAt: new Date(finalAt) }, now)
    return undoSeconds === null ? [] : [{ cells: press.map((row) => ({ ref: { styleId: row.styleId, materialValueId: row.materialValueId }, stepId: row.stepId })), undoSeconds }]
  })
}

/** N33 F1: a sheet's values for its bar: each product and leather of its rows once, by the grid's own names (a row without a leather: the bar's NONE). */
export function agreedChoicesOf(sheet: Pick<AgreedSheetView, 'rows'>): { readonly products: FilterChoice[]; readonly materials: FilterChoice[] } {
  const once = (choices: readonly FilterChoice[]): FilterChoice[] => [...new Map(choices.map((choice) => [choice.value, choice])).values()].sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value))
  return {
    products: once(sheet.rows.map((row) => ({ value: row.styleId, label: row.product.name.trim() ? `${row.product.code} · ${row.product.name.trim()}` : row.product.code }))),
    materials: once(sheet.rows.flatMap((row) => (row.materialValueId !== null && row.material !== null ? [{ value: row.materialValueId, label: row.material }] : []))),
  }
}

/**
 * N33 F1 — the choices of the portal's Agreed prices bar: the rows of the session's party's OWN sheet of the year the page shows (the same
 * read as the page: a customer's agreed prices are its own, so no other brand's product is ever a value), with the page's door (the price
 * grain, 403 in words).
 */
export async function portalAgreedChoiceFacts(app: FastifyInstance, request: FastifyRequest): Promise<ReturnType<typeof agreedChoicesOf>> {
  const scope = await portalScope(app, request)
  const { year } = await yearsOf(app, scope, undefined)
  return agreedChoicesOf(await sheetOf(scope, year))
}

/** One portal act on the customer's year: ONE command in the partner scope, the event, the sheet after. */
async function onPortalSheet<Result>(app: FastifyInstance, request: FastifyRequest, spec: { readonly name: `portalPricing.${string}`; readonly year: number; readonly input: unknown; readonly idempotencyKey: string | undefined }, work: (tools: CommandTools, scope: PortalScope) => Promise<Result>): Promise<{ result: Result | null; sheet: AgreedSheetView }> {
  const scope = await portalScope(app, request)
  assertMayAct(scope)
  assertYear(spec.year)
  let result: Result | null = null
  try {
    const outcome = await commandOn(app, request, { name: spec.name, idempotencyKey: spec.idempotencyKey, input: spec.input }, async (tools) => {
      const done = await work(tools, scope)
      tools.emit({ type: 'agreed_price.changed', subject: scope.party.id, companyId: scope.companyId, payload: { partyId: scope.party.id, year: spec.year } })
      return done
    })
    result = outcome.result
  } catch (error) {
    if (!(error instanceof NothingChanged)) throw error
  }
  return { result, sheet: await sheetOf(scope, spec.year) }
}

type Cell = { readonly ref: AgreedRef; readonly stepId: string }
/** Each cell once; one with no leather has no price. */
function eachCell<T extends Cell>(cells: readonly T[]): T[] {
  const seen = new Set<string>()
  return cells.filter((cell) => {
    const at = `${refKey(cell.ref)}|${cell.stepId}`
    if (seen.has(at) || cell.ref.materialValueId === null) return false
    seen.add(at)
    return true
  })
}
const PRICE = { id: true, companyId: true, state: true, version: true, yesHeldUntil: true, yesHeldById: true } as const
/** The partner scope: only the customer's own prices are found (another customer's is as unknown as a wrong id). */
const ownPrice = (request: FastifyRequest, partyId: string, year: number, cell: Cell) => request.withClient((client) => priceOfParty(client, partyId, year, cell))
/** The same inside a command, on its own transaction: always of this party. */
const priceOfParty = (db: Pick<CommandTools['tx'], 'agreedPrice'>, partyId: string, year: number, cell: Cell) =>
  db.agreedPrice.findFirst({ where: { partyId, year, styleId: cell.ref.styleId, materialValueId: cell.ref.materialValueId!, stepId: cell.stepId }, select: PRICE })

/** POST /portal/pricing/agreed/yes (see the module's head). */
export async function sayYes(app: FastifyInstance, request: FastifyRequest, body: YesBody, idempotencyKey?: string): Promise<{ agreed: number; undoSeconds: number | null; sheet: AgreedSheetView }> {
  const scope = await portalScope(app, request)
  assertMayAct(scope)
  assertYear(body.year)
  const { userId, tenantId } = scope.reader.session
  const place = { tenantId, companyId: scope.companyId, partyId: scope.party.id, userId }
  const cells = eachCell(body.cells)
  if (cells.length === 0) return { agreed: 0, undoSeconds: null, sheet: await sheetOf(scope, body.year) }
  // Written by the tenant's system as the person's own act: the partner role may say yes for good, not let one wait.
  const act = asPerson(request, place)
  const { result } = await commandOn(app, act.caller, { name: 'portalPricing.holdYes', idempotencyKey, input: { ...body, userId } }, async (tools) => {
    const finalAt = finalAtOf(tools.now)
    const rowIds: string[] = []
    for (const cell of cells) {
      const price = await priceOfParty(tools.tx, scope.party.id, body.year, cell)
      if (!price) throw new NotFoundError(words('gone', scope.locale))
      if (price.yesHeldUntil !== null) throw new ConflictError(words('yesWaits', scope.locale))
      if (price.version !== cell.version) throw new ConflictError(words('stale', scope.locale))
      if (price.state !== 'OFFER') throw new ConflictError(words('notAnOffer', scope.locale))
      const { count } = await tools.tx.agreedPrice.updateMany({ where: { id: price.id, partyId: scope.party.id, version: price.version, state: 'OFFER', yesHeldUntil: null }, data: { yesHeldUntil: finalAt, yesHeldById: userId, updatedAt: tools.now, version: { increment: 1 } } })
      if (count !== 1) throw new ConflictError(words('stale', scope.locale))
      rowIds.push(price.id)
    }
    // No price and no yes in the history: one that is taken back is nobody's to read.
    tools.audit({ action: 'portalPricing.holdYes', recordType: 'Party', recordId: scope.party.id, companyId: scope.companyId, after: { year: body.year, count: rowIds.length }, as: act.as })
    tools.emit({ type: 'agreed_price.yes_held', subject: scope.party.id, companyId: scope.companyId, payload: { partyId: scope.party.id, year: body.year, heldById: userId, rowIds, finalAt: finalAt.toISOString() } })
    return { agreed: rowIds.length, finalAt: finalAt.toISOString() }
  })
  return { agreed: result.agreed, undoSeconds: undoSecondsOf({ state: 'WAITING', finalAt: new Date(result.finalAt) }, appClock(app).now()), sheet: await sheetOf(scope, body.year) }
}

/** POST /portal/pricing/agreed/yes/undo: the own yes, or for the customer's admin every one; also when the worker is late. */
export async function undoYes(app: FastifyInstance, request: FastifyRequest, body: YesUndoBody, idempotencyKey?: string): Promise<{ sheet: AgreedSheetView }> {
  const scope = await portalScope(app, request)
  assertMayAct(scope)
  assertYear(body.year)
  const { userId, tenantId } = scope.reader.session
  const admin = can(scope.reader.actor, PORTAL_COLLEAGUES_MANAGE, { companyId: scope.companyId, partyId: scope.party.id })
  const found: NonNullable<Awaited<ReturnType<typeof ownPrice>>>[] = []
  for (const cell of eachCell(body.cells)) {
    const price = await ownPrice(request, scope.party.id, body.year, cell)
    if (!price) throw new NotFoundError(words('gone', scope.locale))
    if (price.state !== 'OFFER') throw new ConflictError(words('yesFinal', scope.locale))
    if (price.yesHeldUntil !== null && price.yesHeldById !== userId && !admin) throw new ForbiddenError(words('readsOnlyPortal', scope.locale))
    if (price.yesHeldUntil !== null) found.push(price)
  }
  // Pressed twice, the same: they are offers again.
  if (found.length > 0) {
    const act = asPerson(request, { tenantId, companyId: scope.companyId, partyId: scope.party.id, userId })
    await commandOn(app, act.caller, { name: 'portalPricing.undoYes', idempotencyKey, input: { ...body, userId } }, async (tools) => {
      for (const price of found) {
        const { count } = await tools.tx.agreedPrice.updateMany({ where: { id: price.id, partyId: scope.party.id, version: price.version, state: 'OFFER' }, data: { yesHeldUntil: null, yesHeldById: null, updatedAt: tools.now, version: { increment: 1 } } })
        if (count !== 1) throw new ConflictError(words('yesFinal', scope.locale))
      }
      tools.audit({ action: 'portalPricing.undoYes', recordType: 'Party', recordId: scope.party.id, companyId: scope.companyId, after: { year: body.year, count: found.length }, as: act.as })
      return null
    })
  }
  return { sheet: await sheetOf(scope, body.year) }
}

/** POST /portal/pricing/agreed/asks/take-back (see the module's head): all of them, or none. */
export async function takeAskBack(app: FastifyInstance, request: FastifyRequest, body: AskBackBody, idempotencyKey?: string): Promise<{ sheet: AgreedSheetView }> {
  const { sheet } = await onPortalSheet(app, request, { name: 'portalPricing.takeAskBack', year: body.year, input: body, idempotencyKey }, async (tools, scope) => {
    let back = 0
    for (const askId of new Set(body.askIds)) {
      const ask = await tools.tx.agreedPriceAsk.findFirst({ where: { id: askId, partyId: scope.party.id, year: body.year }, select: { id: true, state: true, version: true } })
      if (!ask) throw new NotFoundError(words('gone', scope.locale))
      if (ask.state === 'WITHDRAWN') continue
      const { count } = await tools.tx.agreedPriceAsk.updateMany({ where: { id: ask.id, version: ask.version, state: 'OPEN' }, data: { state: 'WITHDRAWN', updatedAt: tools.now, version: { increment: 1 } } })
      if (count !== 1) throw new ConflictError(words('askGone', scope.locale))
      tools.audit({ action: 'portalPricing.takeAskBack', recordType: 'AgreedPriceAsk', recordId: ask.id, companyId: scope.companyId, before: { state: 'OPEN' }, after: { state: 'WITHDRAWN' } })
      back++
    }
    if (back === 0) throw new NothingChanged()
    return back
  })
  return { sheet }
}

/** The ref checked for an ask: a leather named, and a product + leather this customer may ask a price for (tenant scope read). */
async function assertAskable(scope: PortalScope, ref: AgreedRef, path: string): Promise<string> {
  if (ref.materialValueId === null) throw new ValidationError(words('material', scope.locale), [{ path: `${path}/materialValueId`, message: words('material', scope.locale) }])
  const ok = await scope.reader.inTenant(async (client) => (await isChoiceOf(client, scope.party, scope.companyId, ref)) && (await namedBy(scope, client)).has(ref.styleId))
  if (!ok) throw new ValidationError(words('notAChoicePortal', scope.locale), [{ path, message: words('notAChoicePortal', scope.locale) }])
  return ref.materialValueId
}

/** POST /portal/pricing/agreed/asks (see the module's head). */
export async function askPrices(app: FastifyInstance, request: FastifyRequest, body: AskBody, idempotencyKey?: string): Promise<{ asked: number; sheet: AgreedSheetView }> {
  const wish = body.wish === undefined ? null : body.wish
  const scope0 = await portalScope(app, request)
  const problem = wishProblem(wish)
  if (problem) throw new ValidationError(words(problem, scope0.locale), [{ path: 'body/wish', message: words(problem, scope0.locale) }])
  for (const [index, cell] of body.cells.entries()) await assertAskable(scope0, cell.ref, `body/cells/${index}/ref`)
  const { result, sheet } = await onPortalSheet(app, request, { name: 'portalPricing.ask', year: body.year, input: body, idempotencyKey }, async (tools, scope) => {
    const { tx, now } = tools
    const steps = await stepsOf(tx, scope.party.id, body.year)
    let asked = 0
    const seen = new Set<string>()
    for (const cell of body.cells) {
      const at = `${refKey(cell.ref)}|${cell.stepId}`
      if (seen.has(at)) continue
      seen.add(at)
      const step = steps.find((entry) => entry.id === cell.stepId)
      if (!step) throw new NotFoundError(words('gone', scope.locale))
      // A step not saved yet (a year never started) is not named by an ask: ask for the product, or add a step first (owr-s4-9).
      if (!step.saved) throw new ConflictError(words('portalNoSteps', scope.locale))
      const open = await tx.agreedPriceAsk.findFirst({ where: { partyId: scope.party.id, year: body.year, styleId: cell.ref.styleId, materialValueId: cell.ref.materialValueId, stepId: cell.stepId, state: 'OPEN' }, select: { id: true } })
      if (open) continue
      const id = newId()
      const wishText = wish === null ? null : priceText(wish)
      await tx.agreedPriceAsk.create({ data: { id, partyId: scope.party.id, year: body.year, styleId: cell.ref.styleId, materialValueId: cell.ref.materialValueId, stepId: cell.stepId, wish: wishText, askedById: scope.reader.session.userId, askedAt: now, createdAt: now, updatedAt: now }, select: { id: true } })
      tools.audit({ action: 'portalPricing.ask', recordType: 'AgreedPriceAsk', recordId: id, companyId: scope.companyId, before: null, after: { year: body.year, styleId: cell.ref.styleId, materialValueId: cell.ref.materialValueId, stepId: cell.stepId, wish: markMoney('price', wishText) } })
      asked++
    }
    if (asked === 0) throw new NothingChanged()
    return asked
  })
  return { asked: result ?? 0, sheet }
}

/** POST /portal/pricing/agreed/rows (see the module's head). */
export async function askRow(app: FastifyInstance, request: FastifyRequest, body: AskRowBody, idempotencyKey?: string): Promise<{ sheet: AgreedSheetView }> {
  const scope0 = await portalScope(app, request)
  await assertAskable(scope0, body.ref, 'body/ref')
  assertYear(body.year)
  const before = await sheetOf(scope0, body.year)
  if (before.rows.some((row) => refKey(row) === refKey(body.ref))) throw new ConflictError(words('duplicate', scope0.locale))
  const { sheet } = await onPortalSheet(app, request, { name: 'portalPricing.askRow', year: body.year, input: body, idempotencyKey }, async (tools, scope) => {
    const { tx, now } = tools
    const steps = await stepsOf(tx, scope.party.id, body.year)
    // A year the factory started: an ask on each step (prototype plAddRow); else ONE ask for every quantity (no step).
    const named: (string | null)[] = steps.every((step) => step.saved) ? steps.map((step) => step.id) : [null]
    for (const stepId of named) {
      const id = newId()
      await tx.agreedPriceAsk.create({ data: { id, partyId: scope.party.id, year: body.year, styleId: body.ref.styleId, materialValueId: body.ref.materialValueId, stepId, wish: null, askedById: scope.reader.session.userId, askedAt: now, createdAt: now, updatedAt: now }, select: { id: true } })
      tools.audit({ action: 'portalPricing.askRow', recordType: 'AgreedPriceAsk', recordId: id, companyId: scope.companyId, before: null, after: { year: body.year, styleId: body.ref.styleId, materialValueId: body.ref.materialValueId, stepId, wish: markMoney('price', null) } })
    }
    return named.length
  })
  return { sheet }
}

/** A unique key taken (P2002) or the step guard's refusal (check_violation 'agreed prices: …'): another step got there first. */
function isStepRace(error: unknown): boolean {
  const known = error as { code?: unknown; meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null
  if (known?.code === 'P2002') return true
  const cause = known?.meta?.driverAdapterError?.cause
  return cause?.originalCode === '23505' || (cause?.originalCode === '23514' && typeof cause.originalMessage === 'string' && cause.originalMessage.startsWith('agreed prices: '))
}

/** POST /portal/pricing/agreed/steps (see the module's head). */
export async function askStep(app: FastifyInstance, request: FastifyRequest, body: AskStepBody, idempotencyKey?: string): Promise<{ sheet: AgreedSheetView }> {
  const scope0 = await portalScope(app, request)
  assertMayAct(scope0)
  assertYear(body.year)
  // The product + leathers this customer may still ask a price for (the tenant's scope, its own party only): a row whose leather is no
  // longer offered gets no ask (the ask guard would refuse it), and a row with no leather neither (an ask names one: assertAskable).
  const askable = new Set((await sheetOf(scope0, body.year)).choices.map((choice) => refKey(choice)))
  const { sheet } = await onPortalSheet(app, request, { name: 'portalPricing.stepAdd', year: body.year, input: body, idempotencyKey }, async (tools, scope) => {
    const { tx, now } = tools
    const partyId = scope.party.id
    const stepId = newId()
    let fromQty: number
    try {
      // A year never started stores its three first steps first (no person); then the step after the last one.
      const steps = await ensureSteps(tx, { partyId, year: body.year, actorId: null, now })
      fromQty = nextStepFrom(steps.map((step) => step.fromQty))
      if (body.fromQty !== undefined && body.fromQty !== fromQty) throw new ConflictError(words('stepTaken', scope.locale))
      await tx.agreedPriceStep.create({ data: { id: stepId, partyId, year: body.year, fromQty, seq: Math.max(0, ...steps.map((step) => step.seq)) + 1, createdAt: now, updatedAt: now }, select: { id: true } })
    } catch (error) {
      if (isStepRace(error)) throw new ConflictError(words('stepTaken', scope.locale))
      throw error
    }
    tools.audit({ action: 'portalPricing.stepAdd', recordType: 'AgreedPriceStep', recordId: stepId, companyId: scope.companyId, before: null, after: { partyId, year: body.year, fromQty } })
    // Every row of the year asks a price at the new step, with no wish (core.js plAddTier: "ask: { want: null }"); no price is written.
    const userId = scope.reader.session.userId
    for (const ref of await rowRefsOf(tx, partyId, body.year)) {
      if (ref.materialValueId === null || !askable.has(refKey(ref))) continue
      const id = newId()
      await tx.agreedPriceAsk.create({ data: { id, partyId, year: body.year, styleId: ref.styleId, materialValueId: ref.materialValueId, stepId, wish: null, askedById: userId, askedAt: now, createdAt: now, updatedAt: now }, select: { id: true } })
      tools.audit({ action: 'portalPricing.ask', recordType: 'AgreedPriceAsk', recordId: id, companyId: scope.companyId, before: null, after: { year: body.year, styleId: ref.styleId, materialValueId: ref.materialValueId, stepId, wish: markMoney('price', null) } })
    }
    return fromQty
  })
  return { sheet }
}
