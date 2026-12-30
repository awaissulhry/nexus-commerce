import type { Prisma } from '@nexus/factory-db'
import { saidOf, inWords, DomainError, type Issue } from '@nexus/factory-domain/core/errors'
import { anyOf, can, type Actor, type WhereClause } from '@nexus/factory-domain/core/permissions'
import { isRowWarning, type RowIssue, type RowValues } from '@nexus/factory-domain/imports/importer'
import { groupOrders, orderImporter, type ImportOrder } from '@nexus/factory-domain/sales/order-import/importer'
import { isPriorityLevel } from '@nexus/factory-domain/sales/orders-depth/rules'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandTools, CommandTx } from '../../../core/command'
import { styleBrandWhere } from '../../product/styles/store'
import { agreedOnBasis } from '../../pricing/on-basis'
import { quotePartyOf } from '../quotes/store'
import type { CheckRow, ImportAdapter } from '../../../platform/imports/registry'
import { kitCheckOf, makeManualOrderInCommand, planManualOrder, type ManualOrderBody } from '../orders/manual'
import { seasonByCode } from '../seasons/store'
import { sizeKept } from '@nexus/factory-domain/product/sizes/read'

/**
 * The sheet import of sales orders (B-W2b-303; SAL-215; factory-domain sales/order-import; platform/imports): the importer
 * `sales.orders` with its adapter.
 *
 *   authorize  a company's import only (an order is a company's).
 *   load       none: every row is a new order line (an order imported before is the check's: its PO number).
 *   check      the rows grouped into orders (one per `order` reference: its header cells agree); per order the customer (by
 *              code, a customer of the company, orders.manage over it), the season (an OPEN season of the company by code),
 *              the priority, an order of the customer with the same PO number already there (owr-b-67, BLOCKS.md A7: a WARNING,
 *              code ORDER_PO_USED — "Import anyway…" with a reason passes it; the order's other checks still run), and the whole order judged as
 *              the office's "Confirm order" judges it (orders/manual.ts planManualOrder: the customer's hold and PO rule, its
 *              addresses, each style, colour and size offered, list prices, the line rules) — every problem lands on the rows
 *              of that order. The dry run runs it for the person who started the job, each apply batch again for the person
 *              who applies.
 *   write      the apply is ONE batch (one command): the batch's check keeps the orders it passed (a warned one too), and an
 *              order's FIRST row's write makes that order with the office's own work (makeManualOrderInCommand, credit step
 *              ORDER: its credit check and a SALES_ORDER rule may make an order wait, asked by the person who applied) — so an
 *              order whose rows the platform skips (owr-b-67: a warning not overridden) is never made; each row answers the
 *              order line it went to. Every written order or none.
 *
 * Running and applying it needs orders.manage (with imports.run / imports.apply); seeing its plans orders.view. The registry
 * lists this adapter, so it imports only the registry's types (no load-order cycle).
 */

const text = (value: unknown): string | null => (value === undefined || value === null || String(value).trim() === '' ? null : String(value).trim())

interface PassedOrder {
  readonly order: ImportOrder
  readonly body: ManualOrderBody
}
/** owr-s2-ov3: the plan's stops that are the customer's (said on its column). */
const CUSTOMER_STOPS: ReadonlySet<string> = new Set(['PARTY_BLOCKED', 'PARTY_ARCHIVED', 'ACCOUNT_ON_HOLD'])

/** owr-b-67 (A7): the warning's code — an order of the customer with this PO number is there already. */
export const ORDER_PO_USED = 'ORDER_PO_USED'
const PASSED = new WeakMap<object, PassedOrder[]>()
/** The batch's writes so far: who asked (read once), the orders made (by reference) and their lines (by lineKey). */
interface Made {
  readonly requesterId: string | null
  readonly orders: Set<string>
  readonly lines: Map<string, string>
}
const MADE = new WeakMap<object, Made>()
/** Any issue of these rows refuses the order (a warning does not: the platform decides on it). */
const refusedAt = (answers: readonly RowIssue[][], at: readonly number[]): boolean => at.some((index) => answers[index]!.some((issue) => !isRowWarning(issue)))

/** The row key the write finds its line by: order reference, style, colour (folded). */
const lineKey = (reference: string, style: string, colour: string): string => `${reference}\u0000${style.toUpperCase()}\u0000${colour.trim().toLowerCase()}`

async function checkOrders(client: CommandTx, rows: readonly CheckRow[], companyId: string, actor: Actor): Promise<RowIssue[][]> {
  const values = rows.map((row): RowValues => ({ ...row.key, ...row.values }))
  const grouped = groupOrders(rows.map((row, index) => ({ rowNumber: row.rowNumber, values: values[index]! })))
  const answers = grouped.issues.map((list) => [...list])
  const indexOf = new Map(rows.map((row, index) => [row.rowNumber, index]))
  const now = new Date()
  const passed: PassedOrder[] = []
  for (const order of grouped.orders) {
    const at = order.rowNumbers.map((number) => indexOf.get(number)!)
    const all = (issue: RowIssue) => at.forEach((index) => answers[index]!.push(issue))
    if (refusedAt(answers, at)) continue
    const code = text(order.header.customer) ?? ''
    const party = await client.party.findFirst({ where: { code: { equals: code, mode: 'insensitive' }, OR: [{ companyId: null }, { companyId }] }, select: { id: true, code: true, roles: true, teamPartyId: true /* s2-lines-tabs */ } })
    // A customer whose orders this person does not see is one nobody has.
    if (!party || !can(actor, ORDERS_VIEW, { companyId, partyId: party.id })) {
      all({ column: 'customer', ...inWords(`No customer ${code} in this company.`, `In questa società non c’è il cliente ${code}.`) })
      continue
    }
    if (!can(actor, ORDERS_MANAGE, { companyId, partyId: party.id })) {
      all({ column: 'customer', ...inWords(`Making orders for ${party.code} needs the right to work on sales orders over it.`, `Per fare ordini per ${party.code} ti serve il diritto di lavorare ai suoi ordini di vendita.`) })
      continue
    }
    const seasonCode = text(order.header.season)
    let seasonId: string | null = null
    if (seasonCode !== null) {
      const season = await seasonByCode(client, companyId, seasonCode)
      if (!season) all({ column: 'season', ...inWords(`No season ${seasonCode} in this company.`, `In questa società non c’è la stagione ${seasonCode}.`) })
      else if (season.status !== 'OPEN') all({ column: 'season', ...inWords(`Season ${season.code} is closed: name an open season.`, `La stagione ${season.code} è chiusa: scrivine una aperta.`) })
      else seasonId = season.id
    }
    const priority = text(order.header.priority)
    if (priority !== null && !isPriorityLevel(priority)) all({ column: 'priority', ...inWords('LOW, NORMAL, HIGH or URGENT.', 'Scrivi LOW, NORMAL, HIGH o URGENT.') })
    const customerRef = text(order.header.customerPo)
    if (customerRef !== null) {
      const twin = await client.salesOrder.findFirst({ where: { companyId, partyId: party.id, customerRef: { equals: customerRef, mode: 'insensitive' }, status: { not: 'CANCELLED' } }, select: { number: true } })
      // owr-b-67 (A7): a WARNING ("Import anyway…" with a reason passes it), the same words as the refusal it was
      if (twin) {
        const en = `${party.code}'s order ${customerRef} is ${twin.number} already: the sheet was imported before, or the customer's order number is another order's.`
        const it = `L’ordine ${customerRef} di ${party.code} c’è già: è ${twin.number}. Il foglio è già stato importato, oppure questo numero d’ordine del cliente è di un altro ordine.`
        all({ column: 'customerPo', code: ORDER_PO_USED, overridable: true, message: en, words: { en, it } })
      }
    }
    if (refusedAt(answers, at)) continue
    // Each line: the style by code, the colourway by code or name (as the office picks them). The customer's own and its team's are the order's to
    // take (the rule PRIVATE_LABEL), also for who reaches the customer and not its team; any other customer's is one nobody has.
    const own = [party.id, ...(party.teamPartyId ? [party.teamPartyId] : [])]
    const reached = anyOf([styleBrandWhere(actor, ORDERS_VIEW) as WhereClause, { brandPartyId: { in: own } }]) as Prisma.StyleWhereInput
    // The file's prices are without VAT, as those that are typed: a private customer's order takes them with theirs.
    const buyer = order.lines.some((line) => line.unitPrice !== null) ? await quotePartyOf(client, party.id, now, companyId) : null
    const lines: ManualOrderBody['lines'][number][] = []
    for (const line of order.lines) {
      const rowsOf = line.sizes.map((size) => indexOf.get(size.rowNumber)!)
      const style = await client.style.findFirst({ where: { AND: [{ code: { equals: line.style, mode: 'insensitive' }, OR: [{ companyId: null }, { companyId }] }, reached] }, select: { id: true, code: true } })
      if (!style) {
        rowsOf.forEach((index) => answers[index]!.push({ column: 'style', ...inWords(`No style ${line.style} in this company.`, `In questa società non c’è il modello ${line.style}.`) }))
        continue
      }
      // s2-lines-tabs (the brand wall, D7): everyone's colours and this customer's own (or its team's: the rule PRIVATE_LABEL); a colour made
      // for another customer reads as no colour of the style.
      const colourways = await client.colourway.findMany({ where: { styleId: style.id, status: 'ACTIVE', OR: [{ brandPartyId: null }, { brandPartyId: { in: own } }] }, select: { id: true, code: true, name: true } })
      const colourway = colourways.find((row) => row.code.toLowerCase() === line.colour.toLowerCase()) ?? colourways.find((row) => row.name.toLowerCase() === line.colour.toLowerCase())
      if (!colourway) {
        rowsOf.forEach((index) => answers[index]!.push({ column: 'colour', ...inWords(`${style.code} has no active colour ${line.colour}.`, `${style.code} non ha il colore attivo ${line.colour}.`) }))
        continue
      }
      lines.push({ styleId: style.id, colourwayId: colourway.id, sizes: line.sizes.map((size) => ({ size: sizeKept(size.size), quantity: size.quantity })), ...(line.unitPrice !== null ? { unitPrice: buyer ? agreedOnBasis(line.unitPrice, buyer.profile?.taxMode ?? null, buyer) : line.unitPrice } : {}), ...(line.note !== null ? { note: line.note } : {}) })
    }
    if (refusedAt(answers, at)) continue
    const body: ManualOrderBody = {
      companyId,
      partyId: party.id,
      customerRef,
      requestedDate: text(order.header.requestedDate),
      promiseDate: text(order.header.promiseDate),
      seasonId,
      priorityLevel: priority !== null && isPriorityLevel(priority) ? priority : 'NORMAL',
      urgentReason: text(order.header.urgentReason),
      internalNote: `Imported from a sheet (order ${order.reference}).`,
      lines,
    }
    // The office's own judgement of the whole order (planManualOrder): its problems on the order's rows. owr-s2-ov3 (BLOCKS A15, A16):
    // a blocked, archived or held customer is a problem of the plan now (the kit's; the import sends no override: it still refuses), said
    // on the customer column of every row of the order as before.
    try {
      const plan = await planManualOrder(client, body, now, null)
      if (Array.isArray(plan)) {
        for (const issue of plan as Issue[]) {
          if (CUSTOMER_STOPS.has(kitCheckOf(issue)?.code ?? '')) {
            all({ column: 'customer', ...saidOf(issue) })
            continue
          }
          const lineAt = /^body\/lines\/(\d+)/.exec(issue.path)
          const targets = lineAt ? order.lines[Number(lineAt[1])]!.sizes.map((size) => indexOf.get(size.rowNumber)!) : at
          targets.forEach((index) => answers[index]!.push(saidOf(issue)))
        }
        continue
      }
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
      all({ column: 'customer', message: error.message })
      continue
    }
    passed.push({ order, body })
  }
  PASSED.set(client, passed)
  return answers
}

export const orderImportAdapter: ImportAdapter = Object.freeze({
  importer: orderImporter,
  permission: ORDERS_MANAGE,
  viewPermission: ORDERS_VIEW,

  authorize(_actor, job) {
    const issues: Issue[] = []
    if (job.companyId === null) issues.push({ path: 'companyId', ...inWords('Orders are imported for one company: start the import for that company.', 'Gli ordini si importano per una società: comincia l’importazione per quella.') })
    return issues
  },

  load: async () => [],

  async check(client, rows, scope, actor) {
    if (scope.companyId === null) return rows.map(() => [{ message: 'Orders are imported for one company: start the import for that company.' }])
    return checkOrders(client, rows, scope.companyId, actor)
  },

  async write(tools: CommandTools, row) {
    if (row.action !== 'CREATE') throw new Error('The order import only makes new orders.')
    const passed = PASSED.get(tools.tx)
    if (!passed || passed.length === 0) throw new Error('The order sheet was not checked in this batch: apply it again.')
    let made = MADE.get(tools.tx)
    if (!made) {
      const job = tools.record?.id ? await tools.tx.importJob.findUnique({ where: { id: tools.record.id }, select: { applyRequestedById: true, createdById: true } }) : null
      made = { requesterId: job?.applyRequestedById ?? job?.createdById ?? null, orders: new Set(), lines: new Map() }
      MADE.set(tools.tx, made)
    }
    // owr-b-67 (A7): this row's order, made on its first written row (an order whose rows are skipped is never made)
    const reference = String(row.key.order)
    const entry = passed.find((candidate) => candidate.order.reference === reference)
    if (entry && !made.orders.has(reference)) {
      made.orders.add(reference)
      const outcome = await makeManualOrderInCommand(tools, entry.body, null, 'ORDER', { requesterId: made.requesterId })
      const lines = await tools.tx.salesOrderLine.findMany({ where: { orderId: outcome.orderId }, select: { id: true, seq: true }, orderBy: { seq: 'asc' } })
      entry.order.lines.forEach((line, index) => {
        const written = lines.find((candidate) => candidate.seq === (index + 1) * 10)
        if (written) made!.lines.set(lineKey(entry.order.reference, line.style, line.colour), written.id)
      })
      tools.audit({ action: 'orders.imported', recordType: 'SalesOrder', recordId: outcome.orderId, companyId: entry.body.companyId, after: { importJobId: tools.record?.id ?? null, reference: entry.order.reference, number: outcome.number, rows: entry.order.rowNumbers.length } })
    }
    const lineId = made.lines.get(lineKey(reference, String(row.key.style), String(row.key.colour)))
    if (!lineId) throw new Error(`Row of order ${String(row.key.order)} was not in an order the check passed: apply it again.`)
    return { recordId: lineId }
  },
} satisfies ImportAdapter)
