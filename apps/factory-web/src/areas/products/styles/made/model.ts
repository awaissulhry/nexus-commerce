import type { OverrideWarning } from '../../../../lib/window-shell/override'
import { ROUTE_RULE_WORDS } from '@nexus/factory-domain/product/routing/rules'
import { ApiError, issuePath } from '../../../../lib/api/errors'
import type { Department } from '../../../../lib/department/model'
import type { BomLine, BomView, RoutingView } from '../api'
import { decimalInput } from '../model'
import type { Look, Saved, SaveOut, WaitingOrder } from './api'
import { sized } from '../../../../lib/size'

/**
 * "How it is made", pure: the route as tiles and the materials as rows, what the person changed on them, the changes in words, and what one
 * press sends. The page keeps the changes until the press; nothing is written before.
 */
export const MADE_NS = 'products-made'

/** A department of the route. `stepId`: it was there before (it keeps everything its step holds); null: new. */
export interface Tile {
  readonly key: string
  readonly stepId: string | null
  readonly departmentId: string
  /** What its step has now; of a new one those of the ready route it came from; left out: none. */
  readonly minutes?: string | undefined
}

/** A material that comes in with the press. */
export interface NewMaterial {
  readonly key: string
  readonly itemId: string
  readonly name: string
  readonly qty: string
  readonly uom: BomLine['uom']
  readonly placement: string
  /** Its colour; null: none chosen (the foot of the page says so). */
  readonly colour: MaterialColour | null
  /** It goes by the product's colour: black on the black one. */
  readonly byColour?: ByColour | null
}

/** What a material has for each colour of the product. */
export type ByColour = readonly { readonly colourwayId: string; readonly itemColourId: string | null }[]
export interface ProductColour {
  readonly id: string
  readonly code: string
  readonly name: string
}
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
/** The material's colour for each colour of the product, by their names; null: the product has none, or one of them has no match. */
export function byColourOf(product: readonly ProductColour[], colours: readonly MaterialColour[]): ByColour | null {
  const cells = product.map((one) => ({ colourwayId: one.id, itemColourId: colours.find((colour) => sameName(colour.name, one.name))?.id ?? null }))
  return cells.length > 0 && cells.every((cell) => cell.itemColourId !== null) ? cells : null
}
/** The answer "the product's colour" in a list of colours. */
export const PRODUCT_COLOUR = 'product'
/** A row that had no colour: what it can take, and what is chosen (a colour, PRODUCT_COLOUR, or null). */
export interface RowColour {
  readonly colours: readonly MaterialColour[]
  readonly byColour: ByColour | null
  readonly pick: string | null
}
/** The usual answer: the product's colour where it has all of them, the one colour there is, else none. */
export const usualColour = (colours: readonly MaterialColour[], byColour: ByColour | null): string | null => (byColour ? PRODUCT_COLOUR : colours.length === 1 ? colours[0]!.id : null)

/**
 * What a row that had no colour can take. A row for one colour of the product only names its own: the material's colour of that name is the usual
 * answer, and "the product's colour" is no answer there.
 */
export function rowColourOf(line: Pick<BomLine, 'colourway'>, product: readonly ProductColour[], colours: readonly MaterialColour[]): RowColour {
  if (!line.colourway) {
    const byColour = byColourOf(product, colours)
    return { colours, byColour, pick: usualColour(colours, byColour) }
  }
  const name = line.colourway.name.trim().toLowerCase()
  return { colours, byColour: null, pick: colours.find((one) => one.name.trim().toLowerCase() === name)?.id ?? usualColour(colours, null) }
}

export interface MaterialColour {
  readonly id: string
  readonly name: string
  /** How it looks ("#1a1a1a"), where the library says it. */
  readonly hex?: string | null
}

/** Another material on a row: what the row is for, its amount and its department stay. */
export interface Swap {
  readonly itemId: string
  readonly name: string
  /** The colours the new material comes in. */
  readonly colours: readonly MaterialColour[]
  /** A row with one colour. */
  readonly colourId: string | null
  /** A row whose colour goes by the product's colour: each as the new material has it; null: it has no such colour. */
  readonly byColour: readonly { readonly colourwayId: string; readonly itemColourId: string | null }[] | null
}

/** The same colours on the new material, by their names; a material in one colour only has that one. */
export function swapOf(line: Pick<BomLine, 'colourDependent' | 'colours' | 'itemColour'>, material: { readonly id: string; readonly name: string }, colours: readonly MaterialColour[]): Swap {
  const same = (colour: { readonly name: string } | null): string | null => colours.find((one) => one.name.trim().toLowerCase() === colour?.name.trim().toLowerCase())?.id ?? (colours.length === 1 ? colours[0]!.id : null)
  return {
    itemId: material.id,
    name: material.name,
    colours,
    colourId: line.colourDependent ? null : same(line.itemColour),
    byColour: line.colourDependent ? line.colours.map((cell) => ({ colourwayId: cell.colourwayId, itemColourId: same(cell.itemColour) })) : null,
  }
}

export interface Draft {
  /** null: the route is as it was. */
  readonly route: readonly Tile[] | null
  /** A row's amount as typed. */
  readonly amounts: Readonly<Record<string, string>>
  /** A row's amount for each size as typed (a material whose amount changes with the size). */
  readonly sizes: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly out: readonly string[]
  readonly add: readonly NewMaterial[]
  /** Rows that take another material. */
  readonly swaps: Readonly<Record<string, Swap>>
  /** A department's minutes as typed, by its tile. */
  readonly minutes: Readonly<Record<string, string>>
  /** Rows that had no colour. */
  readonly colours: Readonly<Record<string, RowColour>>
}
export const NO_CHANGE: Draft = Object.freeze({ route: null, amounts: {}, sizes: {}, out: [], add: [], swaps: {}, minutes: {}, colours: {} })

/** The route as tiles; null: work of it is done outside or by no department, and only the full list below changes such a route. */
export function tilesOf(routing: Pick<RoutingView, 'steps'> | null): readonly Tile[] | null {
  if (!routing) return null
  const tiles = routing.steps.map((step) => ({ key: step.id, stepId: step.id, departmentId: step.department?.id ?? '', ...(Number(step.standardMinutes) > 0 ? { minutes: step.standardMinutes } : {}) }))
  return tiles.every((tile) => tile.departmentId !== '') ? tiles : null
}

export const without = (tiles: readonly Tile[], key: string): Tile[] => tiles.filter((tile) => tile.key !== key)

/** The tile one place earlier (-1) or later (1); at the end of the route nothing moves. */
export function moved(tiles: readonly Tile[], key: string, by: -1 | 1): readonly Tile[] {
  const from = tiles.findIndex((tile) => tile.key === key)
  return from < 0 ? tiles : placed(tiles, key, from + by)
}

/** The tile at that place. */
export function placed(tiles: readonly Tile[], key: string, to: number): readonly Tile[] {
  const from = tiles.findIndex((tile) => tile.key === key)
  if (from < 0 || to < 0 || to >= tiles.length || to === from) return tiles
  const next = [...tiles]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

const QUALITY = 5
const PACKING = 6
/** Where a department stands: the factory has one order of them, and the list comes in it. One that got no place there yet (behind Packing) stands before Quality. */
const rankOf = (departments: readonly Department[], id: string): number => {
  const at = departments.findIndex((one) => one.id === id)
  const placeOf = (no: number) => departments.findIndex((one) => one.no === no)
  const packing = placeOf(PACKING)
  return at < 0 || (packing >= 0 && at > packing) ? (placeOf(QUALITY) >= 0 ? placeOf(QUALITY) : packing) - 0.5 : at
}
/** A new department stands after the last one that comes before it in a usual route; nothing stands behind Packing at the end. */
export function added(tiles: readonly Tile[], departmentId: string, key: string, departments: readonly Department[]): Tile[] {
  const rank = rankOf(departments, departmentId)
  const before = tiles.findLastIndex((tile) => rankOf(departments, tile.departmentId) <= rank) + 1
  const isPacking = (id: string | undefined) => departments.find((one) => one.id === id)?.no === PACKING
  const packed = !isPacking(departmentId) && isPacking(tiles.at(-1)?.departmentId)
  const at = packed ? Math.min(before, tiles.length - 1) : before
  return [...tiles.slice(0, at), { key, stepId: null, departmentId }, ...tiles.slice(at)]
}
/** The usual route: the open ones of the six from Pattern to Packing, in the factory's order. */
export const usualRoute = (departments: readonly Department[]): readonly { readonly departmentId: string }[] =>
  departments.flatMap((one) => (one.id && !one.closed && one.no <= PACKING ? [{ departmentId: one.id }] : []))

/** A ready route put on the product: a department that was there keeps its step (and its minutes), each once; a new one brings the ready route's minutes. */
export function taken(base: readonly Tile[], steps: readonly { readonly departmentId: string; readonly minutes?: string | null | undefined }[], keyOf: (index: number) => string): Tile[] {
  const free = [...base]
  return steps.map(({ departmentId, minutes }, index) => {
    const at = free.findIndex((tile) => tile.departmentId === departmentId)
    return at < 0 ? { key: keyOf(index), stepId: null, departmentId, ...(minutes && Number(minutes) > 0 ? { minutes } : {}) } : free.splice(at, 1)[0]!
  })
}

export const sameRoute = (a: readonly Tile[], b: readonly Tile[]): boolean => a.length === b.length && a.every((tile, index) => tile.stepId === b[index]!.stepId && tile.departmentId === b[index]!.departmentId)

/** The minutes of a tile that were typed and are others than it has; null: nothing new. */
export function newMinutes(tile: Tile, draft: Pick<Draft, 'minutes'>): string | null {
  const typed = draft.minutes[tile.key]
  const next = typed === undefined || typed.trim() === '' ? null : amountOf(typed)
  return next !== null && Number(next) !== Number(tile.minutes ?? 0) ? next : null
}
/** The route as the press sends it: what stands on the page, or as it was when only minutes are new. */
const routeOut = (draft: Draft, base: readonly Tile[] | null): readonly Tile[] | null => {
  const route = draft.route ?? base
  if (!route || !base) return null
  return (draft.route && !sameRoute(draft.route, base)) || route.some((tile) => newMinutes(tile, draft) !== null) ? route : null
}

/** An amount as the server takes it; null: not a number above nothing. */
export function amountOf(typed: string): string | null {
  const value = decimalInput(typed, 4)
  return value === null || value === undefined || Number(value) <= 0 ? null : value
}
/** For one size: empty means "this size has none written". */
const sizeAmountOf = (typed: string): string | null | undefined => decimalInput(typed, 4)
const sameNumber = (a: string, b: string): boolean => Number(a) === Number(b)

export interface Words {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

export interface Facts {
  readonly bom: BomView | null
  readonly routing: RoutingView | null
  readonly departments: readonly Department[]
  /** An amount with its unit, as the page writes it. */
  readonly amount: (value: string, uom: BomLine['uom']) => string
  /** Minutes as the page writes them. */
  readonly minutes: (value: string) => string
}

const nameOf = (departments: readonly Department[], id: string): string => departments.find((one) => one.id === id)?.shortName ?? '…'
/** A material's row in one word: its name, and where it goes when the name stands twice. */
const lineName = (line: BomLine, lines: readonly BomLine[]): string => (line.placement && lines.filter((one) => one.item.name === line.item.name).length > 1 ? `${line.item.name} (${line.placement})` : line.item.name)

/** The rows whose amount is no number: the press waits for them. */
export function wrongRows(draft: Draft): readonly string[] {
  // What was taken out is not on the page any more: nothing of it is wrong.
  const stays = ([id]: readonly [string, unknown]) => !draft.out.includes(id)
  const amounts = Object.entries(draft.amounts).filter(stays).filter(([, typed]) => amountOf(typed) === null)
  const sizes = Object.entries(draft.sizes).filter(stays).filter(([, cells]) => Object.values(cells).some((typed) => sizeAmountOf(typed) === undefined))
  const minutes = Object.entries(draft.minutes).filter(([key, typed]) => (!draft.route || draft.route.some((tile) => tile.key === key)) && typed.trim() !== '' && amountOf(typed) === null)
  return [...new Set([...amounts, ...sizes, ...minutes].map(([id]) => id))]
}

function changedAmounts(draft: Draft, bom: BomView | null) {
  const lines = (bom?.lines ?? []).filter((line) => !draft.out.includes(line.id))
  return {
    one: lines.flatMap((line) => {
      const typed = draft.amounts[line.id]
      const next = typed === undefined ? null : amountOf(typed)
      return next !== null && !sameNumber(next, line.qty) ? [{ line, next }] : []
    }),
    sizes: lines.flatMap((line) => {
      const cells = Object.entries(draft.sizes[line.id] ?? {}).flatMap(([size, typed]) => {
        const next = sizeAmountOf(typed)
        const was = line.sizes.find((cell) => cell.size === size)?.qty ?? null
        if (next === undefined || (next === null ? was === null : was !== null && sameNumber(next, was))) return []
        return [{ size, qty: next }]
      })
      return cells.length > 0 ? [{ line, cells }] : []
    }),
  }
}

/** Every change in a few words: the foot of the page says them before the press. */
export function changesOf(draft: Draft, facts: Facts): readonly Words[] {
  const words: Words[] = []
  const base = tilesOf(facts.routing)
  if (draft.route && base && !sameRoute(draft.route, base)) {
    const route = draft.route
    const kept = new Set(route.flatMap((tile) => (tile.stepId ? [tile.stepId] : [])))
    for (const tile of route) if (!tile.stepId) words.push({ key: 'change.departmentIn', params: { name: nameOf(facts.departments, tile.departmentId) } })
    for (const tile of base) if (!kept.has(tile.stepId!)) words.push({ key: 'change.departmentOut', params: { name: nameOf(facts.departments, tile.departmentId) } })
    const before = base.filter((tile) => kept.has(tile.stepId!)).map((tile) => tile.stepId)
    const after = route.flatMap((tile) => (tile.stepId ? [tile.stepId] : []))
    if (before.some((id, index) => id !== after[index])) words.push({ key: 'change.order' })
  }
  for (const tile of draft.route ?? base ?? []) {
    const minutes = tile.stepId ? newMinutes(tile, draft) : null
    if (minutes !== null) words.push({ key: 'change.minutes', params: { name: nameOf(facts.departments, tile.departmentId), minutes: facts.minutes(minutes) } })
  }
  const lines = facts.bom?.lines ?? []
  const changed = changedAmounts(draft, facts.bom)
  for (const { line, next } of changed.one) words.push({ key: 'change.amount', params: { name: lineName(line, lines), from: facts.amount(line.qty, line.uom), to: facts.amount(next, line.uom) } })
  for (const { line, cells } of changed.sizes) words.push({ key: 'change.sizes', params: { name: lineName(line, lines), sizes: cells.map((cell) => sized(cell.size)).join(', ') } })
  for (const line of lines) if (draft.swaps[line.id] && !draft.out.includes(line.id)) words.push({ key: 'change.swap', params: { from: lineName(line, lines), to: draft.swaps[line.id]!.name } })
  for (const line of lines) if (draft.colours[line.id]?.pick && !draft.out.includes(line.id) && !draft.swaps[line.id]) words.push({ key: 'change.colour', params: { name: lineName(line, lines) } })
  for (const line of lines) if (draft.out.includes(line.id)) words.push({ key: 'change.materialOut', params: { name: lineName(line, lines) } })
  for (const row of draft.add) words.push({ key: 'change.materialIn', params: { name: row.name } })
  return words
}

/** What one press sends; `use` false keeps it as a started version. */
export function saveOut(draft: Draft, facts: Pick<Facts, 'bom' | 'routing'>, at: { readonly revisionId: string; readonly version: number }, use: boolean, ask?: string): SaveOut {
  const base = tilesOf(facts.routing)
  const changed = changedAmounts(draft, facts.bom)
  // Another material first: the row's new amount is then an amount of the new one.
  const swapped = (facts.bom?.lines ?? []).flatMap((line) => {
    const swap = draft.out.includes(line.id) ? undefined : draft.swaps[line.id]
    return swap ? [{ lineId: line.id, itemId: swap.itemId, ...(swap.byColour ? { colours: swap.byColour } : { itemColourId: swap.colourId }) }] : []
  })
  const coloured = (facts.bom?.lines ?? []).flatMap((line) => {
    const colour = draft.out.includes(line.id) || draft.swaps[line.id] ? undefined : draft.colours[line.id]
    if (!colour?.pick) return []
    return [colour.pick === PRODUCT_COLOUR && colour.byColour ? { lineId: line.id, colourDependent: true, colours: colour.byColour } : { lineId: line.id, itemColourId: colour.pick }]
  })
  const change = [...swapped, ...coloured, ...changed.one.map(({ line, next }) => ({ lineId: line.id, qty: next })), ...changed.sizes.map(({ line, cells }) => ({ lineId: line.id, sizes: cells }))]
  const add = draft.add.map(({ itemId, qty, uom, placement, colour, byColour }) => ({ itemId, qty, uom, ...(placement.trim() ? { placement: placement.trim() } : {}), ...(byColour ? { colourDependent: true, colours: byColour } : colour ? { itemColourId: colour.id } : {}) }))
  const route = routeOut(draft, base)
  const materials = { ...(change.length > 0 ? { change } : {}), ...(add.length > 0 ? { add } : {}), ...(draft.out.length > 0 ? { remove: draft.out } : {}) }
  return {
    ...at,
    ...(route
      ? {
          route: route.map((tile) => {
            const minutes = newMinutes(tile, draft) ?? (tile.stepId ? undefined : tile.minutes)
            return { ...(tile.stepId ? { stepId: tile.stepId } : {}), departmentId: tile.departmentId, ...(minutes ? { minutes } : {}) }
          }),
        }
      : {}),
    ...(Object.keys(materials).length > 0 ? { materials } : {}),
    use,
    ...(!use && ask ? { ask: ask.slice(0, 200) } : {}),
  }
}

/**
 * Why the server said no, one sentence each: a rule of the route or a started version in the reader's language, a material by its name; `null`:
 * nothing it says for this page. `NEWER`: somebody changed the product in between.
 */
export function refusedBecause(error: unknown, locale: 'en' | 'it', sent: { readonly out: SaveOut; readonly nameOf: (lineId: string) => string; readonly added: readonly string[] } | null): readonly (string | Words)[] | null {
  if (!(error instanceof ApiError) || (error.status !== 400 && error.status !== 409)) return null
  const said = error.issues.flatMap((issue): (string | Words)[] => {
    const path = issuePath(issue)
    const refusal = /^refusal\/(.+)$/.exec(path)?.[1]
    if (refusal) return [issue.words?.[locale] ?? (ROUTE_RULE_WORDS as Readonly<Record<string, { readonly en: string; readonly it: string }>>)[refusal]?.[locale] ?? issue.message ?? '']
    if (/^body\/(steps|route)\b/.test(path)) return [{ key: 'routeRefused' }]
    const row = /^body\/materials\/(change|add)\/(\d+)/.exec(path)
    // Any other stop of the release (the law's, a blocked material) in the server's own words.
    if (!row || !sent) return error.status === 409 ? [issue.words?.[locale] ?? issue.message ?? ''] : []
    const at = Number(row[2])
    const name = row[1] === 'add' ? sent.added[at] : sent.out.materials?.change?.[at] ? sent.nameOf(sent.out.materials.change[at].lineId) : undefined
    return name ? [{ key: 'rowRefused', params: { name } }] : []
  })
  const words = said.filter((one) => one !== '')
  if (words.length > 0) return words.filter((one, index) => words.findIndex((other) => JSON.stringify(other) === JSON.stringify(one)) === index)
  return error.status === 409 ? [{ key: 'newer' }] : null
}

// ---- the orders that wait ----

/** The person's own ticks: true, it takes the new version; false, it keeps its own. An order they did not touch goes by the rule. */
export type Ticks = Readonly<Record<string, boolean>>

/** The ticks as the press sends them; nothing touched: nothing sent. */
export function ticksOut(ticks: Ticks): Pick<SaveOut, 'orders'> {
  const [take, leave] = [true, false].map((on) => Object.keys(ticks).filter((id) => ticks[id] === on))
  if (take!.length + leave!.length === 0) return {}
  return { orders: { ...(take!.length > 0 ? { take } : {}), ...(leave!.length > 0 ? { leave } : {}) } }
}

/** Whether an order takes the new version, as its tick stands now (the server's answer to a tick comes a moment later). */
export const takesIt = (order: WaitingOrder, ticks: Ticks): boolean => (order.mayTick ? (ticks[order.id] ?? order.takes) : false)

/** What the person must have seen before the press: an order whose customer said yes to something else, a certificate that is touched. */
export const mustBeSeen = (look: Look): boolean => look.certificates.length > 0 || look.orders.some((order) => order.yesTo !== null)

/** What will ask a reason at the press, as the one window lists it: known from the look, so nobody is asked twice, one after the other. */
export const knownStops = (look: Look | null): readonly OverrideWarning[] =>
  (look?.stops ?? []).flatMap((stop) => (stop.asks && stop.code ? [{ code: stop.code, words: stop.words, ...(stop.said ? { said: stop.said } : {}) }] : []))

/** The short word on the foot of the page: how many take it, how many stay. */
export function orderCount(look: Look, ticks: Ticks): { readonly take: number; readonly stay: number } {
  const take = look.orders.filter((order) => takesIt(order, ticks)).length
  return { take, stay: look.orders.length - take }
}

/** What the message after the press says beside the version: who took it, who kept theirs, who checks the certificate. */
export function savedWords(answer: Pick<Saved, 'ordersMoved' | 'ordersStayed' | 'certificates' | 'check'>): readonly Words[] {
  const stayed = answer.ordersStayed
  return [
    ...(answer.ordersMoved > 0 ? [{ key: 'said.orders', params: { count: answer.ordersMoved } }] : []),
    ...(stayed.length > 0 ? [{ key: 'said.stayed', params: { count: stayed.length, orders: stayed.slice(0, SAID_ORDERS).map((order) => order.number).join(', ') + (stayed.length > SAID_ORDERS ? ' …' : '') } }] : []),
    ...(answer.check ? [answer.check.asked ? { key: 'said.check', params: { name: answer.check.asked } } : { key: answer.check.failed ? 'said.checkFailed' : 'said.checkNobody' }] : []),
  ]
}
const SAID_ORDERS = 3

/** Rows that stand open from the start; the rest behind "n more materials". */
export const FIRST_ROWS = 8
