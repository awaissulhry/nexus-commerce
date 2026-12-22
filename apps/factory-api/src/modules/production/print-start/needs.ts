import { can, NO_ROWS, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import type { Prisma } from '@nexus/factory-db'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { officePeopleWhoEach } from '../../../platform/auth/who-may'
import { countryOf } from '../../compliance/gates/facts'
import { missingFor } from '../../planning/readiness/missing'
import { SITE_COLUMNS } from '../../planning/store'
import { certificatesMissing } from '../../sales/confirm/ahead'
import { officeContextOf } from '../../sales/orders/access'
import { STANDING_PRINT } from './store'

/**
 * GET /production/print-start/needs — what the confirmed orders still lack before their print, for the person who solves it: the cards of Today.
 * The same facts as "Before it can print" on the order, turned round: one row for each thing, with the orders that wait for it.
 *
 *   CERTIFICATE   a product lacks what the law asks         who keeps the certificates
 *   PRODUCT       a product has no released version         who releases products
 *   MATERIAL      a material is short and nobody ordered it  who buys
 *
 * Only the person whose job it is gets it: somebody who may do everything (keeps the roles) is asked only when nobody else can. A row names an
 * order only within the reader's own reach of that right; never an amount.
 *
 * What STOPS the print is said to whoever starts it too, over the orders they may print: nobody reads "Print and start the work" for something
 * that cannot be printed. `maySolve` says if the row is theirs to solve; a reader who may not learns that it is missing, and nothing else of it.
 */
export const PRINT_NEEDS = ['CERTIFICATE', 'PRODUCT', 'MATERIAL'] as const
export type PrintNeed = (typeof PRINT_NEEDS)[number]
const RIGHT: Readonly<Record<PrintNeed, Permission>> = { CERTIFICATE: 'compliance.certificates.manage', PRODUCT: 'product.bom.release', MATERIAL: 'purchasing.manage' }
/** Who keeps the roles may do all of it, and is asked last. */
const KEEPS_ROLES: Permission = 'roles.assign'

/** The orders one read looks through, those with the nearest day first. */
export const NEED_ORDERS_MAX = 40

/**
 * What the print cannot start without: the certificate the law asks and a released version. A material that is short passes with a reason (./start).
 * Today asks it here to say what can be done now: the thing that stops the print, or the print.
 */
export const stopsThePrint = (kind: PrintNeed): boolean => kind !== 'MATERIAL'

export interface PrintNeedRow {
  readonly kind: PrintNeed
  /** The product (CERTIFICATE, PRODUCT) or the material. */
  readonly on: { readonly id: string; readonly name: string }
  /** MATERIAL: how much nobody ordered yet, with its unit. */
  readonly amount: { readonly quantity: string; readonly uom: string } | null
  readonly orders: { id: string; number: string }[]
  readonly count: number
  readonly stopsPrint: boolean
  readonly maySolve: boolean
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
  const held = PRINT_NEEDS.filter((kind) => can(actor, RIGHT[kind]))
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
    const rows: PrintNeedRow[] = []
    for (const kind of PRINT_NEEDS) {
      const own = mine.includes(kind) ? await within(RIGHT[kind]) : []
      const seen = new Set(own.map((order) => order.id))
      const others = stopsThePrint(kind) ? toPrint.filter((order) => !seen.has(order.id)) : []
      const solves = (order: OrderRow) => can(actor, RIGHT[kind], { companyId: order.companyId, partyId: order.partyId })
      for (const [maySolve, orders] of [[true, [...own, ...others.filter(solves)]], [false, others.filter((order) => !solves(order))]] as const) {
        if (orders.length > 0) rows.push(...(await NEEDS[kind](client, orders, now)).map((row) => ({ ...row, maySolve })))
      }
    }
    return { rows }
  })
}

/** The kinds nobody but those who keep the roles can solve. */
async function withoutOthers(client: Parameters<typeof officePeopleWhoEach>[0], tenantId: string, kinds: readonly PrintNeed[], now: Date): Promise<PrintNeed[]> {
  const asks = Object.fromEntries(kinds.map((kind) => [kind, (person: Actor) => can(person, RIGHT[kind]) && !can(person, KEEPS_ROLES)])) as Record<PrintNeed, (person: Actor) => boolean>
  const others = await officePeopleWhoEach(client, tenantId, asks, now)
  return kinds.filter((kind) => others[kind].length === 0)
}

/** A row before it is known who reads it. */
type Thing = Omit<PrintNeedRow, 'maySolve'>

/** One row for a thing, with every order that waits for it. */
class Rows {
  private readonly found = new Map<string, { readonly row: Omit<Thing, 'orders' | 'count' | 'amount' | 'stopsPrint'>; amount: PrintNeedRow['amount']; readonly orders: Map<string, string> }>()
  add(kind: PrintNeed, on: PrintNeedRow['on'], order: Pick<OrderRow, 'id' | 'number'>, amount: PrintNeedRow['amount'] = null): void {
    const known = this.found.get(on.id) ?? { row: { kind, on }, amount: null, orders: new Map<string, string>() }
    known.orders.set(order.id, order.number)
    if (amount) known.amount = known.amount && known.amount.uom === amount.uom ? { ...amount, quantity: new Dec(known.amount.quantity).plus(amount.quantity).toFixed() } : amount
    this.found.set(on.id, known)
  }
  all(): Thing[] {
    return [...this.found.values()].map(({ row, amount, orders }) => ({ ...row, amount, orders: [...orders].map(([id, number]) => ({ id, number })), count: orders.size, stopsPrint: stopsThePrint(row.kind) }))
  }
}

type Client = Parameters<Parameters<CommandCaller['withClient']>[0]>[0]
const NEEDS: Readonly<Record<PrintNeed, (client: Client, orders: readonly OrderRow[], now: Date) => Promise<Thing[]>>> = {
  async CERTIFICATE(client, orders, now) {
    const rows = new Rows()
    for (const order of orders) {
      const lines = order.lines.map((line) => ({ styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.sizes.map((size) => size.size) }))
      for (const missing of await certificatesMissing(client, { id: order.id, companyId: order.companyId, destination: countryOf(order.shipTo) }, lines, now)) rows.add('CERTIFICATE', { id: missing.style.id, name: missing.style.name?.trim() || missing.style.code }, order)
    }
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
  async MATERIAL(client, orders) {
    const rows = new Rows()
    const numbers = new Map(orders.map((order) => [order.id, order]))
    if (numbers.size === 0) return []
    for (const site of await client.site.findMany({ where: { status: 'ACTIVE', companyId: { in: [...new Set(orders.map((order) => order.companyId))] } }, select: SITE_COLUMNS, orderBy: { code: 'asc' } })) {
      for (const answer of await missingFor(client, site, { orderIds: [...numbers.keys()] })) {
        if (!answer.planned || !answer.orderId) continue
        for (const row of answer.materials) if (new Dec(row.toOrder).gt(0)) rows.add('MATERIAL', { id: `${row.item.id}${row.colour ? `:${row.colour.id}` : ''}`, name: [row.item.name, row.colour?.name].filter(Boolean).join(' · ') }, numbers.get(answer.orderId)!, { quantity: row.toOrder, uom: row.uom })
      }
    }
    return rows.all()
  },
}
