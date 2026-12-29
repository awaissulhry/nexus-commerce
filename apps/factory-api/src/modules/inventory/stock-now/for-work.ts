import type { ItemKind } from '@nexus/factory-db'
import { ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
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
  /** A person said which hides: these, and no other. */
  readonly hideIds?: readonly string[]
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
  /** Where a hand finds it: the numbers of the hides, the lots, and the places it lay at. */
  readonly hideCodes: string[]
  readonly lots: string[]
  readonly places: string[]
  /** Needed, and not in the stock's books: everything that is here went. */
  readonly short: string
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

/** The codes a hand reads on the shelf and on the hide. */
export async function codesOf(tx: Reads['tx'], ids: { readonly lotIds: readonly (string | null)[]; readonly hideIds: readonly (string | null)[]; readonly placeIds: readonly string[] }) {
  const some = (values: readonly (string | null)[]) => [...new Set(values.filter((value): value is string => value !== null))]
  const [lotIds, hideIds, placeIds] = [some(ids.lotIds), some(ids.hideIds), some(ids.placeIds)]
  const codes = (rows: readonly { readonly id: string; readonly code: string }[]): ReadonlyMap<string, string> => new Map(rows.map((row) => [row.id, row.code]))
  const lots = codes(lotIds.length === 0 ? [] : await tx.lot.findMany({ where: { id: { in: lotIds } }, select: { id: true, code: true } }))
  const hides = codes(hideIds.length === 0 ? [] : await tx.hide.findMany({ where: { id: { in: hideIds } }, select: { id: true, code: true } }))
  const places = codes(placeIds.length === 0 ? [] : await tx.location.findMany({ where: { id: { in: placeIds } }, select: { id: true, code: true } }))
  const read = (from: ReadonlyMap<string, string>) => (wanted: readonly (string | null)[]) => some(wanted).flatMap((id) => from.get(id) ?? [])
  return { lots: read(lots), hides: read(hides), places: read(places) }
}

const nameOf = (known: Known, material: WorkMaterial): MaterialName => {
  const item = known.items.get(material.itemId)
  if (!item) throw new NotFoundError('Material not found.')
  return { itemId: item.id, itemColourId: material.itemColourId, name: item.name, colour: material.itemColourId ? (known.colours.get(material.itemColourId) ?? null) : null, uom: item.baseUom as Uom }
}

const total = (values: readonly Decimal[]): Decimal => values.reduce<Decimal>((sum, value) => sum.plus(value), ZERO)

/** What of one material would go to the work now, and what of its lot also lies at a closed place (taken place by place then). */
export async function choiceFor(reads: Reads, work: GiveWork, material: WorkMaterial, item: ItemRow, rules: WorkLineRules): Promise<{ readonly choice: WorkLineChoice; readonly lying: readonly Lying[]; /** What a person may choose from, the oldest first. */ readonly free: readonly FreePart[] }> {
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
  return { choice, lying, free }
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
  const went: (Omit<GivenLine, 'hideCodes' | 'lots' | 'places'> & { readonly lotIds: (string | null)[]; readonly hideIds: (string | null)[]; readonly placeIds: string[] })[] = []
  const leftOut: LeftOutLine[] = []
  let actId: string | null = null
  let part = 0
  for (const material of input.materials) {
    if (material.hideIds ? material.hideIds.length === 0 : !new Dec(material.needs).gt(0)) continue
    const name = nameOf(known, material)
    const item = known.items.get(material.itemId)!
    const found = await choiceFor(tools, work, material, item, input.rulesOf(item, known.kinds.get(item.id)))
    const { lying } = found
    const choice: WorkLineChoice = material.hideIds ? { take: chosenOf(material.hideIds, found.free), short: quantityText(ZERO) } : found.choice
    if ('leftOut' in choice) {
      leftOut.push({ ...name, why: choice.leftOut, needs: quantityText(new Dec(material.needs)), here: choice.here })
      continue
    }
    let got = ZERO
    const taken: TakenPart[] = []
    const issue = async (what: Parameters<typeof issueInCommand>[2]) => {
      const { issue: done } = await issueInCommand(tools, work.id, what, `${input.key}:${part + 1}`, 'body', { permission: input.permission, ...(input.used ? { used: input.used } : {}) })
      part += 1
      actId ??= done.id
      got = got.plus(done.baseQuantity)
    }
    try {
      for (const entry of choice.take) {
        for (const what of takesOf(entry, material, lying)) await issue(what)
        taken.push(entry)
      }
    } catch (error) {
      // Refused before anything of it moved (the issue refuses before it writes): the rest of the materials goes on.
      if (!(error instanceof PickRefusedError)) throw error
      leftOut.push({ ...name, why: 'BY_HAND', needs: quantityText(new Dec(material.needs).minus(got)), here: quantityText(total(choice.take.map((entry) => new Dec(entry.quantity))).minus(got)) })
    }
    if (!got.gt(0)) continue
    went.push({
      ...name,
      quantity: quantityText(got),
      hides: taken.filter((entry) => entry.hideId !== null).length,
      short: choice.short,
      lotIds: taken.map((entry) => entry.lotId),
      hideIds: taken.map((entry) => entry.hideId),
      placeIds: taken.flatMap((entry) => placesOf(entry, lying)),
    })
  }
  const codes = await codesOf(tx, { lotIds: went.flatMap((line) => line.lotIds), hideIds: went.flatMap((line) => line.hideIds), placeIds: went.flatMap((line) => line.placeIds) })
  const given = went.map(({ lotIds, hideIds, placeIds, ...line }): GivenLine => ({ ...line, hideCodes: codes.hides(hideIds), lots: codes.lots(lotIds), places: codes.places(placeIds) }))
  return { actId, given, leftOut }
}

/** The hides a person named: each of them still free for this work, else nothing of the answer is written. */
function chosenOf(hideIds: readonly string[], free: readonly FreePart[]): TakenPart[] {
  return [...new Set(hideIds)].map((hideId) => {
    const part = free.find((entry) => entry.hideId === hideId)
    if (!part) throw new ConflictError('This hide is not free here any more. Look again.', 'Questa pelle qui non è più libera. Guarda di nuovo.')
    return { lotId: part.lotId, hideId, quantity: part.quantity }
  })
}

/** Where a part lies: the hide's own place; a lot's places, the oldest first, as far as they make its quantity. */
export function placesOf(entry: TakenPart, lying: readonly Lying[]): string[] {
  const open = lying.filter((other) => !other.place.blocked && other.hold === null)
  if (entry.hideId) return open.filter((other) => other.balance.hideId === entry.hideId).map((other) => other.place.id)
  const places: string[] = []
  let left = new Dec(entry.quantity)
  for (const other of open.filter((one) => one.balance.lotId === entry.lotId).sort(oldestFirst)) {
    if (!left.gt(0)) break
    places.push(other.place.id)
    left = left.minus(other.balance.onHand)
  }
  return places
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
