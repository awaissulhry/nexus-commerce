import type { Uom } from '@nexus/factory-db'
import { inWords, ConflictError, ForbiddenError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { baseQuantityOf } from '@nexus/factory-domain/inventory/ledger/units'
import { INVENTORY_RESERVE } from '@nexus/factory-domain/inventory/reservations/permissions'
import {
  isOpenOrder,
  isOpenWorkOrder,
  kindFor,
  MAX_RESERVATION_LINES,
  heldLotWarning,
  heldLotWords,
  otherWorkOf,
  releaseReasonProblem,
  releaseRefusal,
  reserveRefusals,
  type OtherWorkStock,
  type ReservationKind,
  type ReserveRequest,
} from '@nexus/factory-domain/inventory/reservations/rules'
import { isHeld, type LotQualityStatus } from '@nexus/factory-domain/inventory/stock/overview'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { passChecks } from '../../../platform/overrides/overrides'
import { actorOf, type OfficeContext } from '../../../core/context'
import { officeContextOf, siteFor, assertWholeWarehouse, assertWholeAnywhere, placeOf } from '../ledger/access'
import { cellCustomerOf } from '../trace/customer'
import { itemUnitsOf, readHides, readItems, readLots, type HideRow, type ItemRow, type LotRow } from '../issue/store'
import { viewsOf, type ReservationView } from './read'
// B-W2b-100: one shade lot per order (SCM-206).
import { asksOneShadePerOrder, shadeRefusal, type ShadeFacts } from '@nexus/factory-domain/inventory/reservations/shade'
import { heldShades, shadeFactsOf, shadeOverrideOf, shadeRuleFor } from './shade'
import { demandWords, lockReservations, otherWorkFor, readKeyFacts, reserveKeyOf, RESERVATION_COLUMNS, type ReserveKey } from './store'
import { walledLotIds } from '../trace/wall' // FR-1g

/**
 * Reserve and release (B-W2a-11; SCM-205, SCM-209, SCM-210; design warehouse.stock "Reserved", warehouse.hides "Reserve to
 * a work order…", production.workorders "Reserve leather…"). Office only, inventory.reserve at the site. Each is ONE
 * command():
 *
 *   reserve   for ONE demand — a work order of the site that is still open (DRAFT, RELEASED, IN_PROGRESS, ON_HOLD) or a
 *             line of an open sales order of the site's company made here — one or more lines: a named hide (whole, HIDE),
 *             an area of leather from a lot or from any lot of a colour (AREA), a quantity of anything else from a lot or
 *             any lot (QUANTITY). Under the reserve lock of each item and colour (store.ts) every line is checked against
 *             what is available now (on hand − held − reserved, for the item and colour and for its lot) and against the
 *             lines before it; a refusal is a 409 whose issues name each line (`body/lines/<i>/refusal/<CODE>`). A work
 *             order that plans its materials takes only those (item and colour). The need date defaults to the work
 *             order's due date, the order line's promised (else requested) date.
 *   release   one or many reservations (each with the version read), with the reason (SCM-210): ACTIVE → RELEASED, by
 *             whom and when; what they still held is available again. An ISSUED or RELEASED one is a 409 in words.
 *
 * Audit rows per reservation; events `inventory.reserved`, `inventory.reservations_released`. The database (the
 * …_stock_plan_w2a_guards trigger, one ACTIVE reservation per hide) stays the last word.
 */

export interface ReserveLineInput {
  readonly itemId?: string | undefined
  readonly itemColourId?: string | null | undefined
  readonly lotId?: string | undefined
  readonly hideId?: string | undefined
  readonly quantity?: string | undefined
  readonly uom?: Uom | undefined
  readonly baseQuantity?: string | undefined
  /** B-W2b-GB29 (G226): the work order's cell (size) a split by garment holds it for; only with a work order demand. */
  readonly workOrderSizeId?: string | undefined
}

export interface ReserveInput {
  readonly siteId: string
  readonly workOrderId?: string | undefined
  readonly salesOrderLineId?: string | undefined
  readonly needDate?: string | undefined
  readonly note?: string | null | undefined
  /** B-W2b-100: hides of another shade lot reserved anyway, with this reason (inventory.shade.override). */
  readonly shadeOverrideReason?: string | undefined
  readonly lines: readonly ReserveLineInput[]
  /** owr-ov-ffloor (BLOCKS F31): a lot that is not released earmarked anyway, with the reason (LOT_HELD). */
  readonly override?: OverrideInput | undefined
}

export class ReservationRefusedError extends ConflictError {
  override name = 'ReservationRefusedError'
  override readonly issues: readonly Issue[]
  constructor(message: string, issues: readonly Issue[], it?: string) {
    super(message, it ?? issues.find((issue) => issue.message === message)?.words?.it)
    this.issues = issues
  }
}

interface Resolved {
  readonly index: number
  readonly item: ItemRow
  readonly itemColourId: string | null
  readonly lot: LotRow | null
  readonly hide: HideRow | null
  readonly kind: ReservationKind
  /** Base unit; a hide's is read from the ledger under the lock. */
  readonly baseQuantity: string | null
}

const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'

/**
 * The lines' rows (item, colour, lot, hide) and their shape problems; quantities sized to the base unit. FR-1g (the brand wall): a
 * lot of a customer's own material the caller does not reach (another customer's), and its hides, answer as a wrong id. Defence in
 * depth: with FR-1f (#3363) the route is for people whole at the site, so it walls through the pick lists' reserve (reserveAt) and
 * the reception report; a lot the work order may not take is then the database's refusal, a 409 in words (core/errors.ts).
 */
async function resolveLines(tools: CommandTools, siteId: string, lines: readonly ReserveLineInput[], actor: Actor): Promise<{ resolved: Resolved[]; problems: Issue[] }> {
  const { tx } = tools
  const problems: Issue[] = []
  const at = (index: number, field: string) => `body/lines/${index}/${field}`
  const found = await readHides(tx, lines.flatMap((line) => (line.hideId && isUuid(line.hideId) ? [line.hideId] : [])))
  const named = await readLots(tx, [...lines.flatMap((line) => (line.lotId && isUuid(line.lotId) ? [line.lotId] : [])), ...[...found.values()].map((hide) => hide.lotId)])
  const walled = await walledLotIds(tx, actor, INVENTORY_RESERVE, [...named.keys()])
  const hides = new Map([...found].filter(([, hide]) => !walled.has(hide.lotId)))
  const lots = new Map([...named].filter(([id]) => !walled.has(id)))
  const items = await readItems(tx, [...lines.flatMap((line) => (line.itemId && isUuid(line.itemId) ? [line.itemId] : [])), ...[...lots.values()].map((lot) => lot.itemId)])
  const coloured = new Set((await tx.itemColour.findMany({ where: { itemId: { in: [...items.keys()] } }, select: { itemId: true, id: true } })).map((row) => `${row.itemId}|${row.id}`))
  const hasColours = new Set([...coloured].map((key) => key.split('|')[0]!))
  const resolved: Resolved[] = []
  lines.forEach((line, index) => {
    const named = [line.hideId, line.lotId, line.itemId].filter((value) => value !== undefined).length
    if (named !== 1) {
      problems.push({ path: `body/lines/${index}`, ...inWords('Name the stock once: a hide, a lot, or a material (with its colour).', 'Indica la merce una volta sola: una pelle, un lotto o un materiale (con il suo colore).') })
      return
    }
    if (line.itemColourId !== undefined && !line.itemId) {
      problems.push({ path: at(index, 'itemColourId'), ...inWords('A lot or a hide has its own colour: leave it out.', 'Un lotto o una pelle ha già il suo colore: lascialo vuoto.') })
      return
    }
    const hide = line.hideId ? (hides.get(line.hideId) ?? null) : null
    if (line.hideId && (!hide || hide.siteId !== siteId)) {
      problems.push({ path: at(index, 'hideId'), ...inWords('Not a hide of this site.', 'Non è una pelle di questo stabilimento.') })
      return
    }
    const lot = hide ? (lots.get(hide.lotId) ?? null) : line.lotId ? (lots.get(line.lotId) ?? null) : null
    if (line.lotId && (!lot || lot.siteId !== siteId)) {
      problems.push({ path: at(index, 'lotId'), ...inWords('Not a lot of this site.', 'Non è un lotto di questo stabilimento.') })
      return
    }
    const item = items.get(hide?.itemId ?? lot?.itemId ?? line.itemId ?? '')
    if (!item) {
      problems.push({ path: at(index, 'itemId'), ...inWords('Not a material of the tenant.', 'Non è un nostro materiale.') })
      return
    }
    const itemColourId = lot ? lot.itemColourId : (line.itemColourId ?? null)
    if (!lot && itemColourId === null && hasColours.has(item.id)) {
      problems.push({ path: at(index, 'itemColourId'), ...inWords(`${item.code} comes in colours: name the colour to reserve.`, `${item.code} ha più colori: indica quello da riservare.`) })
      return
    }
    if (!lot && itemColourId !== null && !coloured.has(`${item.id}|${itemColourId}`)) {
      problems.push({ path: at(index, 'itemColourId'), ...inWords(`Not a colour of ${item.code}.`, `Non è un colore di ${item.code}.`) })
      return
    }
    const kind = kindFor(item.tracking, hide !== null)
    if (!kind) {
      problems.push({ path: at(index, 'hideId'), ...inWords(`${item.code} is not tracked hide by hide.`, `${item.code} non si tiene pelle per pelle.`) })
      return
    }
    if (kind === 'HIDE') {
      if (line.quantity !== undefined || line.baseQuantity !== undefined) problems.push({ path: at(index, 'quantity'), ...inWords('A hide is reserved whole, with what it holds: leave the quantity out.', 'Una pelle si riserva intera, con ciò che misura: lascia vuota la quantità.') })
      else resolved.push({ index, item, itemColourId, lot, hide, kind, baseQuantity: null })
      return
    }
    if (line.quantity === undefined) {
      problems.push({ path: at(index, 'quantity'), ...inWords(kind === 'AREA' ? 'How much leather (the area)?' : 'How much?', kind === 'AREA' ? 'Quanta pelle (l’area)?' : 'Quanto?') })
      return
    }
    const base = baseQuantityOf({ quantity: line.quantity, uom: line.uom ?? item.baseUom, baseQuantity: line.baseQuantity ?? null }, itemUnitsOf(item))
    if (base.problem) {
      problems.push({ path: at(index, base.problem.path), message: base.problem.message })
      return
    }
    if (!new Dec(base.baseQuantity).greaterThan(0)) {
      problems.push({ path: at(index, 'quantity'), ...inWords('Above 0.', 'Maggiore di 0.') })
      return
    }
    resolved.push({ index, item, itemColourId, lot, hide, kind, baseQuantity: quantityText(base.baseQuantity) })
  })
  return { resolved, problems }
}

interface Demand {
  readonly workOrderId: string | null
  readonly salesOrderLineId: string | null
  readonly partyId: string | null
  /** Whose work it is: what this customer gave may be kept for it, another's never. */
  readonly customer: string | null
  readonly needDate: Date | null
  readonly words: string
  readonly wordsIt: string
  /** The work order's planned materials (item|colour), when it plans any. */
  readonly planned: ReadonlySet<string> | null
}

/** The demand of a request, read and checked: a work order of the site, open; or an order line of an open order of the company, made here. */
async function readDemand(tools: CommandTools, site: { id: string; companyId: string }, body: ReserveInput): Promise<Demand> {
  const { tx } = tools
  if (body.workOrderId) {
    const workOrder = isUuid(body.workOrderId) ? await tx.workOrder.findUnique({ where: { id: body.workOrderId }, select: { id: true, siteId: true, number: true, status: true, dueDate: true } }) : null
    if (!workOrder || workOrder.siteId !== site.id) throw new ValidationError('Not a work order of this site.', [{ path: 'body/workOrderId', ...inWords('Not a work order of this site.', 'Non è un ordine di lavoro di questo stabilimento.') }])
    if (!isOpenWorkOrder(workOrder.status)) throw new ConflictError(`Work order ${workOrder.number} is ${workOrder.status}: stock is reserved only for an open work order.`, `L’ordine di lavoro ${workOrder.number} non è aperto: la merce si riserva solo per un ordine di lavoro aperto.`)
    const materials = await tx.workOrderMaterial.findMany({ where: { workOrderId: workOrder.id }, select: { itemId: true, itemColourId: true }, distinct: ['itemId', 'itemColourId'] })
    return {
      workOrderId: workOrder.id,
      salesOrderLineId: null,
      partyId: null,
      customer: await cellCustomerOf(tx, workOrder),
      needDate: workOrder.dueDate,
      words: `work order ${workOrder.number}`,
      wordsIt: `l’ordine di lavoro ${workOrder.number}`,
      planned: materials.length > 0 ? new Set(materials.map((row) => `${row.itemId}|${row.itemColourId ?? '-'}`)) : null,
    }
  }
  const line = isUuid(body.salesOrderLineId ?? '')
    ? await tx.salesOrderLine.findUnique({ where: { id: body.salesOrderLineId! }, select: { id: true, companyId: true, siteId: true, partyId: true, seq: true, orderId: true, promiseDate: true, requestedDate: true } })
    : null
  const order = line ? await tx.salesOrder.findUnique({ where: { id: line.orderId }, select: { number: true, status: true, promiseDate: true } }) : null
  if (!line || !order || line.companyId !== site.companyId) throw new ValidationError('Not an order line of this company.', [{ path: 'body/salesOrderLineId', ...inWords('Not an order line of the site\'s company.', 'Non è una riga d’ordine dell’azienda di questo stabilimento.') }], 'Non è una riga d’ordine di questa azienda.')
  if (line.siteId && line.siteId !== site.id) throw new ConflictError(`Order ${order.number} line ${line.seq} is made at another site: reserve there.`, `La riga ${line.seq} dell’ordine ${order.number} si fa in un altro stabilimento: riserva la merce lì.`)
  if (!isOpenOrder(order.status)) throw new ConflictError(`Order ${order.number} is ${order.status}: stock is reserved only for an open order.`, `L’ordine ${order.number} non è aperto: la merce si riserva solo per un ordine aperto.`)
  return {
    workOrderId: null,
    salesOrderLineId: line.id,
    partyId: line.partyId,
    customer: line.partyId,
    needDate: line.promiseDate ?? order.promiseDate ?? line.requestedDate,
    words: `order ${order.number} line ${line.seq}`,
    wordsIt: `la riga ${line.seq} dell’ordine ${order.number}`,
    planned: null,
  }
}

/** POST /inventory/reservations: one demand, its lines, each from what is available (SCM-205, SCM-209). */
export async function reserve(caller: CommandCaller, body: ReserveInput, idempotencyKey?: string): Promise<{ reservations: ReservationView[] }> {
  const context = officeContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_RESERVE) // B-PR-10: the warehouse needs every customer
  const site = await siteFor(caller, body.siteId, INVENTORY_RESERVE, 'body/siteId')
  assertWholeWarehouse(context, INVENTORY_RESERVE, placeOf(site)) // FR-1f: at the site
  return reserveAt(caller, context, site, body, idempotencyKey)
}

/**
 * FR-1f (review S3): the reserve once its caller judged who may — the route above by the whole warehouse at the site (B-PR-10),
 * the pick lists (../issue/kits.ts createPickLists) by the work order's site and customer (B-PR-05 mayPick), so a person
 * limited to a customer makes the pick lists of that customer's work orders.
 */
export async function reserveAt(caller: CommandCaller, context: OfficeContext, site: { readonly id: string; readonly companyId: string }, body: ReserveInput, idempotencyKey?: string): Promise<{ reservations: ReservationView[] }> {
  if (Boolean(body.workOrderId) === Boolean(body.salesOrderLineId)) {
    throw new ValidationError('Reserve for one work order or one order line.', [{ path: 'body/workOrderId', ...inWords('Exactly one of workOrderId and salesOrderLineId.', 'Uno solo dei due: l’ordine di lavoro o la riga d’ordine.') }], 'Riserva per un ordine di lavoro oppure per una riga d’ordine.')
  }
  if (body.lines.length === 0 || body.lines.length > MAX_RESERVATION_LINES) throw new ValidationError(`Reserve 1 to ${MAX_RESERVATION_LINES} lines at once.`, [{ path: 'body/lines', ...inWords(`1 to ${MAX_RESERVATION_LINES} lines.`, `Da 1 a ${MAX_RESERVATION_LINES} righe.`) }], `Riserva da 1 a ${MAX_RESERVATION_LINES} righe in una volta.`)
  try {
    const { result } = await command(caller, { name: 'inventory.reserve', idempotencyKey, input: body }, (tools) => reserveInCommand(tools, context, site, body, { offersHeld: true }))
    return result
  } catch (error) {
    // Another request reserved one of these hides meanwhile (the partial unique index; the lock makes it rare).
    if (isUniqueViolation(error)) throw new ConflictError('A hide of this request was reserved meanwhile by another request: read the stock again.', 'Una di queste pelli è stata riservata nel frattempo da un’altra persona: rileggi il magazzino.')
    throw error
  }
}

/**
 * B-W2b-300 (SCM-119): the reserve's work INSIDE the caller's command — the demand read and checked, the lines against what is
 * available under the reserve locks, the shade rule, the rows, their audit and `inventory.reserved` — so the reception report
 * reserves for several demands in one command. The caller checked the site (inventory.reserve) and the body's shape.
 */
export async function reserveInCommand(
  tools: CommandTools,
  context: OfficeContext,
  site: { readonly id: string; readonly companyId: string },
  body: ReserveInput,
  // owr-ov-ffloor (BLOCKS F31): the route offers "Do it anyway…" on a held lot (the office's reserve); left out, it is refused as before.
  options: { readonly offersHeld?: boolean } = {},
): Promise<{ reservations: ReservationView[] }> {
  const demand = await readDemand(tools, site, body)
  const { resolved, problems } = await resolveLines(tools, site.id, body.lines, actorOf(context))
  for (const line of resolved) {
    if (demand.planned && !demand.planned.has(`${line.item.id}|${line.itemColourId ?? '-'}`)) {
      problems.push({ path: `body/lines/${line.index}/itemId`, ...inWords(`${demand.words} does not plan ${line.item.code} in this colour: reserve what it uses.`, `${demand.wordsIt.replace(/^l/, 'L')} non prevede ${line.item.code} in questo colore: riserva ciò che usa.`) })
    }
  }
  // B-W2b-GB29 (G226): a line held for one size of the work order names a cell of that work order (a split by garment).
  const cellIds = [...new Set(body.lines.flatMap((line) => (line.workOrderSizeId ? [line.workOrderSizeId] : [])))]
  if (cellIds.length > 0) {
    const cells = demand.workOrderId ? new Set((await tools.tx.workOrderSize.findMany({ where: { workOrderId: demand.workOrderId, id: { in: cellIds.filter(isUuid) } }, select: { id: true } })).map((row) => row.id)) : new Set<string>()
    body.lines.forEach((line, index) => {
      if (!line.workOrderSizeId || cells.has(line.workOrderSizeId)) return
      problems.push({ path: `body/lines/${index}/workOrderSizeId`, ...inWords(demand.workOrderId ? `Not a size of ${demand.words}: a line held for one size names a cell of the work order it is reserved for.` : 'A line held for one size needs the work order: reserve for the work order, not the order line.', demand.workOrderId ? `Non è una taglia per ${demand.wordsIt}: una riga tenuta per una taglia indica una taglia dell’ordine di lavoro per cui è riservata.` : 'Una riga tenuta per una taglia vuole l’ordine di lavoro: riserva per l’ordine di lavoro, non per la riga d’ordine.') })
    })
  }
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'These lines cannot be reserved as they are.', problems, problems.length === 1 ? undefined : 'Queste righe non si possono riservare così.')

  const keys = new Map<string, ReserveKey>(resolved.map((line) => {
    const key = { siteId: site.id, itemId: line.item.id, itemColourId: line.itemColourId }
    return [reserveKeyOf(key), key]
  }))
  await lockReservations(tools.tx, context.tenantId, [...keys.values()])
  const sized = new Map<number, string>()
  const refusals: Issue[] = []
  // FR-1f (review R1): what each refusal that names other work (its holder, the site's figures) names of this request.
  const otherWork = new Map<string, { readonly stock: OtherWorkStock; readonly named: string | null }>()
  // owr-ov-ffloor (F31): the held lots earmarked anyway — warnings passed with the reason below (only where the route offers it).
  const heldLines: { readonly index: number; readonly lotCode: string | null }[] = []
  for (const [id, key] of keys) {
    const facts = await readKeyFacts(tools.tx, key, { withOrders: true })
    const requests: ReserveRequest[] = resolved
      .filter((line) => reserveKeyOf({ siteId: site.id, itemId: line.item.id, itemColourId: line.itemColourId }) === id)
      .map((line) => {
        const quantity = line.hide ? quantityText(facts.stock.filter((part) => part.hideId === line.hide!.id).reduce((sum, part) => sum.plus(new Dec(part.onHand)), ZERO)) : line.baseQuantity!
        sized.set(line.index, quantity)
        return {
          index: line.index,
          kind: line.kind,
          lotId: line.lot?.id ?? null,
          hideId: line.hide?.id ?? null,
          baseQuantity: quantity,
          label: [line.item.code, line.lot ? `lot ${line.lot.code}` : null, line.hide ? `hide ${line.hide.code}` : null].filter(Boolean).join(', '),
          lotCode: line.lot?.code ?? null,
          lotHeld: line.lot ? isHeld(line.lot.qualityStatus as LotQualityStatus) : false,
          ...(options.offersHeld === true && line.lot && isHeld(line.lot.qualityStatus as LotQualityStatus) ? { heldPassed: true } : {}),
          hideCode: line.hide?.code ?? null,
          baseUom: line.item.baseUom,
          customer: demand.customer,
        }
      })
    for (const request of requests) if (request.heldPassed === true) heldLines.push({ index: request.index, lotCode: request.lotCode })
    for (const refusal of reserveRefusals(facts.stock, facts.reservations, requests, (reservation) => demandWords(facts.rows.find((row) => row.id === reservation.id)!, facts.demands))) {
      const path = `body/lines/${refusal.index}/refusal/${refusal.code}`
      refusals.push({ path, message: refusal.message })
      const stock = otherWorkOf(refusal.code)
      const request = requests.find((entry) => entry.index === refusal.index)!
      if (stock) otherWork.set(path, { stock, named: stock === 'HIDE' ? request.hideCode : stock === 'LOT' ? request.lotCode : request.label })
    }
  }
  // B-W2b-100 (SCM-206): one shade lot per order — the demand's hides (issued, reserved) and these lines', in their order.
  const override = shadeOverrideOf(tools.context, { companyId: site.companyId, siteId: site.id }, body.shadeOverrideReason, 'body/shadeOverrideReason')
  const overridden = new Set<number>()
  const rule = await shadeRuleFor(tools.tx, site.id)
  const hideLines = resolved.filter((line) => line.hide !== null).sort((a, b) => a.index - b.index)
  if (asksOneShadePerOrder(rule) && hideLines.length > 0) {
    const facts = await shadeFactsOf(tools.tx, hideLines.map((line) => line.hide!.id))
    const held = new Map<string, ShadeFacts[]>()
    for (const line of hideLines) {
      const id = reserveKeyOf({ siteId: site.id, itemId: line.item.id, itemColourId: line.itemColourId })
      if (!held.has(id)) held.set(id, await heldShades(tools.tx, { siteId: site.id, workOrderId: demand.workOrderId, salesOrderLineId: demand.salesOrderLineId, itemId: line.item.id, itemColourId: line.itemColourId }))
      const fact = facts.get(line.hide!.id)!
      const refusal = shadeRefusal(rule, demand.words, held.get(id)!, fact)
      if (refusal && !override) refusals.push({ path: `body/lines/${line.index}/refusal/${refusal.code}`, message: refusal.message })
      else {
        if (refusal) overridden.add(line.index)
        held.get(id)!.push(fact)
      }
    }
  }
  // owr-ov-ffloor (F31): another line refused — the held lots are said as before, in the same answer; none: passed with the reason.
  if (refusals.length > 0) for (const line of heldLines) refusals.push({ path: `body/lines/${line.index}/refusal/LOT_HELD`, message: heldLotWords(line.lotCode) })
  if (refusals.length > 0) {
    refusals.sort((a, b) => (a.path < b.path ? -1 : 1))
    // FR-1f (review R1; the brand wall): the route's own reserve asks the whole warehouse at the site first, so this person reaches
    // every customer there and reads who holds the stock. The pick lists (../issue/kits.ts) and the reception report reserve for
    // the person's own customer's work: one limited to some customers keeps each refusal's code (its path) and reads neutral words
    // in their language — never the holding work order or order ("reserved already, for work order WO-…") nor the site's figures.
    const neutral = otherWork.size > 0 ? await otherWorkFor(tools.tx, context, INVENTORY_RESERVE, { companyId: site.companyId, siteId: site.id }) : null
    const said = neutral ? refusals.map((issue) => { const of = otherWork.get(issue.path); return of ? { path: issue.path, message: neutral(of.stock, of.named) } : issue }) : refusals
    throw new ReservationRefusedError(
      said.length === 1 ? said[0]!.message : `${said.length} lines cannot be reserved: ${said[0]!.message}`,
      said,
      said.length === 1 ? said[0]!.words?.it : `${said.length} righe non si possono riservare: ${said[0]!.words?.it ?? said[0]!.message}`,
    )
  }
  if (heldLines.length > 0) {
    const words = [...new Set(heldLines.map((line) => heldLotWarning(line.lotCode).words))].join(' ')
    const warning: CheckResult = { ...heldLotWarning(null), words }
    await passChecks(tools, [warning], body.override)
  }

  const needDate = body.needDate ? new Date(`${body.needDate}T00:00:00.000Z`) : demand.needDate
  const ids: string[] = []
  for (const line of [...resolved].sort((a, b) => a.index - b.index)) {
    const id = newId()
    const row = await tools.tx.reservation.create({
      data: {
        id,
        companyId: site.companyId,
        siteId: site.id,
        kind: line.kind,
        itemId: line.item.id,
        itemColourId: line.itemColourId,
        lotId: line.lot?.id ?? null,
        hideId: line.hide?.id ?? null,
        quantity: sized.get(line.index)!,
        workOrderId: demand.workOrderId,
        // B-W2b-GB29 (G226): the size a split by garment holds it for.
        workOrderSizeId: body.lines[line.index]?.workOrderSizeId ?? null,
        salesOrderLineId: demand.salesOrderLineId,
        partyId: demand.partyId,
        needDate,
        note: body.note?.trim() || null,
        createdAt: tools.now,
        updatedAt: tools.now,
        createdById: context.actorId,
      },
      select: RESERVATION_COLUMNS,
    })
    ids.push(id)
    tools.audit({
      action: 'inventory.reserve',
      recordType: 'Reservation',
      recordId: id,
      companyId: site.companyId,
      siteId: site.id,
      after: {
        kind: row.kind,
        itemId: row.itemId,
        itemColourId: row.itemColourId,
        lotId: row.lotId,
        hideId: row.hideId,
        quantity: row.quantity.toFixed(4),
        workOrderId: row.workOrderId,
        salesOrderLineId: row.salesOrderLineId,
        needDate: body.needDate ?? (needDate ? needDate.toISOString().slice(0, 10) : null),
        ...(overridden.has(line.index) ? { shadeOverride: true } : {}),
      },
      ...(overridden.has(line.index) && override ? { reason: `Shade rule overridden: ${override}` } : {}),
    })
  }
  tools.emit({
    type: 'inventory.reserved',
    subject: demand.workOrderId ?? demand.salesOrderLineId!,
    companyId: site.companyId,
    siteId: site.id,
    payload: {
      reservationIds: ids,
      workOrderId: demand.workOrderId,
      salesOrderLineId: demand.salesOrderLineId,
      itemIds: [...new Set(resolved.map((line) => line.item.id))],
      hideIds: resolved.flatMap((line) => (line.hide ? [line.hide.id] : [])),
    },
  })
  const rows = await tools.tx.reservation.findMany({ where: { id: { in: ids } }, select: RESERVATION_COLUMNS, orderBy: { id: 'asc' } })
  return { reservations: await viewsOf(tools.tx, rows, { withOrders: true }) }
}

// ---- release -------------------------------------------------------------------------------------------------------------

export interface ReleaseInput {
  readonly reservations: readonly { readonly id: string; readonly version: number }[]
  readonly reason: string
}

/** POST /inventory/reservations/release: one or many, with the reason (SCM-210). */
export async function release(caller: CommandCaller, body: ReleaseInput, idempotencyKey?: string): Promise<{ reservations: ReservationView[] }> {
  const context = officeContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_RESERVE) // B-PR-10: the warehouse needs every customer
  const actor = actorOf(context)
  const problem = releaseReasonProblem(body.reason)
  if (problem) throw new ValidationError(problem, [{ path: 'body/reason', message: problem }])
  if (body.reservations.length === 0 || body.reservations.length > MAX_RESERVATION_LINES) {
    throw new ValidationError(`Release 1 to ${MAX_RESERVATION_LINES} reservations at once.`, [{ path: 'body/reservations', ...inWords(`1 to ${MAX_RESERVATION_LINES}.`, `Da 1 a ${MAX_RESERVATION_LINES}.`) }], `Libera da 1 a ${MAX_RESERVATION_LINES} riserve in una volta.`)
  }
  const wanted = [...new Set(body.reservations.map((entry) => entry.id))]
  if (wanted.length !== body.reservations.length) throw new ValidationError('A reservation is named twice.', [{ path: 'body/reservations', ...inWords('Each reservation once.', 'Ogni riserva una volta sola.') }], 'Una riserva c’è due volte.')
  const seen = await caller.withClient((client) => client.reservation.findMany({ where: { id: { in: wanted.filter(isUuid) } }, select: { id: true, companyId: true, siteId: true } }))
  const visible = new Map(seen.map((row) => [row.id, row]))
  for (const [index, entry] of body.reservations.entries()) {
    const row = visible.get(entry.id)
    if (!row) throw new NotFoundError(`Reservation not found (body/reservations/${index}).`, `Riserva non trovata (riga ${index + 1}).`)
    if (!can(actor, INVENTORY_RESERVE, { companyId: row.companyId, siteId: row.siteId })) throw new ForbiddenError()
    assertWholeWarehouse(context, INVENTORY_RESERVE, row) // FR-1f: at the reservation's site
  }
  const reason = body.reason.trim()
  const { result } = await command(caller, { name: 'inventory.releaseReservations', idempotencyKey, input: body }, async (tools) => {
    const before = await tools.tx.reservation.findMany({ where: { id: { in: wanted } }, select: RESERVATION_COLUMNS })
    await lockReservations(tools.tx, context.tenantId, before.map((row) => ({ siteId: row.siteId, itemId: row.itemId, itemColourId: row.itemColourId })))
    const rows = new Map((await tools.tx.reservation.findMany({ where: { id: { in: wanted } }, select: RESERVATION_COLUMNS })).map((row) => [row.id, row]))
    const issues: Issue[] = []
    for (const [index, entry] of body.reservations.entries()) {
      const row = rows.get(entry.id)!
      const refusal = releaseRefusal(row, `Reservation ${row.id.slice(-8)}`)
      if (refusal) issues.push({ path: `body/reservations/${index}`, message: refusal })
      else if (row.version !== entry.version) issues.push({ path: `body/reservations/${index}/version`, ...inWords('It changed since you read it (an issue counted against it): read it again.', 'È cambiata nel frattempo (un prelievo l’ha usata): rileggila.') })
    }
    if (issues.length > 0) throw new ReservationRefusedError(
        issues.length === 1 ? issues[0]!.message : `${issues.length} reservations cannot be released: ${issues[0]!.message}`,
        issues,
        issues.length === 1 ? issues[0]!.words?.it : `${issues.length} riserve non si possono liberare: ${issues[0]!.words?.it ?? issues[0]!.message}`,
      )
    for (const entry of body.reservations) {
      const row = rows.get(entry.id)!
      const changed = await tools.tx.reservation.updateMany({
        where: { id: row.id, status: 'ACTIVE', version: row.version },
        data: { status: 'RELEASED', releasedAt: tools.now, releasedById: context.actorId, releaseReason: reason, version: { increment: 1 }, updatedAt: tools.now },
      })
      if (changed.count !== 1) throw new ConflictError('A reservation changed while it was released: read it again.', 'Una riserva è cambiata mentre la liberavi: rileggila.')
      tools.audit({
        action: 'inventory.releaseReservation',
        recordType: 'Reservation',
        recordId: row.id,
        companyId: row.companyId,
        siteId: row.siteId,
        before: { status: row.status, issuedQuantity: row.issuedQuantity.toFixed(4) },
        after: { status: 'RELEASED', released: quantityText(row.quantity.minus(row.issuedQuantity)) },
        reason,
      })
    }
    const list = [...rows.values()]
    const sites = [...new Set(list.map((row) => row.siteId))]
    const companies = [...new Set(list.map((row) => row.companyId))]
    tools.emit({
      type: 'inventory.reservations_released',
      subject: list[0]!.id,
      companyId: companies.length === 1 ? companies[0]! : null,
      siteId: sites.length === 1 ? sites[0]! : null,
      payload: {
        reservationIds: wanted,
        workOrderIds: [...new Set(list.flatMap((row) => (row.workOrderId ? [row.workOrderId] : [])))],
        salesOrderLineIds: [...new Set(list.flatMap((row) => (row.salesOrderLineId ? [row.salesOrderLineId] : [])))],
        itemIds: [...new Set(list.map((row) => row.itemId))],
        hideIds: [...new Set(list.flatMap((row) => (row.hideId ? [row.hideId] : [])))],
      },
    })
    const after = await tools.tx.reservation.findMany({ where: { id: { in: wanted } }, select: RESERVATION_COLUMNS, orderBy: { id: 'asc' } })
    return { reservations: await viewsOf(tools.tx, after, { withOrders: true }) }
  })
  return result
}
