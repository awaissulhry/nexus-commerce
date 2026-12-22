import { isAway } from '@nexus/factory-domain/inventory/stock-now/rows'
import type { ScanRead } from '../scan/scan-model'
import { codeOfStop, num, openStops, stopHeld, stopKey, stopOfScan, takesWhole, type StopHeld, type Walk, type WalkStop } from '../tasks/issue/picklist/model'
import { codeKey } from '../tasks/shared/as-of'
import type { QueueItem } from '../queue/model'
import type { GiveRow, WarehouseHome } from './api'

/**
 * The warehouse on a phone, the rules without a screen or a network: the ONE list of what to do now in its order, the lines of "Give",
 * what a scan means there, and what of it still waits on the phone. Pure.
 */

export const givePath = (workOrderId: string): string => `/floor/give?work=${encodeURIComponent(workOrderId)}`

// ---- the list --------------------------------------------------------------------------------------------------------------------------

export type Todo =
  | { readonly kind: 'give'; readonly row: GiveRow }
  | { readonly kind: 'delivery'; readonly row: NonNullable<WarehouseHome['comesIn']>['rows'][number] }
  /** What a customer gives for its own order: by the order's number, never by the customer's name. */
  | { readonly kind: 'customer'; readonly row: { readonly id: string; readonly number: string; readonly things: number; readonly first: string } }
  | { readonly kind: 'comesBack'; readonly count: number }
  | { readonly kind: 'putAway'; readonly count: number; readonly first: NonNullable<WarehouseHome['putAway']>['tasks'][number]; readonly more: boolean }
  | { readonly kind: 'send'; readonly boxes: number; readonly more: boolean }
  | { readonly kind: 'count'; readonly row: NonNullable<WarehouseHome['count']>['places'][number] }

/**
 * What to do now, the most urgent first: material somebody waits for, a delivery at the door, goods that lie on the floor, boxes to send, a
 * shelf to count. Work of which nothing is here can only be told, so it stands last. What is empty is not there.
 */
export function todoOf(home: WarehouseHome): Todo[] {
  const give = home.give?.rows ?? []
  const tasks = home.putAway?.tasks ?? []
  return [
    ...give.filter((row) => !row.nothingHere).map((row): Todo => ({ kind: 'give', row })),
    ...(home.comesIn?.rows ?? []).map((row): Todo => ({ kind: 'delivery', row })),
    ...(home.comesIn?.customers ?? []).map((row): Todo => ({ kind: 'customer', row })),
    ...(home.comesBack ? [{ kind: 'comesBack', count: home.comesBack } as const] : []),
    ...(tasks.length > 0 ? [{ kind: 'putAway', count: tasks.length, first: tasks[0]!, more: home.putAway!.more } as const] : []),
    ...(home.send && home.send.boxes > 0 ? [{ kind: 'send', boxes: home.send.boxes, more: home.send.more } as const] : []),
    ...(home.count?.places ?? []).map((row): Todo => ({ kind: 'count', row })),
    ...give.filter((row) => row.nothingHere).map((row): Todo => ({ kind: 'give', row })),
  ]
}

/** How many works the phone holds ready, so they open where there is no network. */
export const HELD_READY = 4

/** The works to hold ready: who waits first, then the list's own order; not what is here in no part. */
export function worksToHold(home: Pick<WarehouseHome, 'calls' | 'give'>): string[] {
  const called = callsInOrder(home.calls ?? []).flatMap((call) => (call.workOrderId && call.givenAt === null ? [call.workOrderId] : []))
  return [...new Set([...called, ...(home.give?.rows ?? []).filter((row) => !row.nothingHere).map((row) => row.workOrderId)])].slice(0, HELD_READY)
}

/** How many rows of the list stand open; the rest is one tap. */
export const TODO_OPEN = 6

/** The calls nobody brought anything for first, then those that got material. */
export const callsInOrder = <Call extends { readonly givenAt: string | null }>(calls: readonly Call[]): Call[] => [...calls.filter((call) => call.givenAt === null), ...calls.filter((call) => call.givenAt !== null)]

// ---- give ------------------------------------------------------------------------------------------------------------------------------

export interface GiveLine {
  readonly key: string
  readonly name: string
  readonly colour: string | null
  readonly uom: string
  /** What is still to give of it. */
  readonly quantity: number
  /** What to take, shelf by shelf. */
  readonly stops: readonly WalkStop[]
  /** What of it is not here, or may not be taken: said with what one can do. */
  readonly short: number
  /** Why some of it that is here may not be taken; null: none is held. */
  readonly held: StopHeld
  /** Where some of it lies outside the house (a workshop, a van), by name: nobody here can take it. */
  readonly awayAt: readonly string[]
  readonly done: boolean
  /** Another material, approved: the name of what it stands in for. It has its own row, its own name and its own unit. */
  readonly insteadOf: string | null
  /** How much of it is here and waits for Quality: nobody may give it yet. */
  readonly waiting: number
}

const WAITS_FOR_QUALITY = ['CR_VI_PENDING', 'QUALITY_HOLD']
const sum = (rows: readonly WalkStop[]): number => Math.round(rows.reduce((all, stop) => all + num(stop.quantity), 0) * 10_000) / 10_000

/** The stops a hand here can reach: what is outside the house is never one to walk to. */
const reachable = (walk: Walk, taken: ReadonlySet<string>): WalkStop[] => openStops(walk, taken).filter((stop) => !isAway(stop.location.kind))

/** The lines of a work's material; `taken`: the stops given on this phone that the office has not read back yet. */
export function giveLines(walk: Walk, taken: ReadonlySet<string>): GiveLine[] {
  const open = reachable(walk, taken)
  const left = openStops(walk, taken)
  const shape = (stops: readonly WalkStop[], all: readonly WalkStop[]) => {
    const heldStop = stops.find((stop) => !stop.issuable)
    return { stops: stops.filter((stop) => stop.issuable), held: heldStop ? stopHeld(heldStop) : null, awayAt: [...new Set(all.filter((stop) => isAway(stop.location.kind)).map((stop) => stop.location.name))] }
  }
  return walk.lines.flatMap((line) => {
    const mine = (rows: readonly WalkStop[], substitutionId: string | null) => rows.filter((stop) => stop.lineKey === line.key && stop.substitutionId === substitutionId)
    const gone = (substitutionId: string | null) => mine(walk.stops, substitutionId).filter((stop) => taken.has(stopKey(stop)))
    // `toPick` is the line's own material: what an approved substitute stands for is not in it.
    const ownLeft = line.covered ? 0 : Math.max(0, num(line.toPick) - sum(gone(null)))
    const own = shape(mine(open, null), mine(left, null))
    const waiting = (line.held ?? []).filter((entry) => WAITS_FOR_QUALITY.includes(entry.reason)).reduce((all, entry) => all + num(entry.onHand), 0)
    const ownLine: GiveLine = {
      key: line.key,
      name: line.itemName,
      colour: line.colourCode,
      uom: line.baseUom,
      quantity: ownLeft,
      ...own,
      // Hides are whole: the last one may be more than is needed.
      short: Math.max(0, Math.round((ownLeft - sum(own.stops)) * 10_000) / 10_000),
      done: ownLeft <= 0,
      insteadOf: null,
      waiting,
    }
    const approved = line.substitutes ?? []
    const ids = [...new Set([...approved.filter((entry) => ['APPROVED', 'ISSUED'].includes(entry.status)).map((entry) => entry.id), ...walk.stops.flatMap((stop) => (stop.lineKey === line.key && stop.substitutionId ? [stop.substitutionId] : []))])]
    const others = ids.flatMap((id): GiveLine[] => {
      const known = approved.find((entry) => entry.id === id)
      const stop = walk.stops.find((entry) => entry.substitutionId === id)
      const name = stop?.itemName ?? known?.substitute?.item.name
      const uom = stop?.baseUom ?? known?.substitute?.item.baseUom
      if (name === undefined || uom === undefined) return []
      const part = shape(mine(open, id), mine(left, id))
      const done = known?.status === 'ISSUED' || (gone(id).length > 0 && mine(left, id).length === 0)
      const quantity = done ? 0 : Math.max(sum(mine(left, id)), num(known?.baseQuantity ?? '0'))
      return [{ key: `instead|${id}`, name, colour: stop?.colourCode ?? known?.substitute?.colour?.code ?? null, uom, quantity, ...part, short: Math.max(0, Math.round((quantity - sum(part.stops)) * 10_000) / 10_000), done, insteadOf: line.itemName, waiting: 0 }]
    })
    // All of it is another material now: only that has a row.
    const replaced = others.length > 0 && line.covered && num(line.substituted) > 0 && num(line.substituted) >= num(line.toIssue)
    return replaced ? others : [ownLine, ...others]
  })
}

export const doneOf = (lines: readonly GiveLine[]): { readonly done: number; readonly all: number } => ({ done: lines.filter((line) => line.done).length, all: lines.length })

/** Lines to give in the order of the shelves, then what is short, then what is done. */
export function linesInOrder(lines: readonly GiveLine[]): GiveLine[] {
  const rank = (line: GiveLine) => (line.done ? 2 : line.stops.length > 0 ? 0 : 1)
  return [...lines].sort((a, b) => rank(a) - rank(b) || (a.stops[0]?.turn ?? 0) - (b.stops[0]?.turn ?? 0))
}

/** A substitute somebody approved is shown before it goes: once the office has it, it stays with the work. */
export const shownFirst = (stop: Pick<WalkStop, 'substitutionId'>): boolean => stop.substitutionId !== null

/**
 * A substitute goes in ONE press, all of it: the first give ends its approval, whatever the quantity, and the rest could never follow. So its
 * hides are gathered first, and what is not all here is not given at all: the office is told.
 */
export interface Together {
  readonly substitutionId: string
  readonly name: string
  readonly uom: string
  readonly stops: readonly WalkStop[]
  readonly total: number
  readonly hides: boolean
  /** Why it cannot go now: a part of it is not here or may not be taken; or it lies in several lots, which one press cannot name. */
  readonly held: 'notAll' | 'lots' | null
}
export function togetherOf(walk: Walk, substitutionId: string): Together | null {
  const stops = walk.stops.filter((stop) => stop.substitutionId === substitutionId)
  const [first] = stops
  if (!first) return null
  const total = Math.round(stops.reduce((sum, stop) => sum + num(stop.quantity), 0) * 10_000) / 10_000
  const approved = walk.lines.flatMap((line) => line.substitutes ?? []).find((entry) => entry.id === substitutionId)
  const hides = first.hideId !== null
  const short = stops.some((stop) => !stop.issuable || isAway(stop.location.kind)) || (approved !== undefined && total < num(approved.baseQuantity) - 0.00005)
  return { substitutionId, name: first.itemName, uom: first.baseUom, stops, total, hides, held: short ? 'notAll' : !hides && new Set(stops.map((stop) => stop.lotId)).size > 1 ? 'lots' : null }
}
/** Its one issue: the hides by name; else the lot (or the thing) with all of it, from its shelf, or from wherever it lies when that is several. */
export function togetherBody(together: Together): { readonly hideIds: readonly string[] } | { readonly code: string; readonly quantity: string; readonly fromLocationId?: string } {
  if (together.hides) return { hideIds: together.stops.map((stop) => stop.hideId!) }
  const [first] = together.stops
  return { code: codeOfStop(first!), quantity: together.total.toFixed(4), ...(together.stops.length === 1 ? { fromLocationId: first!.location.id } : {}) }
}

export type GiveScan =
  | { readonly kind: 'give'; readonly stop: WalkStop }
  | { readonly kind: 'held'; readonly why: Exclude<StopHeld, null> }
  /** A shelf with several things of this work, or with hides: the thing itself says which. */
  | { readonly kind: 'scanTheThing'; readonly things: number }
  /** Not on this list: another lot of it, perhaps. The office knows. */
  | { readonly kind: 'other'; readonly code: string }
  | { readonly kind: 'wrong'; readonly why: 'typo' | 'otherFactory' | 'badge' }

/** What a scan at "Give" means: the thing, or its shelf when only one thing of the work lies there. */
export function giveScan(walk: Walk | null, taken: ReadonlySet<string>, read: ScanRead): GiveScan {
  if (read.kind === 'typo' || read.kind === 'otherFactory' || read.kind === 'badge') return { kind: 'wrong', why: read.kind }
  const here = walk && { ...walk, stops: walk.stops.filter((entry) => !isAway(entry.location.kind)) }
  const stop = stopOfScan(here, taken, read)
  if (stop) {
    const held = stopHeld(stop)
    return held ? { kind: 'held', why: held } : { kind: 'give', stop }
  }
  const at = openStops(here, taken).filter((entry) => [entry.location.labelCode, entry.location.code].some((code) => code !== null && codeKey(code) === codeKey(read.code)))
  if (at.length > 0) {
    const free = at.filter((entry) => entry.issuable)
    if (free.length === 0) return { kind: 'held', why: stopHeld(at[0]!)! }
    return free.length === 1 && !takesWhole(free[0]!) ? { kind: 'give', stop: free[0]! } : { kind: 'scanTheThing', things: free.length }
  }
  return { kind: 'other', code: read.code }
}

/** Why the office did not take it, in the floor's own words: this page's, else those of the pick list; never the server's sentence. */
export function refusedWords(code: string, own: (key: string) => string, issue: (key: string) => string): string {
  const mine = own(`refused.${code}`)
  if (mine !== `refused.${code}`) return mine
  const list = issue(`refusal.${code}.message`)
  return list === `refusal.${code}.message` ? own('refused.other') : list
}

/**
 * What is left of the walk after what this phone gave and the office has not read back: a stop given in part keeps the rest of it, and its
 * line needs so much less. `taken`: the stops given whole.
 */
export function leftHere(walk: Walk | null, items: readonly QueueItem[]): { readonly walk: Walk | null; readonly taken: ReadonlySet<string> } {
  if (!walk) return { walk, taken: new Set() }
  const given = givenHere(walk, items)
  const taken = new Set(walk.stops.filter((stop) => (given.get(stopKey(stop)) ?? 0) >= num(stop.quantity) - 0.00005 && given.has(stopKey(stop))).map(stopKey))
  const part = (stop: WalkStop) => (taken.has(stopKey(stop)) ? 0 : (given.get(stopKey(stop)) ?? 0))
  if (walk.stops.every((stop) => part(stop) === 0)) return { walk, taken }
  return {
    taken,
    walk: {
      ...walk,
      stops: walk.stops.map((stop) => (part(stop) > 0 ? { ...stop, quantity: (num(stop.quantity) - part(stop)).toFixed(4) } : stop)),
      lines: walk.lines.map((line) => {
        const less = walk.stops.filter((stop) => stop.lineKey === line.key && stop.substitutionId === null).reduce((sum, stop) => sum + part(stop), 0)
        return less > 0 ? { ...line, toPick: Math.max(0, num(line.toPick) - less).toFixed(4) } : line
      }),
    },
  }
}

/** The stops whose issue still waits on this phone (also after a reload), or that the office took after the list was read. */
function givenHere(walk: Walk, items: readonly QueueItem[]): ReadonlyMap<string, number> {
  const given = new Map<string, number>()
  const whole = (stop: WalkStop) => (given.get(stopKey(stop)) ?? 0) >= num(stop.quantity) - 0.00005 && given.has(stopKey(stop))
  for (const item of items) {
    if (item.kind !== 'inventory.pick.issue' && item.kind !== 'inventory.substitute.issue') continue
    const waits = item.state === 'waiting' && item.refusal === null
    const fresh = item.state === 'recorded' && Date.parse(item.occurredAt) > Date.parse(walk.asOf)
    if (!waits && !fresh) continue
    if (item.kind === 'inventory.pick.issue' && item.payload.workOrderId !== walk.workOrder.id) continue
    if (item.kind === 'inventory.substitute.issue') {
      // In one press, all of it.
      for (const stop of walk.stops) if (stop.substitutionId !== null && stop.substitutionId === item.payload.substitutionId) given.set(stopKey(stop), num(stop.quantity))
      continue
    }
    const stop = walk.stops.find(
      (entry) =>
        !whole(entry) &&
        entry.location.id === item.payload.fromLocationId &&
        codeKey(codeOfStop(entry)) === codeKey(String(item.payload.code ?? '')) &&
        entry.substitutionId === null,
    )
    if (stop) given.set(stopKey(stop), (given.get(stopKey(stop)) ?? 0) + (item.payload.quantity === undefined ? num(stop.quantity) : num(String(item.payload.quantity))))
  }
  return given
}

/** How long the one who gave takes it back (the office's own minutes, less a moment for the way there). */
export const GIVE_UNDO_MS = 5 * 60_000 - 5_000

const COUNTED = new Set(['PCS', 'PAIR', 'SET', 'HIDE', 'SIDE', 'ROLL', 'CONE', 'BOX'])
/** A quantity as a person reads it: pieces whole, the rest with two digits at most. */
export const digitsOf = (uom: string): number => (COUNTED.has(uom) ? 0 : 2)

// ---- the camera that stays on ----------------------------------------------------------------------------------------------------------

/** A label that left the picture this long ago is a new scan. */
const AGAIN_MS = 2_500

/**
 * What of the camera's reads is a scan: a label counts once while it stays in the picture, also while the page rests (it reads, a window is
 * open) and after it. While the page rests another label is not taken, and counts as soon as the page is ready.
 */
export function scanGate(): (code: string, resting: boolean, at: number, inHand?: string | null) => boolean {
  let last: { code: string; at: number } | null = null
  return (code, resting, at, inHand = null) => {
    // The thing in hand (or the shelf that is open) is no answer to "and where?".
    if (inHand !== null && codeKey(code) === codeKey(inHand)) return false
    const same = last !== null && last.code === code && at - last.at < AGAIN_MS
    if (same) last = { code, at }
    if (same || resting) return false
    last = { code, at }
    return true
  }
}
