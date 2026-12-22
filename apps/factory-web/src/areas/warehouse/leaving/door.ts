import { OVERRIDE_REASON, tickPasses, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { PAPERS_NOT_ON_FILE } from '@nexus/factory-domain/quality/release/rules'
import { ORDER_WARNING_KINDS, ORDER_WARNING_WORDS, type OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { PLATE, plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { BOX_LABEL_AGAIN, GARMENT_LABELS_OWED } from '@nexus/factory-domain/shipping/leaving/door'
import { isApiError, issuePath } from '../../../lib/api/errors'

/**
 * What a door asks before goods leave, as ONE window (factory-domain shipping/leaving/door; DoorWindow.tsx): "It left", "Pack…",
 * "Send on", "Send pieces" and the shipment's window show the same list, the most important first, each line with its way to put it right,
 * one reason for all that need one, and one press. Pure.
 */
export { BOX_LABEL_AGAIN, GARMENT_LABELS_OWED, PAPERS_NOT_ON_FILE }

/**
 * How a line is answered. STOP: only by putting it right. WORDS: put right, or a reason. TICK: its own yes. WHO: who took the goods the
 * customer fetches. PASS: the press itself is the yes (a payment, a price).
 */
export type DoorWay = 'STOP' | 'WORDS' | 'TICK' | 'WHO' | 'PASS'
export interface DoorStop {
  readonly code: string
  readonly words: string
  readonly said?: { readonly en: string; readonly it: string } | undefined
  readonly way: DoorWay
}
/** What goes with the press the second time. */
export interface Passed {
  readonly overrides?: readonly OrderWarningKind[]
  readonly override?: OverrideInput
}
/** Goods that wait at the door, with what the door asked of them. */
export interface DoorItem {
  /** The shipment; '' while there is none yet ("Pack…" of an order makes it with the press). */
  readonly id: string
  /** Then the order, whose labels and papers it asks about. */
  readonly orderId?: string | undefined
  readonly number: string
  readonly customer?: string | undefined
  readonly stops: readonly DoorStop[]
}

/** The stop of goods the customer fetches: who took them, with which plate, and the note they signed (apps/factory-api shipping/collection). */
export const WHO_TOOK = 'COLLECTION_INCOMPLETE'

const after = (path: string, start: string): string | null => (path.startsWith(start) && path.length > start.length ? path.slice(start.length) : null)
const isKind = (code: string): code is OrderWarningKind => (ORDER_WARNING_KINDS as readonly string[]).includes(code)

/** What a refused press asks; null: it was refused for something else, said in its own words. */
export function doorStopsOf(error: unknown): DoorStop[] | null {
  if (!isApiError(error) || error.status !== 409 || error.issues.length === 0) return null
  const stops: DoorStop[] = []
  for (const issue of error.issues) {
    const path = issuePath(issue)
    const said = { words: issue.message ?? '', ...(issue.words ? { said: issue.words } : {}) }
    const warning = after(path, 'warning/')
    const passable = after(path, 'override/')
    const stop = after(path, 'check/')
    if (warning && isKind(warning)) stops.push({ code: warning, ...said, said: ORDER_WARNING_WORDS[warning], way: 'PASS' })
    else if (passable) stops.push({ code: passable, ...said, way: passable === WHO_TOOK ? 'WHO' : tickPasses(passable) ? 'TICK' : 'WORDS' })
    else if (stop === PAPERS_NOT_ON_FILE) stops.push({ code: stop, ...said, way: 'STOP' })
    else return null
  }
  return stops
}

/** What the person did and wrote in the window. `solved`: a line put right since, by `<shipment>.<code>`. */
export interface DoorDraft {
  readonly reason: string
  readonly ticks: Readonly<Record<string, boolean>>
  readonly who: { readonly name: string; readonly plate: string }
  readonly solved: readonly string[]
}
export const EMPTY_DRAFT: DoorDraft = Object.freeze({ reason: '', ticks: {}, who: { name: '', plate: '' }, solved: [] })
export const solvedKey = (id: string, code: string): string => `${id}.${code}`
const openStops = (item: DoorItem, draft: DoorDraft): DoorStop[] => item.stops.filter((stop) => !draft.solved.includes(solvedKey(item.id, stop.code)))

/** One line of the window: a stop, and all it is about. */
export interface DoorLine {
  readonly code: string
  readonly way: DoorWay
  readonly of: readonly { readonly item: DoorItem; readonly stop: DoorStop; readonly solved: boolean }[]
  /** Put right for all of them. */
  readonly done: boolean
}
/** The lines, each stop once, in the order the server says them (the most important first). */
export function doorLines(items: readonly DoorItem[], draft: DoorDraft): DoorLine[] {
  const order = [PAPERS_NOT_ON_FILE, GARMENT_LABELS_OWED, BOX_LABEL_AGAIN]
  const codes = [...new Set(items.flatMap((item) => item.stops.map((stop) => stop.code)))]
  const rank = (code: string): number => (order.includes(code) ? order.indexOf(code) : isKind(code) ? 100 + ORDER_WARNING_KINDS.indexOf(code) : 10)
  return codes
    .sort((a, b) => rank(a) - rank(b))
    .map((code) => {
      const of = items.flatMap((item) => item.stops.filter((stop) => stop.code === code).map((stop) => ({ item, stop, solved: draft.solved.includes(solvedKey(item.id, code)) })))
      // Of several, one a person may pass and one they may not: the harder one says how the line is answered.
      const way = of.some(({ stop }) => stop.way === 'STOP') ? 'STOP' : of[0]!.stop.way
      return { code, way, of, done: of.every(({ solved }) => solved) }
    })
}

/** Those that may leave with this press: one that waits for a paper of the law stays, the others go. */
export const mayGo = (items: readonly DoorItem[], draft: DoorDraft): DoorItem[] => items.filter((item) => !openStops(item, draft).some((stop) => stop.way === 'STOP'))

/** Why the press waits: a key of the catalogue; null: it does not. */
export function doorHeld(items: readonly DoorItem[], draft: DoorDraft): string | null {
  const going = mayGo(items, draft)
  if (going.length === 0) return 'door.held.papers'
  const open = going.flatMap((item) => openStops(item, draft))
  if (open.some((stop) => stop.way === 'WHO')) {
    if (draft.who.name.trim() === '') return 'took.nameFirst'
    if (draft.who.plate.trim() !== '' && !PLATE.test(plateOf(draft.who.plate))) return 'took.plateWrong'
  }
  if (open.some((stop) => stop.way === 'TICK' && !draft.ticks[stop.code])) return 'door.held.tick'
  if (open.some((stop) => stop.way === 'WORDS') && draft.reason.trim().length < OVERRIDE_REASON.min) return 'door.held.why'
  return null
}
/** A reason is asked only while a line needs one. */
export const asksWhy = (items: readonly DoorItem[], draft: DoorDraft): boolean => mayGo(items, draft).some((item) => openStops(item, draft).some((stop) => stop.way === 'WORDS'))

/**
 * What goes with the press for one of them: only what stopped it and is still open, with what was passed before. `whoReason`: who took the
 * goods is kept, the note they signed is still to come; the history says so.
 */
export function passedOf(item: DoorItem, draft: DoorDraft, before: Passed = {}, whoReason: string | null = null): Passed {
  const open = openStops(item, draft)
  const overrides = ORDER_WARNING_KINDS.filter((kind) => before.overrides?.includes(kind) || open.some((stop) => stop.way === 'PASS' && stop.code === kind))
  const worded = open.filter((stop) => stop.way === 'WORDS').map((stop) => stop.code)
  const ticked = open.filter((stop) => stop.way === 'TICK').map((stop) => stop.code)
  const who = whoReason !== null && open.some((stop) => stop.way === 'WHO') ? [WHO_TOOK] : []
  const codes = [...new Set([...(before.override?.codes ?? []), ...worded, ...ticked, ...who])]
  const reason = [before.override?.reason ?? '', worded.length > 0 ? draft.reason.trim() : '', who.length > 0 ? whoReason! : ''].filter((words, index, all) => words !== '' && all.indexOf(words) === index).join(' · ')
  const ticks = [...new Set([...(before.override?.ticked ?? []), ...ticked])]
  return {
    ...(overrides.length > 0 ? { overrides } : {}),
    ...(codes.length > 0 ? { override: { reason: reason.slice(0, OVERRIDE_REASON.max), codes, ...(ticks.length > 0 && reason !== '' ? { ticked: ticks } : {}) } } : {}),
  }
}
