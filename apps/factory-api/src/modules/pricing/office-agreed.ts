import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { inWords, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, holds, NO_ROWS, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { isMarkedJson, markMoney } from '@nexus/factory-domain/money/marked'
import {
  AGREED_CURRENCY,
  AGREED_PRICE_MAX,
  AGREED_WORDS,
  agreedPriceOf,
  DEFAULT_STEP_FROMS,
  isAgreedYear,
  nextStepFrom,
  percentProblem,
  priceText,
  samePrice,
  sheetOfProducts,
  stateOfTyped,
  stepOutProblem,
  stepsWithout,
  stepsWithUpTo,
  yearOf,
  type AgreedState, yesMayBeUndone } from '@nexus/factory-domain/pricing/agreed'
import type { AcceptAsksBody, AddRowBody, AddStepBody, AgreedRef, AgreedSheetView, OfficeAgreedQuery, OfficeAgreedView, PercentBody, SetCellBody, SetStepBody, StepOutQuery, TakeBackCellBody } from '@nexus/factory-domain/pricing/contracts'
import { afterTyped, backTo, type StoredAgreed } from '@nexus/factory-domain/pricing/standing'
import { PRICE_LISTS_MANAGE, PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { raiseByPct } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { AGREED_PRICE_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { NothingChanged } from '../../core/nothing-changed'
import { actorOf, type OfficeContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { asksOf, choiceOf, filterWhere } from '../../platform/list-filters/where' // N33
import { contextOf } from '../parties/store'
import { NOT_A_PRICE_HOLDER } from '../sales/brand-prices/store'
import { defaultStepId, ensureSteps, isChoiceOf, readSheet, readSheets, refKey, sellingCompaniesOf, sellingCompanyOf, sheetPartiesOf, sheetYearsOf, stepsOf, type SheetParty, type StepRow } from './sheet'
import { ownDay } from '../../core/today'

/**
 * owr-s4-2 step 2.1 — FINANCE › AGREED PRICES, the office's read and commands (§ Shape; design § 5e "Owner: types every price, changes
 * a step, adds or takes away a step, adds a product, agrees to an asked price with one tick"; prototype core.js plSet, plBreak,
 * plAddTier, plDelTier, plAddRow, plBulkPct, plYes). The rules and their words are factory-domain pricing/agreed.
 *
 *   GET    /pricing/agreed?year=&partyId=      pricelists.view (the manifest) over each customer AND the price grain (else 403 "Shown
 *                                              to people who see prices."): every ACTIVE customer the person reaches (a person
 *                                              limited to some customers reads only theirs: the brand wall), or the one named
 *                                              (out of reach or unknown: "Customer not found."), each with its sheet (./sheet.ts).
 *                                              ?f= N33, the filter bar: the customers in the question itself (before the first 500 are
 *                                              taken); a year picked answers the sheet of that year of each customer that has one;
 *                                              a product picked keeps its rows, and no sheet without one.
 *   PUT    /pricing/agreed/cells               the factory's price of one cell: a new price is an OFFER (it waits for the customer's
 *                                              yes), AGREED at once when it is the customer's open wish on that cell; the cell's
 *                                              open asks are answered (DONE). A stored price stays (no price is ever deleted).
 *   POST   /pricing/agreed/steps               a new quantity step after the last one (+50, +100 from 101 pieces on).
 *   PUT    /pricing/agreed/steps/:stepId       where a step ends: the next one starts one piece later. (owr-s4-29: both step routes may
 *                                              name the sheet the step was read on — `partyId` + `year`, in the body / the query — so
 *                                              a step not stored yet of any year read is found.)
 *   DELETE /pricing/agreed/steps/:stepId       a step out (more than two, never the open last one, and only while no price or ask
 *                                              names it: prices are never deleted); its quantities go to the step after it.
 *   POST   /pricing/agreed/rows                a product + leather added (no write: it has no price yet — "Then type its prices.").
 *   POST   /pricing/agreed/percent             the ticked rows' prices changed by a percent (each a new offer, rule above).
 *   POST   /pricing/agreed/cells/take-back     a new price taken back while it waits: the one agreed before is the price again.
 *   POST   /pricing/agreed/asks/undo           that yes taken back: the price is what it was, the ask waits again.
 *   POST   /pricing/agreed/asks/accept         each asked wish becomes the agreed price (one tick, or "Agree to the asked prices").
 *
 * Every write: pricelists.manage (the manifest) over the customer AND the price grain; ONE command; ONE audit row per changed cell
 * or step (`AgreedPrice` / `AgreedPriceStep`, money marked); ONE event `agreed_price.changed` (ids only). Drafts and SENT requests
 * read the new price live (the one price function); nothing is written on them, never on a confirmed line or an invoice. A year never
 * started gets its three steps in the first write (./sheet.ts ensureSteps). Refusals are 4xx in words, never a 500.
 */

function officeOf(caller: CommandCaller): OfficeContext {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** The year that holds today: at this company, else the one all of them share. */
export const todayYear = async (db: FactoryClient | CommandTx, companyId: string | null | undefined): Promise<number> => yearOf(await ownDay(db, companyId, serverClock.now()))

/** gh-s4 (glitch hunt AP-8): the customers one office read holds (the first by legal name); `truncated` says there are more. */
export const AGREED_CUSTOMERS_PAGE = 500

const CUSTOMER_COLUMNS = { company: { field: 'companyId', nullable: true }, party: 'id' } as const
/** N33: the customers whose agreed prices a person may read (the choices of the bar). */
export const agreedCustomerWall = (actor: Actor): Prisma.PartyWhereInput => ({ AND: [scopeWhere(actor, PRICE_LISTS_VIEW, CUSTOMER_COLUMNS) as Prisma.PartyWhereInput, { status: 'ACTIVE', roles: { has: 'CUSTOMER' } }] })

/** N33: the filter bar over the customers. `years`: the years picked; a customer with no sheet up to today shows today's year, empty. */
const customerBar = (asks: ReturnType<typeof asksOf>, years: readonly number[] | undefined, today: number): Prisma.PartyWhereInput =>
  filterWhere<typeof AGREED_PRICE_FILTERS, Prisma.PartyWhereInput>(AGREED_PRICE_FILTERS, asks, {
    customer: ({ values }) => ({ id: { in: [...values] } }),
    year: () => ({ OR: [{ agreedPriceSteps: { some: { year: { in: [...(years ?? [])] } } } }, ...(years?.includes(today) ? [{ agreedPriceSteps: { none: { year: { lte: today } } } }] : [])] }),
    product: ({ values }) => {
      const row = { styleId: { in: [...values] }, ...(years ? { year: { in: [...years] } } : {}) }
      return { OR: [{ agreedPrices: { some: row } }, { agreedPriceAsks: { some: { ...row, state: 'OPEN' } } }] }
    },
  })

/** The customers this person reaches under pricelists.view: ACTIVE parties that are customers. */
async function reachedCustomers(caller: CommandCaller, actor: Actor, bar: Prisma.PartyWhereInput): Promise<{ customers: SheetParty[]; truncated: boolean }> {
  if (scopeWhere(actor, PRICE_LISTS_VIEW, CUSTOMER_COLUMNS) === NO_ROWS) return { customers: [], truncated: false }
  // gh-s4 (AP-8): a fixed order (it was any 500), one more than the page to know it was cut.
  const read = await caller.withClient((client) =>
    client.party.findMany({ where: { AND: [agreedCustomerWall(actor), bar] }, select: { id: true, code: true, legalName: true, tradeName: true, companyId: true }, orderBy: [{ legalName: 'asc' }, { id: 'asc' }], take: AGREED_CUSTOMERS_PAGE + 1 }),
  )
  const rows = read.slice(0, AGREED_CUSTOMERS_PAGE)
  return { customers: rows.map((row) => ({ id: row.id, code: row.code, name: row.tradeName?.trim() || row.legalName, companyId: row.companyId })).sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code)), truncated: read.length > AGREED_CUSTOMERS_PAGE }
}

/** The customer, checked: reached with `permission` (else "Customer not found.", the brand wall) and the price grain (else 403). */
async function customerFor(caller: CommandCaller, actor: Actor, partyId: string, permission: typeof PRICE_LISTS_VIEW | typeof PRICE_LISTS_MANAGE, context: OfficeContext): Promise<{ party: SheetParty; companyId: string | null }> {
  const [party] = await caller.withClient((client) => sheetPartiesOf(client, [partyId]))
  const companyId = party ? await caller.withClient((client) => sellingCompanyOf(client, party, context.companyId)) : null
  if (!party || !can(actor, permission, { companyId: companyId ?? party.companyId, partyId: party.id })) throw new NotFoundError('Customer not found.')
  if (!holds(actor, 'money.price')) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  return { party, companyId }
}

/** GET /pricing/agreed (see the module's head). */
export async function readOfficeAgreed(caller: CommandCaller, query: OfficeAgreedQuery): Promise<OfficeAgreedView> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  if (query.year !== undefined && !isAgreedYear(query.year)) throw new ValidationError('A year from 2000 to 2999.', [{ path: 'querystring/year', ...inWords('A year from 2000 to 2999.', 'Un anno da 2000 a 2999.') }])
  const today = await caller.withClient((client) => todayYear(client, context.companyId))
  const asks = asksOf(actor, AGREED_PRICE_FILTERS, query.f) // N33
  const picked = choiceOf(asks, 'year')?.map(Number).filter(isAgreedYear)
  const products = choiceOf(asks, 'product')
  const bar = customerBar(asks, picked, today)
  let customers: SheetParty[]
  let truncated = false
  if (query.partyId !== undefined) {
    customers = [(await customerFor(caller, actor, query.partyId, PRICE_LISTS_VIEW, context)).party]
    if (asks.size > 0) ({ customers } = await reachedCustomers(caller, actor, { AND: [bar, { id: query.partyId }] }))
  } else {
    if (!holds(actor, 'money.price')) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
    ;({ customers, truncated } = await reachedCustomers(caller, actor, bar))
  }
  return caller.withClient(async (client) => {
    const { yearOf: years, years: all, held } = await sheetYearsOf(client, customers.map((party) => party.id), query.year, today)
    // gh-s4 (glitch hunt AP-8): one read for every customer's selling company (it was one query per customer).
    const companies = await sellingCompaniesOf(client, customers, context.companyId)
    // N33: the picked years a customer has a sheet in (today's, when it has none yet); else the one year that holds.
    const yearsOf = (party: SheetParty): number[] => {
      const holds = years.get(party.id) ?? today
      return picked ? picked.filter((year) => year === holds || held.get(party.id)?.includes(year)).sort((a, b) => b - a) : [holds]
    }
    const read = await readSheets(
      client,
      customers.flatMap((party) => yearsOf(party).map((year) => ({ party, year, companyId: companies.get(party.id) ?? null }))),
    )
    const sheets = products ? read.map((sheet) => sheetOfProducts(sheet, products)).filter((sheet) => sheet.rows.length > 0) : read
    return { year: query.year ?? today, years: all, customers: customers.map((party) => ({ id: party.id, code: party.code, name: party.name })), sheets, truncated }
  })
}

// ---- the commands ------------------------------------------------------------------------------------------------------------

interface SheetCommand {
  readonly caller: CommandCaller
  readonly name: `pricing.${string}`
  readonly partyId: string
  readonly year: number
  readonly input: unknown
  readonly idempotencyKey: string | undefined
}

interface Scope {
  readonly party: SheetParty
  readonly companyId: string | null
  readonly actorId: string
  readonly year: number
  /** Yeses of the customer that waited their seconds on a price this act changes: they are to our price before, so their person is told. */
  readonly lost: { readonly heldById: string; readonly rowId: string; readonly companyId: string }[]
}

/** One office write on a customer's year: the checks, ONE command, the event, the sheet after (a row only just added kept). */
async function onSheet<Result>(spec: SheetCommand, work: (tools: CommandTools, scope: Scope) => Promise<Result>, extra?: AgreedRef | null): Promise<{ result: Result | null; sheet: AgreedSheetView }> {
  const context = officeOf(spec.caller)
  const actor = actorOf(context)
  const { party, companyId } = await customerFor(spec.caller, actor, spec.partyId, PRICE_LISTS_MANAGE, context)
  if (!isAgreedYear(spec.year)) throw new ValidationError('A year from 2000 to 2999.', [{ path: 'body/year', ...inWords('A year from 2000 to 2999.', 'Un anno da 2000 a 2999.') }])
  const scope: Scope = { party, companyId, actorId: context.actorId, year: spec.year, lost: [] }
  let result: Result | null = null
  try {
    const outcome = await command(spec.caller, { name: spec.name, idempotencyKey: spec.idempotencyKey, input: spec.input }, async (tools) => {
      scope.lost.length = 0
      const done = await work(tools, scope)
      tools.emit({ type: 'agreed_price.changed', subject: party.id, companyId, payload: { partyId: party.id, year: spec.year } })
      for (const heldById of new Set(scope.lost.map((yes) => yes.heldById))) {
        const own = scope.lost.filter((yes) => yes.heldById === heldById)
        tools.emit({ type: 'agreed_price.yes_not_taken', subject: party.id, companyId: own[0]!.companyId, payload: { partyId: party.id, year: spec.year, heldById, count: own.length, rowId: own[0]!.rowId, why: 'PRICE_CHANGED' } })
      }
      return done
    })
    result = outcome.result
  } catch (error) {
    if (!(error instanceof NothingChanged)) throw error
  }
  const sheet = await spec.caller.withClient((client) => readSheet(client, { party, year: spec.year, companyId, extra: extra ?? null }))
  return { result, sheet }
}

const stale = (): ConflictError => new ConflictError(AGREED_WORDS.stale.en, AGREED_WORDS.stale.it)
const invalid = (key: keyof typeof AGREED_WORDS, path: string): ValidationError => new ValidationError(AGREED_WORDS[key].en, [{ path, ...inWords(AGREED_WORDS[key].en, AGREED_WORDS[key].it) }], AGREED_WORDS[key].it)

/** The ref is a product + leather this customer may get a price for (the database's rule, read first for words). */
async function assertChoice(tx: CommandTx, scope: Scope, ref: AgreedRef, path: string): Promise<string> {
  if (ref.materialValueId === null) throw invalid('material', `${path}/materialValueId`)
  if (!(await isChoiceOf(tx, scope.party, scope.companyId, ref))) throw invalid('notAChoice', path)
  return ref.materialValueId
}

/** The company new prices take (else refused in words: "Choose the company first"). */
function companyOf(scope: Scope): string {
  if (scope.companyId === null) throw invalid('company', 'body/partyId')
  return scope.companyId
}

/** A step of the year by id (a step not stored yet is stored first, under the id the screen read); else 404 "gone". */
async function stepFor(tools: CommandTools, scope: Scope, stepId: string): Promise<{ steps: StepRow[]; index: number }> {
  let steps = await stepsOf(tools.tx, scope.party.id, scope.year)
  if (!steps.some((step) => step.id === stepId)) throw new NotFoundError(AGREED_WORDS.gone.en, AGREED_WORDS.gone.it)
  if (steps.some((step) => !step.saved)) steps = await ensureSteps(tools.tx, { partyId: scope.party.id, year: scope.year, actorId: scope.actorId, now: tools.now })
  const index = steps.findIndex((step) => step.id === stepId)
  if (index < 0) throw new NotFoundError(AGREED_WORDS.gone.en, AGREED_WORDS.gone.it)
  return { steps, index }
}

/** A later offer time than the stored one (the guard asks for it on a new price), on the command's clock. */
const laterThan = (now: Date, before: Date): Date => (now.getTime() > before.getTime() ? now : new Date(before.getTime() + 1))

const PRICE_COLUMNS = { id: true, companyId: true, unitPrice: true, state: true, offeredAt: true, agreedAt: true, agreedById: true, standingPrice: true, standingAgreedAt: true, standingAgreedById: true, version: true, yesHeldById: true } as const
type PriceRow = Prisma.AgreedPriceGetPayload<{ select: typeof PRICE_COLUMNS }>
const ASK_ANSWERED = 'pricing.askAnswered'

const storedOf = (row: PriceRow): StoredAgreed => ({
  unitPrice: priceText(row.unitPrice.toString()),
  state: row.state,
  agreedAt: row.agreedAt,
  agreedById: row.agreedById,
  standing: row.standingPrice === null ? null : { price: priceText(row.standingPrice.toString()), at: row.standingAgreedAt!, byId: row.standingAgreedById! },
})
/** A price as the history keeps it: its amounts marked, its yes with its day and person. */
const priceAudit = (price: StoredAgreed) => ({
  unitPrice: markMoney('price', price.unitPrice),
  state: price.state,
  agreedAt: price.agreedAt?.toISOString() ?? null,
  agreedById: price.agreedById,
  standingPrice: markMoney('price', price.standing?.price ?? null),
  standingAgreedAt: price.standing?.at.toISOString() ?? null,
  standingAgreedById: price.standing?.byId ?? null,
})

/** One stored price moved to `next`, with its row of history; its version after. */
async function putPrice(tools: CommandTools, scope: Scope, stored: PriceRow, next: StoredAgreed, action: `pricing.${string}`): Promise<{ id: string; version: number }> {
  const moves = !samePrice(stored.unitPrice.toString(), next.unitPrice)
  const { count } = await tools.tx.agreedPrice.updateMany({
    where: { id: stored.id, version: stored.version },
    data: {
      unitPrice: next.unitPrice,
      state: next.state,
      offeredAt: moves ? laterThan(tools.now, stored.offeredAt) : stored.offeredAt,
      ...(moves ? { offeredById: scope.actorId } : {}),
      agreedAt: next.agreedAt,
      agreedById: next.agreedById,
      standingPrice: next.standing?.price ?? null,
      standingAgreedAt: next.standing?.at ?? null,
      standingAgreedById: next.standing?.byId ?? null,
      // A yes of the customer that waits its seconds was a yes to the price before this one.
      yesHeldUntil: null,
      yesHeldById: null,
      updatedAt: tools.now,
      version: { increment: 1 },
    },
  })
  if (count !== 1) throw stale()
  if (moves && stored.yesHeldById !== null) scope.lost.push({ heldById: stored.yesHeldById, rowId: stored.id, companyId: stored.companyId })
  tools.audit({ action, recordType: 'AgreedPrice', recordId: stored.id, companyId: stored.companyId, before: priceAudit(storedOf(stored)), after: priceAudit(next) })
  return { id: stored.id, version: stored.version + 1 }
}

interface PriceWrite {
  readonly ref: AgreedRef
  readonly materialValueId: string
  readonly stepId: string
  readonly price: string
  /** Agree it now (the office's tick on a wish); else the typed-price rule (OFFER unless it is the open wish). */
  readonly agree: boolean
  /** The version the screen read (null: no price yet); undefined: not checked (a percent or a tick on what is stored now). */
  readonly version?: number | null
}

/**
 * One cell's price written (new or changed), the cell's open asks answered: ONE audit row for the cell (and one per answered ask).
 * Answers whether it changed anything.
 */
async function writePrice(tools: CommandTools, scope: Scope, write: PriceWrite): Promise<boolean> {
  const { tx, now } = tools
  const stored = await tx.agreedPrice.findFirst({
    where: { partyId: scope.party.id, year: scope.year, styleId: write.ref.styleId, materialValueId: write.materialValueId, stepId: write.stepId },
    select: PRICE_COLUMNS,
  })
  if (write.version !== undefined && (stored?.version ?? null) !== write.version) throw stale()
  const asks = await tx.agreedPriceAsk.findMany({
    where: { partyId: scope.party.id, year: scope.year, styleId: write.ref.styleId, materialValueId: write.materialValueId, state: 'OPEN', OR: [{ stepId: write.stepId }, { stepId: null }] },
    select: { id: true, stepId: true, wish: true, version: true },
  })
  const wish = asks.find((ask) => ask.stepId === write.stepId)?.wish ?? null
  const unitPrice = priceText(write.price)
  // The same price typed again keeps its state (plSet: "same price → nothing"), unless it is agreed now (a tick, or the open wish).
  const typedState: AgreedState = write.agree ? 'AGREED' : stateOfTyped(write.price, wish === null ? null : wish.toString())
  const state: AgreedState = stored && samePrice(stored.unitPrice.toString(), unitPrice) && typedState === 'OFFER' ? stored.state : typedState
  let changed = false
  let price: { readonly id: string; readonly version: number } | null = stored ? { id: stored.id, version: stored.version } : null
  if (!stored) {
    const id = newId()
    await tx.agreedPrice.create({
      data: { id, companyId: companyOf(scope), partyId: scope.party.id, year: scope.year, styleId: write.ref.styleId, materialValueId: write.materialValueId, stepId: write.stepId, unitPrice, currency: AGREED_CURRENCY, state, offeredAt: now, offeredById: scope.actorId, agreedAt: state === 'AGREED' ? now : null, agreedById: state === 'AGREED' ? scope.actorId : null, createdAt: now, updatedAt: now },
      select: { id: true },
    })
    tools.audit({ action: 'pricing.priceSet', recordType: 'AgreedPrice', recordId: id, companyId: companyOf(scope), before: null, after: { partyId: scope.party.id, year: scope.year, styleId: write.ref.styleId, materialValueId: write.materialValueId, stepId: write.stepId, unitPrice: markMoney('price', unitPrice), state } })
    price = { id, version: 1 }
    changed = true
  } else if (!samePrice(stored.unitPrice.toString(), unitPrice) || stored.state !== state) {
    // The yes from before stands beside a new price, and is the price again when it is typed again.
    const next = afterTyped(storedOf(stored), { price: unitPrice, state }, { at: laterThan(now, stored.offeredAt), byId: scope.actorId })
    price = await putPrice(tools, scope, stored, next, 'pricing.priceChange')
    changed = true
  }
  // A price typed (or agreed) answers the customer's open asks on this cell, and a row ask that named no step (plSet: "c.ask = null").
  for (const ask of asks) {
    const { count } = await tx.agreedPriceAsk.updateMany({ where: { id: ask.id, version: ask.version, state: 'OPEN' }, data: { state: 'DONE', answeredAt: now, answeredById: scope.actorId, updatedAt: now, version: { increment: 1 } } })
    if (count !== 1) throw stale()
    // What the price was, and which one answers now: the way back of a yes reads them.
    tools.audit({ action: ASK_ANSWERED, recordType: 'AgreedPriceAsk', recordId: ask.id, companyId: scope.companyId, before: { state: 'OPEN', was: stored ? priceAudit(storedOf(stored)) : null }, after: { state: 'DONE', answeredWith: markMoney('price', unitPrice), rowId: price?.id ?? null, rowVersion: price?.version ?? null } })
    changed = true
  }
  return changed
}

/** PUT /pricing/agreed/cells (see the module's head). */
export async function setAgreedCell(caller: CommandCaller, body: SetCellBody, idempotencyKey?: string): Promise<{ sheet: AgreedSheetView }> {
  const typed = body.price === undefined ? null : body.price
  if (typed !== null && agreedPriceOf(typed) === null) throw invalid('price', 'body/price')
  const { sheet } = await onSheet({ caller, name: 'pricing.setCell', partyId: body.partyId, year: body.year, input: body, idempotencyKey }, async (tools, scope) => {
    const materialValueId = await assertChoice(tools.tx, scope, body.ref, 'body/ref')
    const { steps, index } = await stepFor(tools, scope, body.stepId)
    const stepId = steps[index]!.id
    if (typed === null) {
      // No price typed: nothing to write on an empty cell; a stored price stays (prices are never deleted — type another one).
      const stored = await tools.tx.agreedPrice.findFirst({ where: { partyId: scope.party.id, year: scope.year, styleId: body.ref.styleId, materialValueId, stepId }, select: { id: true } })
      if (stored) throw invalid('keepsPrice', 'body/price')
      throw new NothingChanged()
    }
    const changed = await writePrice(tools, scope, { ref: body.ref, materialValueId, stepId, price: typed, agree: false, version: body.version })
    if (!changed) throw new NothingChanged()
    return null
  })
  return { sheet }
}

/** POST /pricing/agreed/steps (see the module's head). */
export async function addAgreedStep(caller: CommandCaller, body: AddStepBody, idempotencyKey?: string): Promise<{ sheet: AgreedSheetView }> {
  const { sheet } = await onSheet({ caller, name: 'pricing.addStep', partyId: body.partyId, year: body.year, input: body, idempotencyKey }, async (tools, scope) => {
    const steps = await ensureSteps(tools.tx, { partyId: scope.party.id, year: scope.year, actorId: scope.actorId, now: tools.now })
    const fromQty = nextStepFrom(steps.map((step) => step.fromQty))
    const id = newId()
    await tools.tx.agreedPriceStep.create({ data: { id, partyId: scope.party.id, year: scope.year, fromQty, seq: Math.max(0, ...steps.map((step) => step.seq)) + 1, createdAt: tools.now, updatedAt: tools.now, createdById: scope.actorId }, select: { id: true } })
    tools.audit({ action: 'pricing.stepAdd', recordType: 'AgreedPriceStep', recordId: id, companyId: scope.companyId, before: null, after: { partyId: scope.party.id, year: scope.year, fromQty } })
    return null
  })
  return { sheet }
}

/** The customer and year of a step (by id: a stored step, or one of the three a year starts with that the screen read). */
async function stepOwner(caller: CommandCaller, stepId: string, sheet: { readonly partyId?: string | undefined; readonly year?: number | undefined }): Promise<{ partyId: string; year: number }> {
  const stored = await caller.withClient((client) => client.agreedPriceStep.findUnique({ where: { id: stepId }, select: { partyId: true, year: true } }))
  if (stored) return stored
  // owr-s4-29 (F1): the sheet the screen read the step on (any year, `?year=` too) names it first. Only an id of THAT customer's year
  // matches; whether this person may change that customer is onSheet's check (customerFor: "Customer not found.", the brand wall).
  if (sheet.partyId !== undefined && sheet.year !== undefined) {
    for (const fromQty of DEFAULT_STEP_FROMS) if (defaultStepId(sheet.partyId, sheet.year, fromQty) === stepId) return { partyId: sheet.partyId, year: sheet.year }
  }
  // A step not stored yet: its id is worked out from its customer, year and quantity (./sheet.ts defaultStepId); the route names
  // only the step, so it is looked for among the customers this person reaches, in the year each one's sheet shows.
  const context = officeOf(caller)
  const actor = actorOf(context)
  const { customers } = await reachedCustomers(caller, actor, {}) // gh-s4 (AP-8): the first 500 by legal name, as the read shows them
  const today = await caller.withClient((client) => todayYear(client, context.companyId))
  const years = await caller.withClient((client) => sheetYearsOf(client, customers.map((party) => party.id), undefined, today))
  for (const party of customers) {
    const year = years.yearOf.get(party.id) ?? today
    for (const fromQty of DEFAULT_STEP_FROMS) if (defaultStepId(party.id, year, fromQty) === stepId) return { partyId: party.id, year }
  }
  throw new NotFoundError(AGREED_WORDS.gone.en, AGREED_WORDS.gone.it)
}

/** PUT /pricing/agreed/steps/:stepId (see the module's head). */
export async function setAgreedStep(caller: CommandCaller, stepId: string, body: SetStepBody, idempotencyKey?: string): Promise<{ sheet: AgreedSheetView }> {
  const owner = await stepOwner(caller, stepId, body)
  const { sheet } = await onSheet({ caller, name: 'pricing.setStep', partyId: owner.partyId, year: owner.year, input: { stepId, ...body }, idempotencyKey }, async (tools, scope) => {
    const before = await stepsOf(tools.tx, scope.party.id, scope.year)
    const clicked = before.find((step) => step.id === stepId)
    if (!clicked) throw new NotFoundError(AGREED_WORDS.gone.en, AGREED_WORDS.gone.it)
    if (clicked.version !== body.version) throw stale()
    const { steps, index } = await stepFor(tools, scope, stepId)
    const next = stepsWithUpTo(steps.map((step) => step.fromQty), index, body.upTo)
    if ('problem' in next) throw invalid(next.problem, 'body/upTo')
    const following = steps[index + 1]!
    if (next.froms[index + 1] === following.fromQty) throw new NothingChanged()
    const { count } = await tools.tx.agreedPriceStep.updateMany({ where: { id: following.id, version: following.version }, data: { fromQty: next.froms[index + 1]!, updatedAt: tools.now, version: { increment: 1 } } })
    if (count !== 1) throw stale()
    // The step the person changed moves on too (its "up to" is new): its version says so to a screen that read it.
    await tools.tx.agreedPriceStep.updateMany({ where: { id: steps[index]!.id }, data: { updatedAt: tools.now, version: { increment: 1 } } })
    tools.audit({ action: 'pricing.stepUpTo', recordType: 'AgreedPriceStep', recordId: steps[index]!.id, companyId: scope.companyId, before: { upTo: following.fromQty - 1 }, after: { upTo: body.upTo } })
    return null
  })
  return { sheet }
}

/** DELETE /pricing/agreed/steps/:stepId (see the module's head). */
export async function takeAgreedStepOut(caller: CommandCaller, stepId: string, query: StepOutQuery, idempotencyKey?: string): Promise<{ sheet: AgreedSheetView }> {
  const version = query.version
  const owner = await stepOwner(caller, stepId, query)
  const { sheet } = await onSheet({ caller, name: 'pricing.stepOut', partyId: owner.partyId, year: owner.year, input: { stepId, version }, idempotencyKey }, async (tools, scope) => {
    const before = await stepsOf(tools.tx, scope.party.id, scope.year)
    const clicked = before.find((step) => step.id === stepId)
    if (!clicked) throw new NotFoundError(AGREED_WORDS.gone.en, AGREED_WORDS.gone.it)
    if (clicked.version !== version) throw stale()
    const { steps, index } = await stepFor(tools, scope, stepId)
    const problem = stepOutProblem(steps.length, index)
    if (problem) throw invalid(problem, 'stepId')
    const named = (await tools.tx.agreedPrice.count({ where: { stepId } })) + (await tools.tx.agreedPriceAsk.count({ where: { stepId } }))
    if (named > 0) throw new ConflictError(AGREED_WORDS.stepHasPrices.en, AGREED_WORDS.stepHasPrices.it)
    const froms = stepsWithout(steps.map((step) => step.fromQty), index)
    const following = steps[index + 1]!
    const { count } = await tools.tx.agreedPriceStep.deleteMany({ where: { id: stepId } })
    if (count !== 1) throw stale()
    await tools.tx.agreedPriceStep.updateMany({ where: { id: following.id }, data: { fromQty: froms[index]!, updatedAt: tools.now, version: { increment: 1 } } })
    tools.audit({ action: 'pricing.stepOut', recordType: 'AgreedPriceStep', recordId: stepId, companyId: scope.companyId, before: { fromQty: steps[index]!.fromQty, upTo: following.fromQty - 1 }, after: null })
    return null
  })
  return { sheet }
}

/** POST /pricing/agreed/rows (see the module's head): checked, never stored; 409 when the product + leather has a row already. */
export async function addAgreedRow(caller: CommandCaller, body: AddRowBody): Promise<{ sheet: AgreedSheetView }> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const { party, companyId } = await customerFor(caller, actor, body.partyId, PRICE_LISTS_MANAGE, context)
  if (!isAgreedYear(body.year)) throw new ValidationError('A year from 2000 to 2999.', [{ path: 'body/year', ...inWords('A year from 2000 to 2999.', 'Un anno da 2000 a 2999.') }])
  if (body.ref.materialValueId === null) throw invalid('material', 'body/ref/materialValueId')
  const ok = await caller.withClient((client) => isChoiceOf(client, party, companyId, body.ref))
  if (!ok) throw invalid('notAChoice', 'body/ref')
  const sheet = await caller.withClient((client) => readSheet(client, { party, year: body.year, companyId }))
  if (sheet.rows.some((row) => refKey(row) === refKey(body.ref))) throw new ConflictError(AGREED_WORDS.duplicate.en, AGREED_WORDS.duplicate.it)
  return { sheet: await caller.withClient((client) => readSheet(client, { party, year: body.year, companyId, extra: body.ref })) }
}

/** POST /pricing/agreed/percent (see the module's head). */
export async function changeAgreedByPercent(caller: CommandCaller, body: PercentBody, idempotencyKey?: string): Promise<{ changed: number; sheet: AgreedSheetView }> {
  const problem = percentProblem(body.pct)
  if (problem) throw invalid(problem, 'body/pct')
  const { result, sheet } = await onSheet({ caller, name: 'pricing.percent', partyId: body.partyId, year: body.year, input: body, idempotencyKey }, async (tools, scope) => {
    const refs = [...new Map(body.refs.map((ref) => [refKey(ref), ref])).values()].filter((ref) => ref.materialValueId !== null)
    const steps = await stepsOf(tools.tx, scope.party.id, scope.year)
    const stepIds = steps.map((step) => step.id)
    let changed = 0
    for (const ref of refs) {
      const cells = await tools.tx.agreedPrice.findMany({ where: { partyId: scope.party.id, year: scope.year, styleId: ref.styleId, materialValueId: ref.materialValueId!, stepId: { in: stepIds } }, select: { stepId: true, unitPrice: true } })
      for (const cell of cells) {
        const raised = raiseByPct(cell.unitPrice.toString(), body.pct, AGREED_CURRENCY)
        // A price stays above 0 and at most 999,999 (the percent's range keeps it above 0; a big raise of a big price is refused).
        if (new Dec(raised).greaterThan(AGREED_PRICE_MAX) || !new Dec(raised).greaterThan(0)) throw invalid('percentRange', 'body/pct')
        if (samePrice(raised, cell.unitPrice.toString())) continue
        if (await writePrice(tools, scope, { ref, materialValueId: ref.materialValueId!, stepId: cell.stepId, price: raised, agree: false })) changed++
      }
    }
    if (changed === 0) throw new NothingChanged()
    return changed
  })
  return { changed: result ?? 0, sheet }
}

/** POST /pricing/agreed/asks/accept (see the module's head). */
export async function acceptAgreedAsks(caller: CommandCaller, body: AcceptAsksBody, idempotencyKey?: string): Promise<{ agreed: number; sheet: AgreedSheetView }> {
  // The year of the asks: they name it; a list of asks of several years is answered year by year (the sheet: the first one's).
  const asks = await caller.withClient((client) => client.agreedPriceAsk.findMany({ where: { id: { in: [...new Set(body.askIds)] }, partyId: body.partyId }, select: { year: true } }))
  const year = asks[0]?.year ?? (await caller.withClient((client) => todayYear(client, officeOf(caller).companyId)))
  const { result, sheet } = await onSheet({ caller, name: 'pricing.acceptAsks', partyId: body.partyId, year, input: body, idempotencyKey }, async (tools, scope) => {
    const open = await tools.tx.agreedPriceAsk.findMany({
      where: { id: { in: [...new Set(body.askIds)] }, partyId: scope.party.id, year: scope.year, state: 'OPEN', styleId: { not: null }, materialValueId: { not: null }, stepId: { not: null }, wish: { not: null } },
      select: { id: true, styleId: true, materialValueId: true, stepId: true, wish: true },
      orderBy: [{ askedAt: 'asc' }, { id: 'asc' }],
    })
    let agreed = 0
    for (const ask of open) {
      const ref = { styleId: ask.styleId!, materialValueId: ask.materialValueId! }
      if (!(await isChoiceOf(tools.tx, scope.party, scope.companyId, ref))) continue
      if (await writePrice(tools, scope, { ref, materialValueId: ask.materialValueId!, stepId: ask.stepId!, price: ask.wish!.toString(), agree: true })) agreed++
    }
    if (agreed === 0) throw new NothingChanged()
    return agreed
  })
  return { agreed: result ?? 0, sheet }
}

/** POST /pricing/agreed/cells/take-back: a new price taken back while the customer has not said yes; the one agreed before is the price again. */
export async function takeBackAgreedCell(caller: CommandCaller, body: TakeBackCellBody, idempotencyKey?: string): Promise<{ sheet: AgreedSheetView }> {
  if (body.ref.materialValueId === null) throw invalid('material', 'body/ref/materialValueId')
  const { sheet } = await onSheet({ caller, name: 'pricing.takeBack', partyId: body.partyId, year: body.year, input: body, idempotencyKey }, async (tools, scope) => {
    const stored = await tools.tx.agreedPrice.findFirst({ where: { partyId: scope.party.id, year: scope.year, styleId: body.ref.styleId, materialValueId: body.ref.materialValueId!, stepId: body.stepId }, select: PRICE_COLUMNS })
    if (!stored) throw new NotFoundError(AGREED_WORDS.gone.en, AGREED_WORDS.gone.it)
    if (stored.version !== body.version) throw stale()
    const { standing } = storedOf(stored)
    if (!standing) throw new ConflictError(AGREED_WORDS.nothingBefore.en, AGREED_WORDS.nothingBefore.it)
    await putPrice(tools, scope, stored, backTo(standing), 'pricing.offerTakenBack')
    return null
  })
  return { sheet }
}

/**
 * POST /pricing/agreed/asks/undo: the office's yes to asked prices taken back. Each price is what it was before that yes, read from the
 * history, and the customer's ask waits again. Only for some minutes (YES_UNDO_MINUTES) and while nothing newer stands on the price; a price that was not there before the yes
 * stays (no price is ever deleted): refused in words.
 */
export async function undoAcceptedAsks(caller: CommandCaller, body: AcceptAsksBody, idempotencyKey?: string): Promise<{ undone: number; sheet: AgreedSheetView }> {
  const ids = [...new Set(body.askIds)]
  const known = await caller.withClient((client) => client.agreedPriceAsk.findMany({ where: { id: { in: ids }, partyId: body.partyId }, select: { year: true } }))
  const { result, sheet } = await onSheet({ caller, name: 'pricing.undoAsks', partyId: body.partyId, year: known[0]?.year ?? (await caller.withClient((client) => todayYear(client, officeOf(caller).companyId))), input: body, idempotencyKey }, async (tools, scope) => {
    const asks = await tools.tx.agreedPriceAsk.findMany({ where: { id: { in: ids }, partyId: scope.party.id, year: scope.year, state: 'DONE' }, select: { id: true, version: true, answeredAt: true }, orderBy: { id: 'asc' } })
    if (asks.some((ask) => !yesMayBeUndone(ask.answeredAt, tools.now))) throw new ConflictError(AGREED_WORDS.tooLate.en, AGREED_WORDS.tooLate.it)
    const put = new Set<string>()
    for (const ask of asks) {
      const row = await tools.tx.auditLog.findFirst({ where: { recordType: 'AgreedPriceAsk', recordId: ask.id, action: ASK_ANSWERED }, orderBy: { id: 'desc' }, select: { before: true, after: true } })
      const answer = (row?.after ?? {}) as { rowId?: string | null; rowVersion?: number | null }
      const before = beforeOf((row?.before as { was?: unknown } | null)?.was)
      if (!answer.rowId) throw stale()
      if (!before) throw new ConflictError(AGREED_WORDS.nothingBefore.en, AGREED_WORDS.nothingBefore.it)
      if (!put.has(answer.rowId)) {
        const stored = await tools.tx.agreedPrice.findUnique({ where: { id: answer.rowId }, select: PRICE_COLUMNS })
        if (!stored || stored.version !== answer.rowVersion) throw stale()
        let from = stored
        // The price that stood before is only ever taken over from the agreed one, with its own yes: first that price again, then the offer on it.
        if (before.standing) {
          const stood = await putPrice(tools, scope, from, backTo(before.standing), 'pricing.yesTakenBack')
          from = (await tools.tx.agreedPrice.findUnique({ where: { id: stood.id }, select: PRICE_COLUMNS }))!
        }
        await putPrice(tools, scope, from, before, 'pricing.yesTakenBack')
        put.add(answer.rowId)
      }
      const { count } = await tools.tx.agreedPriceAsk.updateMany({ where: { id: ask.id, version: ask.version, state: 'DONE' }, data: { state: 'OPEN', answeredAt: null, answeredById: null, updatedAt: tools.now, version: { increment: 1 } } })
      if (count !== 1) throw stale()
      tools.audit({ action: 'pricing.askOpenAgain', recordType: 'AgreedPriceAsk', recordId: ask.id, companyId: scope.companyId, before: { state: 'DONE' }, after: { state: 'OPEN' } })
    }
    if (asks.length === 0) throw new NothingChanged()
    return asks.length
  })
  return { undone: result ?? 0, sheet }
}

/** A price as the history kept it (`priceAudit`), or null: there was none. */
function beforeOf(value: unknown): StoredAgreed | null {
  if (value === null || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const text = (entry: unknown): string | null => {
    const plain = isMarkedJson(entry) ? entry.value : entry
    return typeof plain === 'string' ? plain : null
  }
  const day = (entry: unknown): Date | null => (typeof entry === 'string' ? new Date(entry) : null)
  const unitPrice = text(row.unitPrice)
  if (unitPrice === null || (row.state !== 'AGREED' && row.state !== 'OFFER')) return null
  const standing = text(row.standingPrice)
  return { unitPrice, state: row.state, agreedAt: day(row.agreedAt), agreedById: text(row.agreedById), standing: standing === null ? null : { price: standing, at: day(row.standingAgreedAt)!, byId: text(row.standingAgreedById)! } }
}
