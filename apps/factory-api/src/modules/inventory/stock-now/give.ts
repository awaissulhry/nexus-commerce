import { inWords, DomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { ISSUABLE_STATUSES } from '@nexus/factory-domain/inventory/issue/rules'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_ISSUE, INVENTORY_ISSUE_OVER } from '@nexus/factory-domain/inventory/permissions'
import { openOf } from '@nexus/factory-domain/inventory/reservations/rules'
import { GIVE_COMMAND } from '@nexus/factory-domain/inventory/stock-now/acts'
import { shareGive, type GiveStock } from '@nexus/factory-domain/inventory/stock-now/give'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { Dec, parseDecimal, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { lockReservations, orderLinesOf, readKeyFacts } from '../reservations/store'
import { issueInCommand } from '../issue/issue'
import { mayPick } from '../issue/picking'
import { lockWorkOrderIssues, readAtWorkOrder, readItems, type Reader } from '../issue/store'
import { siteFor, stockContextOf, type StockContext } from '../ledger/access'
import { insteadOf } from '../substitutions/store'
import { otherCustomersLotIds } from '../trace/wall'
import { inRollsOf, lyingAt, oldestFirst, type Lying } from './lying'
import { withUnit } from '@nexus/factory-domain/product/units/words'

/**
 * "GIVE TO AN ORDER…" in one press (inventory.issue over the site and the order's customer; office and a floor device at its own site): so
 * much of a material, or these hides, leaves the stock for the work of an order. The app shares it out: the work order due first gets what it
 * needs, the oldest lot goes first (factory-domain stock-now/give), each part through the ONE issue of a work order (../issue), so its rules
 * hold as everywhere: what a work order may take, reservations, one shade, the brand wall. What is on hold, or waits for a test, or failed
 * it, is never given: not proposed, not counted as there, and refused by name. More than the order's lists of materials say needs a word why
 * and inventory.issue.over. The moves share one key, so the act goes back whole (./acts).
 */

export interface GiveBody {
  readonly siteId: string
  readonly itemId: string
  readonly itemColourId?: string | null | undefined
  /** The order it is for; or one work order (one that names no order, or a floor's task). */
  readonly orderId?: string | null | undefined
  readonly workOrderId?: string | null | undefined
  /** In the material's base unit; never with `hideIds`. */
  readonly quantity?: string | null | undefined
  /** Leather counted hide by hide: these hides, whole. */
  readonly hideIds?: readonly string[] | null | undefined
  readonly overReason?: string | null | undefined
  /** Hides of another shade than the order has: why (inventory.shade.override). */
  readonly shadeReason?: string | null | undefined
}

export type GiveRefusal = 'NOT_ENOUGH' | 'MORE_THAN_NEEDED' | 'ON_HOLD' | 'NOT_HERE' | 'NO_WORK'
/** A refusal the window says in its own words: its code, and the numbers it needs for them. */
export const giveRefused = (code: GiveRefusal, words: string, facts: Readonly<Record<string, string>> = {}): DomainError =>
  new DomainError('conflict', words, [{ path: `refusal/${code}`, message: words }, ...Object.entries(facts).map(([key, value]) => ({ path: `facts/${key}`, message: value }))])

const GIVE_MS = 60_000
export const GIVE_HIDES = 60

export interface GiveWork {
  readonly id: string
  readonly number: string
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string | null
  readonly dueDate: Date | null
}

/**
 * The work orders a give may go to: the order's own (or the one named) at the site, open for material, that plan it. The first due first. Work
 * that several orders share is no order's own: it is given to by its own number, as the panel shows it.
 */
export async function workOf(db: Reader, siteId: string, ask: Pick<GiveBody, 'orderId' | 'workOrderId' | 'itemId' | 'itemColourId'>): Promise<GiveWork[]> {
  const rows = await db.workOrder.findMany({
    where: {
      siteId,
      status: { in: [...ISSUABLE_STATUSES] },
      materials: { some: { itemId: ask.itemId, itemColourId: ask.itemColourId ?? null } },
      ...(ask.workOrderId ? { id: ask.workOrderId } : { AND: [{ sizes: { some: { salesOrderLine: { is: { orderId: ask.orderId ?? '' } } } } }, { sizes: { none: { salesOrderLine: { is: { orderId: { not: ask.orderId ?? '' } } } } } }] }),
    },
    select: { id: true, number: true, companyId: true, siteId: true, partyId: true, dueDate: true },
    orderBy: [{ priority: 'desc' }, { dueDate: { sort: 'asc', nulls: 'last' } }, { number: 'asc' }],
    take: 50,
  })
  return rows
}

/** What a work order still needs of a material: its list less what it got, and less what an approved substitute stands for. */
export async function stillNeeds(db: Reader, work: Pick<GiveWork, 'id' | 'siteId'>, itemId: string, itemColourId: string | null): Promise<Decimal> {
  const planned = await db.workOrderMaterial.aggregate({ where: { workOrderId: work.id, itemId, itemColourId }, _sum: { baseQuantity: true } })
  const given = (await readAtWorkOrder(db, work.siteId, work.id, { itemId, itemColourId })).reduce<Decimal>((sum, row) => sum.plus(row.quantity), ZERO)
  return new Dec(planned._sum.baseQuantity?.toString() ?? '0').minus(given).minus((await insteadOf(db, work.id))({ itemId, itemColourId }))
}

/**
 * What lies here of a material for this work, on hold or not. Another customer's own lots are for none of it, so they are left out before
 * anything is counted: neither how much of them lies here nor that they are on hold is said.
 */
export async function lyingFor(tx: CommandTx, siteId: string, material: { readonly itemId: string; readonly itemColourId: string | null }, work: readonly GiveWork[]): Promise<Lying[]> {
  const all = await lyingAt(tx, siteId, material)
  const others: Set<string>[] = []
  for (const row of work) others.push(await otherCustomersLotIds(tx, row, all.map((entry) => entry.balance.lotId)))
  return all.filter(({ balance: { lotId } }) => lotId === null || !others.every((lots) => lots.has(lotId)))
}

/** What of the usable stock a work order may take, the oldest lot first: less what other work holds. */
export async function freeFor(tools: Pick<CommandTools, 'tx' | 'context'>, work: GiveWork, baseUom: string, itemId: string, itemColourId: string | null, usable: readonly Lying[]): Promise<GiveStock[]> {
  const { tx } = tools
  const others = await otherCustomersLotIds(tx, work, usable.map((part) => part.balance.lotId))
  const facts = await readKeyFacts(tx, { siteId: work.siteId, itemId, itemColourId }, { withOrders: tools.context.audience !== 'floor' })
  const lines = facts.rows.some((row) => row.salesOrderLineId) ? await orderLinesOf(tx, work.id) : new Set<string>()
  const held = facts.reservations.filter((row) => row.demandOpen && row.workOrderId !== work.id && !(row.salesOrderLineId !== null && lines.has(row.salesOrderLineId)))
  const lots = new Map<string | null, Decimal>()
  for (const part of usable) if (!others.has(part.balance.lotId ?? '')) lots.set(part.balance.lotId, (lots.get(part.balance.lotId) ?? ZERO).plus(part.balance.onHand))
  // What lies in rolls with their own tags is given roll by roll (../rolls keeps their length); here only the rest of the lot.
  for (const [lotId, quantity] of await inRollsOf(tx, usable, baseUom)) if (lots.has(lotId)) lots.set(lotId, lots.get(lotId)!.minus(quantity))
  for (const row of held) if (row.lotId !== null && lots.has(row.lotId)) lots.set(row.lotId, lots.get(row.lotId)!.minus(openOf(row)))
  // What others reserved of any lot is kept back from the newest, so the oldest still goes first.
  // Nobody else can have what the customer gave, so nothing is kept back from it.
  const theirs = new Set(usable.filter((part) => part.lot?.ownerPartyId != null).map((part) => part.balance.lotId))
  let kept = held.filter((row) => row.lotId === null).reduce<Decimal>((sum, row) => sum.plus(openOf(row)), ZERO)
  const free = [...lots].map(([lotId, quantity]) => ({ lotId, quantity: quantity.gt(0) ? quantity : ZERO }))
  for (const lot of [...free].reverse()) {
    if (theirs.has(lot.lotId)) continue
    const back = Dec.min(kept, lot.quantity)
    lot.quantity = lot.quantity.minus(back)
    kept = kept.minus(back)
  }
  return free.map((lot) => ({ lotId: lot.lotId, free: quantityText(lot.quantity) }))
}

export async function giveToOrder(caller: CommandCaller, body: GiveBody, idempotencyKey?: string) {
  const context: StockContext = stockContextOf(caller)
  const site = await siteFor(caller, body.siteId, INVENTORY_ISSUE, 'body/siteId')
  const itemColourId = body.itemColourId ?? null
  const hideIds = [...new Set(body.hideIds ?? [])]
  const asked = body.quantity ? parseDecimal(body.quantity) : null
  if (Boolean(body.orderId) === Boolean(body.workOrderId)) throw new ValidationError('Say for which order it is.', [{ path: 'body/orderId', ...inWords('An order, or one work order.', 'Un ordine, oppure un ordine di lavoro.') }], 'Di’ per quale ordine è.')
  if (hideIds.length > GIVE_HIDES) throw new ValidationError(`At most ${GIVE_HIDES} hides at once.`, [{ path: 'body/hideIds', ...inWords(`At most ${GIVE_HIDES}.`, `Al massimo ${GIVE_HIDES}.`) }], `Al massimo ${GIVE_HIDES} pelli in una volta.`)
  if (hideIds.length === 0 && (asked === null || !asked.gt(0))) throw new ValidationError('Say how much.', [{ path: 'body/quantity', ...inWords('A number above 0.', 'Un numero maggiore di 0.') }], 'Scrivi quanto.')
  if (hideIds.length > 0 && body.quantity) throw new ValidationError('Hides are given whole.', [{ path: 'body/quantity', ...inWords('Leave it out with hides.', 'Con le pelli lascialo vuoto.') }], 'Le pelli si danno intere.')
  // The brand wall: work of a customer this person does not reach is not found, as an order nobody knows.
  const work = (await caller.withClient((client) => workOf(client, site.id, { ...body, itemColourId }))).filter((row) => mayPick(context, INVENTORY_ISSUE, row))
  if (work.length === 0) throw giveRefused('NO_WORK', 'No open work of this order needs this material: print and start its baskets first, or look at its list of materials.')
  const reason = body.overReason?.trim() || null
  const key = `${GIVE_COMMAND}:${idempotencyKey ?? `g-${newId()}`}`

  const { result } = await runCommand(
    caller,
    { name: GIVE_COMMAND, idempotencyKey, input: body },
    async (tools) => {
      const { tx } = tools
      // Every lock in one order: the work orders' issue locks by id, then the material's reservations (issueInCommand takes them again).
      for (const id of work.map((row) => row.id).sort()) await lockWorkOrderIssues(tx, context.tenantId, id)
      await lockReservations(tx, context.tenantId, [{ siteId: site.id, itemId: body.itemId, itemColourId }])
      const item = (await readItems(tx, [body.itemId])).get(body.itemId)
      if (!item) throw new NotFoundError('Material not found.')
      if (item.tracking === 'HIDE' && hideIds.length === 0) throw new ValidationError('This leather is given hide by hide: choose the hides.', [{ path: 'body/hideIds', ...inWords('Choose the hides.', 'Scegli le pelli.') }], 'Questa pelle si dà pelle per pelle: scegli quali.')
      if (item.tracking !== 'HIDE' && hideIds.length > 0) throw new ValidationError('This material is not kept hide by hide.', [{ path: 'body/hideIds', ...inWords('Give a quantity.', 'Scrivi una quantità.') }], 'Questo materiale non si tiene pelle per pelle.')
      const lying = (await lyingFor(tx, site.id, { itemId: item.id, itemColourId }, work)).filter((entry) => !entry.place.away)
      let part = 0
      let given = ZERO
      let over = ZERO
      const moves: { id: string; workOrderId: string; number: string; baseQuantity: string }[] = []
      const issue = async (to: GiveWork, what: { readonly lotId?: string; readonly itemId?: string; readonly itemColourId?: string | null; readonly hideId?: string; readonly quantity?: string; readonly fromLocationId?: string; readonly ours?: boolean }, isOver: boolean) => {
        part += 1
        const { issue: done } = await issueInCommand(tools, to.id, { ...what, ...(isOver && reason ? { overIssueReason: reason } : {}), ...(what.hideId && body.shadeReason?.trim() ? { shadeOverrideReason: body.shadeReason.trim() } : {}) }, `${key}:${part}`)
        given = given.plus(done.baseQuantity)
        if (done.overIssue) over = over.plus(done.baseQuantity)
        moves.push({ id: done.id, workOrderId: to.id, number: to.number, baseQuantity: done.baseQuantity })
      }
      const mayOver = (to: GiveWork): boolean => context.audience === 'office' && can(actorOf(context), INVENTORY_ISSUE_OVER, { companyId: to.companyId, siteId: to.siteId })
      const tooMuch = (needs: Decimal): never => {
        throw giveRefused('MORE_THAN_NEEDED', `The order still needs ${withUnit(quantityText(needs), item.baseUom, 'en')} of it. More needs a word why.`, { needs: quantityText(needs), may: String(mayOver(work.at(-1)!)) })
      }

      if (hideIds.length > 0) {
        const chosen = hideIds.map((id) => lying.find((entry) => entry.balance.hideId === id))
        if (chosen.some((entry) => entry === undefined)) throw giveRefused('NOT_HERE', 'One of these hides is not in stock any more. Look at the list again.')
        if (chosen.some((entry) => entry!.hold !== null)) throw giveRefused('ON_HOLD', 'One of these hides is on hold: it is not given out until Quality says it is good.')
        const needs = new Map<string, Decimal>()
        for (const row of work) needs.set(row.id, await stillNeeds(tx, row, item.id, itemColourId))
        const total = [...needs.values()].reduce<Decimal>((sum, value) => sum.plus(value.gt(0) ? value : ZERO), ZERO)
        for (const entry of chosen as Lying[]) {
          // A hide goes whole to the first work order that still needs some; the last one takes what is beyond.
          const to = work.find((row) => needs.get(row.id)!.gt(0))
          if (!to && (!reason || !mayOver(work.at(-1)!))) tooMuch(total)
          const target = to ?? work.at(-1)!
          await issue(target, { hideId: entry.balance.hideId! }, to === undefined)
          needs.set(target.id, needs.get(target.id)!.minus(entry.balance.onHand))
        }
      } else {
        const theirsFirst = (a: Lying, b: Lying) => Number(b.lot?.ownerPartyId != null) - Number(a.lot?.ownerPartyId != null)
        // What the customer gave for its own orders goes first (nobody else's is in the list), then ours, the oldest first.
        const usableOf = (entries: readonly Lying[]) => entries.filter((entry) => entry.hold === null && !entry.place.away && !entry.place.blocked).sort((a, b) => theirsFirst(a, b) || oldestFirst(a, b))
        let usable = usableOf(lying)
        let read = moves.length
        let left = asked!
        let total = ZERO
        for (const row of work) {
          const needs = await stillNeeds(tx, row, item.id, itemColourId)
          if (needs.gt(0)) total = total.plus(needs)
        }
        if (asked!.gt(total) && (!reason || !mayOver(work.at(-1)!))) tooMuch(total)
        // Without a lot it is ours: said, so that nobody reads it as the customer's.
        const what = (lotId: string | null) => (lotId === null ? { itemId: item.id, itemColourId, ours: true } : { lotId })
        for (const [index, row] of work.entries()) {
          const last = index === work.length - 1
          if (!left.gt(0)) break
          const needs = await stillNeeds(tx, row, item.id, itemColourId)
          if (!needs.gt(0) && !last) continue
          // What the work orders before this one got of this press is gone: read again what lies here.
          if (read !== moves.length) {
            usable = usableOf(await lyingFor(tx, site.id, { itemId: item.id, itemColourId }, work))
            read = moves.length
          }
          const taken = new Map<string, Decimal>()
          const share = shareGive(quantityText(last ? left : Dec.min(left, needs)), [{ workOrderId: row.id, toIssue: quantityText(needs.gt(0) ? needs : ZERO) }], await freeFor(tools, row, item.baseUom, item.id, itemColourId, usable))
          for (const entry of share.parts) {
            left = left.minus(entry.quantity)
            // A lot that also lies at a blocked place is taken from its open places one by one; else the issue takes it where it lies.
            if (!lying.some((other) => other.place.blocked && other.balance.lotId === entry.lotId)) {
              await issue(row, { ...what(entry.lotId), quantity: entry.quantity }, entry.over)
              continue
            }
            let open = new Dec(entry.quantity)
            for (const place of usable.filter((other) => other.balance.lotId === entry.lotId)) {
              const take = Dec.min(open, place.balance.onHand.minus(taken.get(`${entry.lotId}|${place.place.id}`) ?? ZERO))
              if (!take.gt(0)) continue
              await issue(row, { ...what(entry.lotId), quantity: quantityText(take), fromLocationId: place.place.id }, entry.over)
              taken.set(`${entry.lotId}|${place.place.id}`, (taken.get(`${entry.lotId}|${place.place.id}`) ?? ZERO).plus(take))
              open = open.minus(take)
            }
          }
        }
        if (left.gt(0)) {
          const there = asked!.minus(left)
          const onHold = lying.filter((entry) => entry.hold !== null).reduce<Decimal>((sum, entry) => sum.plus(entry.balance.onHand), ZERO)
          const rolls = [...(await inRollsOf(tx, usable, item.baseUom)).values()].reduce<Decimal>((sum, value) => sum.plus(value), ZERO)
          throw giveRefused('NOT_ENOUGH', `Only ${withUnit(quantityText(there), item.baseUom, 'en')} can be given to this order now.`, { free: quantityText(there), onHold: quantityText(onHold), inRolls: quantityText(rolls) })
        }
      }
      tools.audit({ action: 'inventory.gaveToOrder', recordType: 'Item', recordId: item.id, companyId: site.companyId, siteId: site.id, after: { orderId: body.orderId ?? null, workOrderIds: [...new Set(moves.map((move) => move.workOrderId))], itemColourId, given: quantityText(given), over: quantityText(over), hides: hideIds.length, moveIds: moves.map((move) => move.id) }, ...(reason ? { reason } : {}) })
      return { actId: moves[0]!.id, given: quantityText(given), over: quantityText(over), uom: item.baseUom as Uom, hides: hideIds.length, workOrders: [...new Set(moves.map((move) => move.number))] }
    },
    { ...COMMAND_SETTINGS, timeoutMs: GIVE_MS },
  )
  return result
}
