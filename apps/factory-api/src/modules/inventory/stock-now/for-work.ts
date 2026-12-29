import type { ItemKind } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { asksOneShadePerOrder, shadeLotKey } from '@nexus/factory-domain/inventory/reservations/shade'
import { chooseForWork, type FreePart, type LeftOutWhy, type TakenPart, type WorkLineChoice, type WorkLineRules } from '@nexus/factory-domain/inventory/stock-now/for-work'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTools } from '../../../core/command'
import { issueInCommand } from '../issue/issue'
import { PickRefusedError } from '../issue/picking'
import { readAtWorkOrder, readItems, type ItemRow } from '../issue/store'
import { heldShades, shadeFactsOf, shadeRuleFor } from '../reservations/shade'
import { lockReservations, orderLinesOf, readKeyFacts } from '../reservations/store'
import { freeFor, lyingFor, type GiveWork } from './give'
import { inRollsOf, oldestFirst, type Lying } from './lying'

/**
 * WHAT A WORK GETS WITHOUT A PERSON CHOOSING (factory-domain stock-now/for-work), read from the stock and given: for "Give all to this work"
 * (./give-all) and for "All used?" at Cutting (modules/production/baskets/used). Each part goes through the ONE issue of a work order
 * (../issue), so its rules hold as everywhere; what cannot be given without a choice is left out and named, and stops nothing else.
 */

export interface WorkMaterial {
  readonly itemId: string
  readonly itemColourId: string | null
  /** In the material's base unit. */
  readonly needs: string
}

export interface MaterialName {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly name: string
  readonly colour: string | null
  readonly uom: Uom
}
export interface GivenLine extends MaterialName {
  readonly quantity: string
  /** Leather kept hide by hide: how many. */
  readonly hides: number
}
/** BY_HAND: the issue's own rules refused it: somebody gives it by hand and reads why there. */
export interface LeftOutLine extends MaterialName {
  readonly why: LeftOutWhy | 'BY_HAND'
  readonly needs: string
  readonly here: string
}
type Reads = Pick<CommandTools, 'tx' | 'context'>

interface Known {
  readonly items: ReadonlyMap<string, ItemRow>
  readonly kinds: ReadonlyMap<string, ItemKind>
  readonly colours: ReadonlyMap<string, string>
}

export async function namesOf(tx: Reads['tx'], materials: readonly Pick<WorkMaterial, 'itemId' | 'itemColourId'>[]): Promise<Known> {
  const itemIds = [...new Set(materials.map((row) => row.itemId))]
  const items = await readItems(tx, itemIds)
  const kinds = new Map((await tx.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, kind: true } })).map((row) => [row.id, row.kind]))
  const colourIds = [...new Set(materials.flatMap((row) => (row.itemColourId ? [row.itemColourId] : [])))]
  const colours = new Map((colourIds.length === 0 ? [] : await tx.itemColour.findMany({ where: { id: { in: colourIds } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
  return { items, kinds, colours }
}

const nameOf = (known: Known, material: WorkMaterial): MaterialName => {
  const item = known.items.get(material.itemId)
  if (!item) throw new NotFoundError('Material not found.')
  return { itemId: item.id, itemColourId: material.itemColourId, name: item.name, colour: material.itemColourId ? (known.colours.get(material.itemColourId) ?? null) : null, uom: item.baseUom as Uom }
}

const total = (values: readonly Decimal[]): Decimal => values.reduce<Decimal>((sum, value) => sum.plus(value), ZERO)

/** What of one material would go to the work now, and what of its lot also lies at a closed place (taken place by place then). */
export async function choiceFor(reads: Reads, work: GiveWork, material: WorkMaterial, item: ItemRow, rules: WorkLineRules): Promise<{ readonly choice: WorkLineChoice; readonly lying: readonly Lying[] }> {
  const { tx } = reads
  const key = { itemId: material.itemId, itemColourId: material.itemColourId }
  const lying = (await lyingFor(tx, work.siteId, key, [work])).filter((entry) => !entry.place.away)
  const usable = lying.filter((entry) => entry.hold === null && !entry.place.blocked).sort(oldestFirst)
  const byHide = item.tracking === 'HIDE'
  const facts = await readKeyFacts(tx, { siteId: work.siteId, ...key }, { withOrders: reads.context.audience !== 'floor' })
  const lines = facts.rows.some((row) => row.salesOrderLineId) ? await orderLinesOf(tx, work.id) : new Set<string>()
  const isMine = (row: (typeof facts.rows)[number]) => row.workOrderId === work.id || (row.salesOrderLineId !== null && lines.has(row.salesOrderLineId))
  const mineLots = new Set(facts.rows.filter((row) => isMine(row) && row.lotId !== null && row.hideId === null).map((row) => row.lotId!))
  const mineHides = new Set(facts.rows.filter((row) => isMine(row) && row.hideId !== null).map((row) => row.hideId!))
  const theirs = new Set(usable.filter((entry) => entry.lot?.ownerPartyId != null).map((entry) => entry.balance.lotId))
  // What is free of each lot: less what other work holds, and less what lies in rolls with their own tags.
  const lots = await freeFor(reads, work, item.baseUom, item.id, material.itemColourId, usable)
  const inRolls = byHide ? ZERO : total([...(await inRollsOf(tx, usable, item.baseUom)).values()])
  let free: FreePart[]
  let outOfShade = ZERO
  let shades: string[] = []
  if (byHide) {
    const others = new Set(facts.reservations.filter((row) => row.demandOpen && row.hideId !== null && !mineHides.has(row.hideId)).map((row) => row.hideId!))
    const one = asksOneShadePerOrder(await shadeRuleFor(tx, work.siteId))
    const shadeOf = one ? await shadeFactsOf(tx, usable.flatMap((entry) => (entry.balance.hideId ? [entry.balance.hideId] : []))) : null
    if (one) shades = (await heldShades(tx, { siteId: work.siteId, workOrderId: work.id, salesOrderLineId: null, ...key })).map(shadeLotKey)
    const left = new Map(lots.map((lot) => [lot.lotId, new Dec(lot.free)]))
    free = []
    for (const entry of usable) {
      const { hideId, lotId, onHand } = entry.balance
      if (!hideId || others.has(hideId)) continue
      const shade = shadeOf?.get(hideId) ?? null
      if (shade?.outOfShade) {
        outOfShade = outOfShade.plus(onHand)
        continue
      }
      // A lot that other work reserved a part of: as many whole hides as are free of it.
      const room = left.get(lotId) ?? ZERO
      if (onHand.gt(room)) continue
      left.set(lotId, room.minus(onHand))
      free.push({ lotId, hideId, quantity: quantityText(onHand), mine: mineHides.has(hideId) || mineLots.has(lotId ?? ''), theirs: theirs.has(lotId), shade: shade ? shadeLotKey(shade) : null })
    }
  } else free = lots.map((lot) => ({ lotId: lot.lotId, hideId: null, quantity: lot.free, mine: mineLots.has(lot.lotId ?? ''), theirs: theirs.has(lot.lotId) }))
  const atWork = (await readAtWorkOrder(tx, work.siteId, work.id, key)).filter((row) => new Dec(row.quantity).gt(0))
  const here = total(usable.map((entry) => entry.balance.onHand))
  const choice = chooseForWork(
    {
      needs: material.needs,
      byHide,
      free,
      onHold: quantityText(total(lying.filter((entry) => entry.hold !== null).map((entry) => entry.balance.onHand))),
      inRolls: quantityText(inRolls),
      forOthers: quantityText(Dec.max(ZERO, here.minus(inRolls).minus(outOfShade).minus(total(free.map((part) => new Dec(part.quantity)))))),
      outOfShade: quantityText(outOfShade),
      atWork: { lots: [...new Set(atWork.map((row) => row.lotId))], shades },
    },
    rules,
  )
  return { choice, lying }
}

export interface ForWorkInput {
  readonly tenantId: string
  readonly work: GiveWork
  readonly materials: readonly WorkMaterial[]
  readonly rulesOf: (item: ItemRow, kind: ItemKind | undefined) => WorkLineRules
  /** The front of the act's keys: `<command>:<key>`. */
  readonly key: string
  readonly permission: Permission
  /** It is used already: more than the plan is what happened (issueInCommand `used`). */
  readonly used?: string
}

/** Gives what can go without a choice, inside the caller's command (which holds the work order's issue lock). */
export async function giveForWork(tools: CommandTools, input: ForWorkInput): Promise<{ readonly actId: string | null; readonly given: GivenLine[]; readonly leftOut: LeftOutLine[] }> {
  const { tx } = tools
  const { work } = input
  const known = await namesOf(tx, input.materials)
  // The materials' reservations in one order, before any of them is read (issueInCommand takes them again).
  await lockReservations(tx, input.tenantId, input.materials.map((row) => ({ siteId: work.siteId, itemId: row.itemId, itemColourId: row.itemColourId })))
  const given: GivenLine[] = []
  const leftOut: LeftOutLine[] = []
  let actId: string | null = null
  let part = 0
  for (const material of input.materials) {
    if (!new Dec(material.needs).gt(0)) continue
    const name = nameOf(known, material)
    const item = known.items.get(material.itemId)!
    const { choice, lying } = await choiceFor(tools, work, material, item, input.rulesOf(item, known.kinds.get(item.id)))
    if ('leftOut' in choice) {
      leftOut.push({ ...name, why: choice.leftOut, needs: quantityText(new Dec(material.needs)), here: choice.here })
      continue
    }
    let got = ZERO
    let hides = 0
    const issue = async (what: Parameters<typeof issueInCommand>[2]) => {
      const { issue: done } = await issueInCommand(tools, work.id, what, `${input.key}:${part + 1}`, 'body', { permission: input.permission, ...(input.used ? { used: input.used } : {}) })
      part += 1
      actId ??= done.id
      got = got.plus(done.baseQuantity)
    }
    try {
      for (const entry of choice.take) {
        for (const what of takesOf(entry, material, lying)) await issue(what)
        if (entry.hideId) hides += 1
      }
    } catch (error) {
      // Refused before anything of it moved (the issue refuses before it writes): the rest of the materials goes on.
      if (!(error instanceof PickRefusedError)) throw error
      leftOut.push({ ...name, why: 'BY_HAND', needs: quantityText(new Dec(material.needs).minus(got)), here: quantityText(total(choice.take.map((entry) => new Dec(entry.quantity))).minus(got)) })
    }
    if (got.gt(0)) given.push({ ...name, quantity: quantityText(got), hides })
  }
  return { actId, given, leftOut }
}

/** A hide whole; a lot (or what is kept without lots: ours) by quantity, place by place where some of it lies at a closed place. */
function takesOf(entry: TakenPart, material: WorkMaterial, lying: readonly Lying[]): Parameters<typeof issueInCommand>[2][] {
  if (entry.hideId) return [{ hideId: entry.hideId }]
  const what = entry.lotId === null ? { itemId: material.itemId, itemColourId: material.itemColourId, ours: true } : { lotId: entry.lotId }
  const parts = lying.filter((other) => other.balance.lotId === entry.lotId)
  if (!parts.some((other) => other.place.blocked)) return [{ ...what, quantity: entry.quantity }]
  const takes: Parameters<typeof issueInCommand>[2][] = []
  let open = new Dec(entry.quantity)
  for (const place of parts.filter((other) => !other.place.blocked && other.hold === null).sort(oldestFirst)) {
    const take = Dec.min(open, place.balance.onHand)
    if (!take.gt(0)) continue
    takes.push({ ...what, quantity: quantityText(take), fromLocationId: place.place.id })
    open = open.minus(take)
  }
  return takes
}
