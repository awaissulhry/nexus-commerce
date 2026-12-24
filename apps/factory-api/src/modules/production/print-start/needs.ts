import { can, NO_ROWS, reachesEveryParty, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import type { Prisma } from '@nexus/factory-db'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { CHECK_CLASS, stopsThePrint, type PrintCheckCode } from '@nexus/factory-domain/production/print-start/checks'
import { askWords } from '@nexus/factory-domain/production/print-start/customer-asks'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { ASK_RULES, type Words } from '@nexus/factory-domain/sales/change-requests/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { rolesThatMay, type NamedRole } from '../../../platform/auth/roles/who'
import { KEEPS_ROLES, officePeopleWhoEach } from '../../../platform/auth/who-may'
import { countryOf } from '../../compliance/gates/facts'
import { lyingAt } from '../../inventory/stock-now/lying'
import { coversOf, whoseTurn } from '../../planning/readiness/cover'
import { missingFor } from '../../planning/readiness/missing'
import { livePlanOf } from '../../planning/readiness/service'
import { SITE_COLUMNS } from '../../planning/store'
import { certificatesMissing } from '../../sales/confirm/ahead'
import { officeContextOf } from '../../sales/orders/access'
import { openAsksOf, STANDING_PRINT } from './store'

/**
 * GET /production/print-start/needs — what the confirmed orders still lack before their print, for the person who solves it: the cards of Today.
 * The same facts as "Before it can print" on the order, turned round: one row for each thing, with the orders that wait for it.
 *
 *   CERTIFICATE   a product lacks what the law asks         who keeps the certificates
 *   PROTECTION    nobody said yet if a product protects its rider  who may edit products
 *   PRODUCT       a product has no released version         who releases products
 *   MATERIAL      a material is short and still to buy (planning/readiness/cover),  who buys
 *                 or it stands on an order that nobody sent yet (`written`); one row for each plant
 *   CUSTOMER_ASKS the customer asked for something else and nobody settled it: who answers it (each kind of wish has its own right). They have the
 *                 wish on Today already, so it is said here only to who starts the work.
 *
 * Only the person whose job it is gets it: somebody who may do everything (keeps the roles) is asked only when nobody else can. A row names an
 * order only within the reader's own reach of that right; never an amount.
 *
 * What STOPS the print is said to whoever starts it too, over the orders they may print: nobody reads "Print and start the work" for something
 * that cannot be printed. `maySolve` says if the row is theirs to solve; a reader who may not learns that it is missing and which role solves it,
 * and nothing else of it.
 */
export const PRINT_NEEDS = ['CUSTOMER_ASKS', 'PROTECTION', 'CERTIFICATE', 'PRODUCT', 'MATERIAL'] as const
export type PrintNeed = (typeof PRINT_NEEDS)[number]
const RIGHT: Readonly<Record<Exclude<PrintNeed, 'CUSTOMER_ASKS'>, Permission>> = { PROTECTION: 'product.styles.manage', CERTIFICATE: 'compliance.certificates.manage', PRODUCT: 'product.bom.release', MATERIAL: 'purchasing.manage' }
type Solved = keyof typeof RIGHT
const SOLVED = PRINT_NEEDS.filter((kind): kind is Solved => kind !== 'CUSTOMER_ASKS')

/** The orders one read looks through, those with the nearest day first. */
export const NEED_ORDERS_MAX = 40

/** What the print's own checks call each of them: Today says what stops the print by the same rule as the order's page (a short material passes with a reason). */
const CHECK = { CUSTOMER_ASKS: 'CUSTOMER_ASKS', PROTECTION: 'PROTECTION_NOT_SAID', CERTIFICATE: 'CERTIFICATE', PRODUCT: 'REVISION', MATERIAL: 'MATERIAL' } as const satisfies Record<PrintNeed, PrintCheckCode>
const stops = (kind: PrintNeed): boolean => stopsThePrint({ code: CHECK[kind], class: CHECK_CLASS[CHECK[kind]] })

export interface PrintNeedRow {
  readonly kind: PrintNeed
  /** The product (PROTECTION, CERTIFICATE, PRODUCT) or the material. */
  readonly on: { readonly id: string; readonly name: string }
  /** CUSTOMER_ASKS: the wish in both languages (`on` is the wish); null: the kind says it. */
  readonly said: Words | null
  /** MATERIAL: it stands on this order of ours, which did not go to the supplier yet; null: nobody ordered it. */
  readonly written: { readonly id: string; readonly number: string } | null
  /** MATERIAL: how much of it is not on its way, with its unit. */
  readonly amount: { readonly quantity: string; readonly uom: string } | null
  readonly orders: { id: string; number: string }[]
  readonly count: number
  readonly stopsPrint: boolean
  readonly maySolve: boolean
  /** The roles that solve it, by name, where the reader may not; none: nobody can yet. */
  readonly solvedBy: NamedRole[]
}

const COLUMNS = { company: 'companyId', party: 'partyId' } as const
const ORDER_COLUMNS = {
  id: true,
  number: true,
  companyId: true,
  partyId: true,
  shipTo: true,
  lines: { where: { takenOut: false, closedShortAt: null, kind: { not: 'FEE' } }, select: { styleId: true, styleRevisionId: true, colourwayId: true, sizes: { select: { size: true } } } },
} as const satisfies Prisma.SalesOrderSelect
type OrderRow = { readonly id: string; readonly number: string; readonly companyId: string; readonly partyId: string; readonly shipTo: unknown; readonly lines: readonly { readonly styleId: string; readonly styleRevisionId: string | null; readonly colourwayId: string; readonly sizes: readonly { readonly size: string }[] }[] }

export async function printNeeds(caller: CommandCaller): Promise<{ rows: PrintNeedRow[] }> {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  const held = SOLVED.filter((kind) => can(actor, RIGHT[kind]))
  const prints = can(actor, PRODUCTION_PRINT_START)
  if (held.length === 0 && !prints) return { rows: [] }
  return caller.withClient(async (client) => {
    const mine = can(actor, KEEPS_ROLES) ? await withoutOthers(client, context.tenantId, held, now) : held
    const within = async (right: Permission): Promise<OrderRow[]> => {
      const reach = scopeWhere(actor, right, COLUMNS)
      if (reach === NO_ROWS) return []
      return client.salesOrder.findMany({
        where: { AND: [reach as Prisma.SalesOrderWhereInput, { status: 'CONFIRMED', prints: { none: STANDING_PRINT } }] },
        orderBy: [{ promiseDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
        take: NEED_ORDERS_MAX,
        select: ORDER_COLUMNS,
      })
    }
    const toPrint = prints ? await within(PRODUCTION_PRINT_START) : []
    const rows: Writable[] = []
    const answers = new Map<string, Permission>()
    const asks = await openAsksOf(client, toPrint.map((order) => order.id))
    for (const order of toPrint) {
      for (const ask of asks.get(order.id) ?? []) {
        answers.set(ask.id, ASK_RULES[ask.kind].answeredWith)
        const maySolve = can(actor, ASK_RULES[ask.kind].answeredWith, { companyId: order.companyId, partyId: order.partyId })
        rows.push({ kind: 'CUSTOMER_ASKS', on: { id: ask.id, name: '' }, said: askWords(ask), written: null, amount: null, orders: [{ id: order.id, number: order.number }], count: 1, stopsPrint: stops('CUSTOMER_ASKS'), maySolve, solvedBy: [] })
      }
    }
    const whole = (site: { readonly id: string; readonly companyId: string }): boolean => reachesEveryParty(actor, PURCHASING_VIEW, { companyId: site.companyId, siteId: site.id })
    for (const kind of SOLVED) {
      const own = mine.includes(kind) ? await within(RIGHT[kind]) : []
      const seen = new Set(own.map((order) => order.id))
      const others = stops(kind) ? toPrint.filter((order) => !seen.has(order.id)) : []
      const solves = (order: OrderRow) => can(actor, RIGHT[kind], { companyId: order.companyId, partyId: order.partyId })
      for (const [maySolve, orders] of [[true, [...own, ...others.filter(solves)]], [false, others.filter((order) => !solves(order))]] as const) {
        if (orders.length > 0) rows.push(...(await NEEDS[kind](client, orders, now, whole)).map((row) => ({ ...row, maySolve, solvedBy: [] })))
      }
    }
    const companies = new Map(toPrint.map((order) => [order.id, order.companyId]))
    // Which right solves it: of a wish its own, of the rest the one of its kind.
    const told = rows.flatMap((row) => {
      const [order] = row.orders
      const companyId = order ? companies.get(order.id) : undefined
      return row.maySolve || companyId === undefined ? [] : [{ row, companyId, right: row.kind === 'CUSTOMER_ASKS' ? answers.get(row.on.id)! : RIGHT[row.kind] }]
    })
    const named = await rolesThatMay(client, told, now)
    for (const { row, right, companyId } of told) row.solvedBy = named(right, companyId)
    return { rows }
  })
}

/** The kinds nobody but those who keep the roles can solve. */
async function withoutOthers(client: Parameters<typeof officePeopleWhoEach>[0], tenantId: string, kinds: readonly Solved[], now: Date): Promise<Solved[]> {
  const asks = Object.fromEntries(kinds.map((kind) => [kind, (person: Actor) => can(person, RIGHT[kind]) && !can(person, KEEPS_ROLES)])) as Record<Solved, (person: Actor) => boolean>
  const others = await officePeopleWhoEach(client, tenantId, asks, now)
  return kinds.filter((kind) => others[kind].length === 0)
}

type Writable = Omit<PrintNeedRow, 'solvedBy'> & { solvedBy: NamedRole[] }

/** A row before it is known who reads it. */
type Thing = Omit<PrintNeedRow, 'maySolve' | 'solvedBy'>

/** One row for a thing, with every order that waits for it. */
class Rows {
  private readonly found = new Map<string, { readonly row: Pick<Thing, 'kind' | 'on' | 'written'>; amount: PrintNeedRow['amount']; readonly orders: Map<string, string> }>()
  add(kind: Solved, on: PrintNeedRow['on'], order: Pick<OrderRow, 'id' | 'number'>, amount: PrintNeedRow['amount'] = null, written: PrintNeedRow['written'] = null): void {
    const known = this.found.get(on.id) ?? { row: { kind, on, written }, amount: null, orders: new Map<string, string>() }
    known.orders.set(order.id, order.number)
    if (amount) known.amount = known.amount && known.amount.uom === amount.uom ? { ...amount, quantity: new Dec(known.amount.quantity).plus(amount.quantity).toFixed() } : amount
    this.found.set(on.id, known)
  }
  all(): Thing[] {
    return [...this.found.values()].map(({ row, amount, orders }) => ({ ...row, said: null, amount, orders: [...orders].map(([id, number]) => ({ id, number })), count: orders.size, stopsPrint: stops(row.kind) }))
  }
}

type Client = Parameters<Parameters<CommandCaller['withClient']>[0]>[0]
/** `whole`: the reader reaches every customer and supplier at the site, so a purchase order may be named to them. */
const NEEDS: Readonly<Record<Solved, (client: Client, orders: readonly OrderRow[], now: Date, whole: (site: { readonly id: string; readonly companyId: string }) => boolean) => Promise<Thing[]>>> = {
  async CERTIFICATE(client, orders, now) {
    const rows = new Rows()
    for (const order of orders) {
      const lines = order.lines.map((line) => ({ styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.sizes.map((size) => size.size) }))
      for (const missing of await certificatesMissing(client, { id: order.id, companyId: order.companyId, destination: countryOf(order.shipTo) }, lines, now)) if (!missing.notSaid) rows.add('CERTIFICATE', { id: missing.style.id, name: missing.style.name?.trim() || missing.style.code }, order)
    }
    return rows.all()
  },
  async PROTECTION(client, orders) {
    const styleIds = [...new Set(orders.flatMap((order) => order.lines.map((line) => line.styleId)))]
    if (styleIds.length === 0) return []
    const open = new Map((await client.style.findMany({ where: { id: { in: styleIds }, protectionSaid: false }, select: { id: true, code: true, name: true } })).map((style) => [style.id, style.name?.trim() || style.code]))
    const rows = new Rows()
    for (const order of orders) for (const line of order.lines) if (open.has(line.styleId)) rows.add('PROTECTION', { id: line.styleId, name: open.get(line.styleId)! }, order)
    return rows.all()
  },
  async PRODUCT(client, orders) {
    const styleIds = [...new Set(orders.flatMap((order) => order.lines.map((line) => line.styleId)))]
    if (styleIds.length === 0) return []
    const released = new Set((await client.styleRevision.findMany({ where: { styleId: { in: styleIds }, status: 'RELEASED' }, select: { styleId: true }, distinct: ['styleId'] })).map((row) => row.styleId))
    const open = new Map((await client.style.findMany({ where: { id: { in: styleIds.filter((id) => !released.has(id)) } }, select: { id: true, code: true, name: true } })).map((style) => [style.id, style.name?.trim() || style.code]))
    const rows = new Rows()
    for (const order of orders) for (const line of order.lines) if (open.has(line.styleId)) rows.add('PRODUCT', { id: line.styleId, name: open.get(line.styleId)! }, order)
    return rows.all()
  },
  async MATERIAL(client, orders, _now, whole) {
    const rows = new Rows()
    const sites = new Map<string, string>()
    const numbers = new Map(orders.map((order) => [order.id, order]))
    if (numbers.size === 0) return []
    for (const site of await client.site.findMany({ where: { status: 'ACTIVE', companyId: { in: [...new Set(orders.map((order) => order.companyId))] } }, select: SITE_COLUMNS, orderBy: { code: 'asc' } })) {
      const live = await livePlanOf(client, site)
      // What is still to buy of it for all the orders of the site: goods that are here and wait for their test are not ordered a second time.
      const covers = coversOf(live, await lyingAt(client, site.id, { itemId: { in: [...new Set(live.plan.requirements.map((line) => line.itemId))] } }))
      const turns = whoseTurn(live, covers)
      for (const answer of await missingFor(client, site, { orderIds: [...numbers.keys()] }, live)) {
        if (!answer.planned || !answer.orderId) continue
        for (const row of answer.materials) {
          const key = `${row.item.id}|${row.colour?.id ?? ''}`
          const cover = covers.get(key)
          if (!cover) continue
          // Somebody wrote the order and did not send it: said, or it is forgotten. One that waits for a yes waits for that person.
          const written = new Dec(cover.toBuy).gt(0) || !whole(site) ? null : (cover.orders.find((order) => !order.waitsYes) ?? null)
          // For this order: what is here and waits for its check goes to who needs it first, so only the others are named.
          const quantity = (turns.get(key) ?? []).filter((turn) => turn.orderId === answer.orderId && !turn.sample).reduce((sum, turn) => sum.plus(written ? turn.written : turn.toBuy), new Dec(0))
          const name = [row.item.name, row.colour?.name].filter(Boolean).join(' · ')
          if (quantity.gt(0)) rows.add('MATERIAL', { id: [row.item.id, row.colour?.id ?? '', site.id].join(':'), name }, numbers.get(answer.orderId)!, { quantity: quantity.toFixed(4), uom: row.uom }, written ? { id: written.id, number: written.number } : null)
        }
      }
      for (const row of rows.all()) sites.set(row.on.id, sites.get(row.on.id) ?? site.name)
    }
    // Two plants miss the same thing: each buys its own, so each has its row and its name.
    const thing = (id: string): string => id.slice(0, id.lastIndexOf(':'))
    const all = rows.all()
    return all.map((row) => (all.some((other) => other !== row && thing(other.on.id) === thing(row.on.id)) ? { ...row, on: { ...row.on, name: `${row.on.name} · ${sites.get(row.on.id)}` } } : row))
  },
}
