import { inWords, ConflictError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PURCHASING_MANAGE, PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { requestIdOf, type RequestKind, type RequestWarningCode } from '@nexus/factory-domain/purchasing/requests/requests'
// owr-ov-f2 (BLOCKS F1, F9; the override kit): the holds a person passes with a reason.
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { draftChecksOf, passableHold } from '@nexus/factory-domain/purchasing/requests/draft-overrides'
import { command, StaleVersionError, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { draftLineOf, draftLines, holdFactsOf, openDraftOf, passDraftHolds, type DraftInto } from '../from-plan'
import { assertMay, officeContextOf, seesCost, type Reader } from '../store'
import { askedWall, assertEveryPartyAt } from '../plan-wall' // gh-c WS-PU-10
import { markConverted } from '../ask-to-buy/convert'
import { askedRaws, buildRequests, planRaws, reorderRaws, type Built } from './build'
import { safeAmount } from './queue'
import { groupToday, type GroupToday } from '../../../core/today'

/**
 * "Draft POs for n" (B-W2a-10; SCM-036; design purchasing.requests "Bulk: Draft POs (same modal as planning)", the
 * Draft purchase orders pop-up): many requests to buy become draft purchase orders at once, one per supplier and delivery
 * site (into its open draft, the one the buyer names, or a new one), one line per request, through the same drafting as
 * the plan's Draft PO (../from-plan `draftLines`): a plan line is marked ORDERED with its line (planning's hook), a reorder
 * row leaves the queue once the draft's quantity lifts its position. Nothing is sent: drafts stay in Purchasing until a
 * buyer sends them. RFQs (SCM-036's "or RFQ") are Later in the approved design.
 *
 *   preview   purchasing.view: the cards the conversion would make (supplier, site, currency, the draft it adds to or the
 *             new one, the lines with their prices for the cost grain, whether the caller may draft them) and the
 *             requests it would refuse, with why. Nothing is written.
 *   convert   purchasing.manage over each request's company, site and supplier: ONE command; every request at the
 *             version read; a held request refuses the whole batch in words (its path names it). Two buyers converting
 *             the same reorder row wait for each other (an advisory lock per site, item and colour): the second finds the
 *             first one's draft in the position and is refused ("nothing to buy").
 *
 * B-W2b-332: a request asked in the office (kind ASKED) is drafted as any other and marked CONVERTED with its new line in
 * the same command (../ask-to-buy/convert `markConverted`: its row locked first, its version compared, the person who
 * asked told by purchase_requests.status_changed); one that waits for a yes is held.
 */

export interface ConvertInput {
  readonly requests: readonly { readonly kind: RequestKind; readonly id: string; readonly version: number; readonly supplierId?: string | undefined }[]
  readonly into?: readonly DraftInto[] | undefined
  /** owr-ov-f2 (BLOCKS F1, F9): a supplier that is no approved source, or whose standing stops it, passed with a reason. */
  readonly override?: OverrideInput | undefined
}

/** The requests the body names, built, in its order; 404 for one the caller does not reach (its site). */
export async function resolveRequests(db: Reader, actor: Actor, body: Pick<ConvertInput, 'requests'>, today: GroupToday): Promise<Built[]> {
  const ids = body.requests.map((request) => requestIdOf(request.kind, request.id))
  if (new Set(ids).size !== ids.length) throw new ValidationError('A request is listed twice.', [{ path: 'body/requests', ...inWords('Each request once.', 'Ogni richiesta una volta sola.') }], 'Una richiesta c’è due volte.')
  const planIds = body.requests.filter((request) => request.kind === 'PLAN').map((request) => request.id)
  const ruleIds = body.requests.filter((request) => request.kind === 'REORDER').map((request) => request.id)
  const plans = planIds.length === 0 ? [] : await planRaws(db, null, { id: { in: planIds } })
  for (const raw of plans) {
    if (raw.row.action !== 'BUY') throw new ConflictError('A part we make is not bought: it has no purchase line.', 'Una parte che facciamo noi non si compra: non ha una riga d’acquisto.')
    if (!raw.row.suggestedQuantity.gt(0) && raw.row.firmQuantity === null) throw new ConflictError('Nothing is short on this line: there is nothing to buy.', 'In questa riga non manca niente: non c’è niente da comprare.')
  }
  const reorders = ruleIds.length === 0 ? [] : await reorderRaws(db, { id: { in: ruleIds } })
  const askedIds = body.requests.filter((request) => request.kind === 'ASKED').map((request) => request.id)
  const asked = askedIds.length === 0 ? [] : await askedRaws(db, { AND: [{ id: { in: askedIds } }, askedWall(actor)] }) // gh-c WS-PU-1
  const choices = new Map(body.requests.flatMap((request) => (request.supplierId ? [[requestIdOf(request.kind, request.id), { supplierId: request.supplierId }] as const] : [])))
  const built = new Map((await buildRequests(db, [...plans, ...reorders, ...asked], { today, choices, triggeredOnly: false })).map((entry) => [entry.id, entry]))
  return ids.map((id) => {
    const entry = built.get(id)
    if (!entry || !can(actor, PURCHASING_VIEW, { companyId: entry.companyId, siteId: entry.siteId })) throw new NotFoundError('Request not found.', 'La richiesta non si trova.')
    // gh-c WS-PU-1: a line of the plan, which mixes customers, is read only with every party (as planning's requirements).
    if (entry.kind === 'PLAN') assertEveryPartyAt(actor, PURCHASING_VIEW, entry)
    return entry
  })
}

const groupKey = (entry: Built): string => `${entry.companyId}|${entry.siteId}|${entry.supplier!.id}`

/** purchasing.view: what the conversion would make, card by card; nothing is written. */
export async function previewConversion(caller: CommandCaller, body: ConvertInput) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const withCost = seesCost(context)
  return caller.withClient(async (client) => {
    const built = await resolveRequests(client, actor, body, await groupToday(client, serverClock.now()))
    // owr-ov-f2 (BLOCKS F1, F9): a hold this person may pass with a reason is a warning on its card's line, not held.
    const passable = (entry: Built): boolean => entry.hold !== null && passableHold(holdFactsOf(context, entry))
    const held = built.filter((entry) => entry.hold !== null && !passable(entry)).map((entry) => ({ requestId: entry.id, code: entry.hold!.code, message: entry.hold!.message }))
    const groups = new Map<string, Built[]>()
    for (const entry of built) if (entry.hold === null || passable(entry)) groups.set(groupKey(entry), [...(groups.get(groupKey(entry)) ?? []), entry])
    const cards = []
    for (const key of [...groups.keys()].sort()) {
      const entries = groups.get(key)!
      const first = entries[0]!
      const supplier = first.supplier!
      const open = await openDraftOf(client, { companyId: first.companyId, siteId: first.siteId, partyId: supplier.id, currency: supplier.currency })
      const named = body.into?.find((entry) => entry.supplierId === supplier.id && (entry.siteId === undefined || entry.siteId === first.siteId))
      const target = named === undefined ? open : named.purchaseOrderId === null ? null : await client.purchaseOrder.findFirst({ where: { id: named.purchaseOrderId, companyId: first.companyId, siteId: first.siteId, partyId: supplier.id, status: 'DRAFT' }, select: { id: true, number: true } })
      const count = async (orderId: string) => client.purchaseOrderLine.count({ where: { purchaseOrderId: orderId } })
      const lines = entries.map((entry) => {
        const amount = withCost && entry.unitPrice !== null ? safeAmount(entry.quantity, entry.unitPrice, supplier.currency) : null
        return {
          requestId: entry.id,
          item: { id: entry.item.id, code: entry.item.code, name: entry.item.name },
          colour: entry.colour ? { id: entry.colour.id, code: entry.colour.code, name: entry.colour.name } : null,
          quantity: entry.quantity,
          uom: entry.uom,
          needDate: entry.needDate,
          ...(withCost ? { unitPrice: asMoney('cost', entry.unitPrice), expectedAmount: asMoney('cost', amount) } : {}),
          warnings: [...entry.warnings, ...draftChecksOf(holdFactsOf(context, entry)).map((check) => ({ code: check.code as RequestWarningCode, message: check.words }))],
        }
      })
      const amounts = lines.map((line) => (line as { expectedAmount?: number | null }).expectedAmount ?? null)
      cards.push({
        companyId: first.companyId,
        siteId: first.siteId,
        site: first.site,
        supplier: { id: supplier.id, code: supplier.code, name: supplier.tradeName ?? supplier.legalName, status: supplier.status },
        currency: supplier.currency,
        into: target ? ('EXISTING' as const) : ('NEW' as const),
        draft: target ? { id: target.id, number: target.number, lineCount: await count(target.id) } : null,
        openDraft: open && open.id !== target?.id ? { id: open.id, number: open.number, lineCount: await count(open.id) } : null,
        lines,
        ...(withCost ? { expectedAmount: asMoney('cost', amounts.some((value) => value === null) ? null : amounts.reduce<number>((sum, value) => sum + value!, 0)) } : {}),
        mayDraft: can(actor, PURCHASING_MANAGE, { companyId: first.companyId, siteId: first.siteId, partyId: supplier.id }),
      })
    }
    return { cards, held }
  })
}

/** Inside a command, before the requests are read: nobody else buys the same things meanwhile. */
export async function lockRequests(tools: CommandTools, tenantId: string, requests: readonly { readonly kind: RequestKind; readonly id: string }[], byHand: readonly { readonly siteId: string; readonly itemId: string; readonly itemColourId: string | null }[] = []): Promise<void> {
  const { tx } = tools
  // One lock per site, item and colour, taken in a fixed order, before anything is read: a reorder row is a position, not a row, and two buyers of
  // one thing come one after the other, whichever line of the list each of them pressed.
  const of = (kind: RequestKind): string[] => requests.filter((request) => request.kind === kind).map((request) => request.id)
  const THING = { siteId: true, itemId: true, itemColourId: true } as const
  const rules = of('REORDER').length === 0 ? [] : await tx.itemPlanning.findMany({ where: { id: { in: of('REORDER') } }, select: THING })
  const planned = of('PLAN').length === 0 ? [] : await tx.materialRequirement.findMany({ where: { id: { in: of('PLAN') } }, select: THING })
  const wished = of('ASKED').length === 0 ? [] : await tx.purchaseRequest.findMany({ where: { id: { in: of('ASKED') } }, select: THING })
  for (const lock of [...new Set([...rules, ...planned, ...wished, ...byHand].map((rule) => `${rule.siteId}|${rule.itemId}|${rule.itemColourId ?? '-'}`))].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.reorder-buy', ${tenantId}::uuid, ${lock}::text), 0))`
  }
  // B-W2b-332: a request asked in the office is a row: held for this command before it is read (in a fixed order).
  for (const id of of('ASKED').sort()) {
    await tx.$queryRaw`SELECT 1 FROM "PurchaseRequest" WHERE id = ${id}::uuid FOR UPDATE`
  }
}

/** The requests at the versions read, each one's supplier bought from with purchasing.manage. */
export function assertMayBuy(context: OfficeContext, requests: readonly { readonly version: number }[], built: readonly Built[]): void {
  const actor = actorOf(context)
  built.forEach((entry, index) => {
    const asked = requests[index]!
    if (entry.version !== asked.version) throw new StaleVersionError(entry.kind === 'PLAN' ? 'MaterialRequirement' : entry.kind === 'REORDER' ? 'ItemPlanning' : 'PurchaseRequest', entry.refId, entry.version, asked.version)
    if (entry.supplier) assertMay(context, PURCHASING_MANAGE, { companyId: entry.companyId, siteId: entry.siteId, partyId: entry.supplier.id }, 'Request')
    // gh-c WS-PU-10 (lead 43's rule): buying from the plan acts on the plan, which mixes customers: every party, as planning's firm.
    if (entry.kind === 'PLAN') assertEveryPartyAt(actor, PURCHASING_MANAGE, entry)
  })
}

/** purchasing.manage: the requests drafted into purchase orders, in ONE command (see the module comment). */
export async function convertRequests(caller: CommandCaller, body: ConvertInput, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const { result } = await command(caller, { name: 'purchasing.convertRequests', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    await lockRequests(tools, context.tenantId, body.requests)
    const built = await resolveRequests(tx, actor, body, await groupToday(tx, tools.now))
    assertMayBuy(context, body.requests, built)
    // owr-ov-f2 (BLOCKS F1, F9): the holds passed with a reason (the hard ones refused as today first).
    const passed = await passDraftHolds(tools, context, built.map((entry, index) => ({ built: entry, path: `body/requests/${index}` })), body.override, [])
    const lines = built.map((entry, index) => draftLineOf(entry, `body/requests/${index}`, { requestId: entry.id, kind: entry.kind, refId: entry.refId, quantityFrom: entry.quantityFrom, sourceId: entry.source?.id ?? null }, passed.passing))
    const { orders, made } = await draftLines(tools, context, lines, body.into ?? [], 'purchasing.convertRequests', { standingPassed: passed.standingPassed })
    await markConverted(tools, context, built.filter((entry) => entry.kind === 'ASKED'), made)
    for (const order of orders) {
      const kinds = order.keys.map((key) => built.find((entry) => entry.id === key)!.kind)
      tools.emit({
        type: 'purchase_requests.converted',
        subject: order.id,
        companyId: order.companyId,
        siteId: order.siteId,
        payload: { purchaseOrderId: order.id, number: order.number, created: order.created, requests: kinds.length, fromPlan: kinds.filter((kind) => kind === 'PLAN').length, fromReorder: kinds.filter((kind) => kind === 'REORDER').length },
      })
    }
    return {
      orders: orders.map((order) => ({ id: order.id, number: order.number, created: order.created, companyId: order.companyId, siteId: order.siteId, supplierId: order.supplierId, lineIds: order.lineIds, lineCount: order.lineCount })),
      lines: made.map((entry) => ({ requestId: entry.key, purchaseOrderId: entry.purchaseOrderId, purchaseOrderLineId: entry.purchaseOrderLineId })),
    }
  })
  return result
}
