import { OVERRIDE_REASON, tickPasses, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { PACK_POINTS_NOT_TICKED } from '@nexus/factory-domain/quality/final/rules'
import { PAPERS_NOT_ON_FILE } from '@nexus/factory-domain/quality/release/rules'
import { ORDER_WARNING_KINDS, ORDER_WARNING_WORDS, type OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { PLATE, plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { BOX_LABEL_AGAIN, BOX_LABEL_BY_HAND, BOX_LABEL_NEW_ON, BOX_LABEL_NOT_OUT, BOX_LABEL_OLD_ON, COURIER_LABEL_MISSING, GARMENT_LABELS_OWED, LABEL_COMES_WITHIN_MS, NOTE_NOT_OUT, NOTE_WITH_GOODS, PACK_POINTS_SAID } from '@nexus/factory-domain/shipping/leaving/door'
import { isApiError, issuePath } from '../../../lib/api/errors'

/**
 * What a door asks before goods leave, as ONE window (factory-domain shipping/leaving/door; DoorWindow.tsx): "It left", "Pack…",
 * "Send on", "Send pieces" and the shipment's window show the same list, the most important first, each line with its way to put it right,
 * one reason for all that need one, and one press. A paper of the LAW is never passed with that reason: it has a tick and words of its own. Nor is an old label on a box. Pure.
 */
export { BOX_LABEL_AGAIN, BOX_LABEL_BY_HAND, BOX_LABEL_NEW_ON, BOX_LABEL_NOT_OUT, BOX_LABEL_OLD_ON, COURIER_LABEL_MISSING, GARMENT_LABELS_OWED, NOTE_NOT_OUT, NOTE_WITH_GOODS, PACK_POINTS_NOT_TICKED, PAPERS_NOT_ON_FILE }

/**
 * How a line is answered. STOP: only by putting it right. LAW: a paper of the law, passed with a tick and a reason of its own. WORDS: put
 * right, or a reason. TICK: its own yes. WHO: who took the goods the
 * customer fetches. PASS: the press itself is the yes (a payment, a price). LABEL: a label on a box that is not true any more, or a delivery note
 * that never came out: a new one, or words about it alone; the reason for the others never passes it. OWN: the same for the tag, the paper and the bag: words about them alone.
 */
export type DoorWay = 'STOP' | 'LAW' | 'WORDS' | 'TICK' | 'WHO' | 'PASS' | 'LABEL' | 'OWN'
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
  /** Then the orders it is made of, whose labels it asks about: every one of them. */
  readonly orderIds?: readonly string[] | undefined
  /** Only some pieces of the shipment go, and it left the factory before: their labels can not be printed here any more. */
  readonly gone?: boolean | undefined
  /** Nothing of it is packed yet: the press that was refused took the packing back too. No courier's label can be bought before it is. */
  readonly unpacked?: boolean | undefined
  /** Only these products go: their papers alone count. */
  readonly styleIds?: readonly string[] | undefined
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
    else if (passable) stops.push({ code: passable, ...said, way: passable === WHO_TOOK ? 'WHO' : passable === PAPERS_NOT_ON_FILE ? 'LAW' : passable === BOX_LABEL_AGAIN || passable === BOX_LABEL_OLD_ON || passable === NOTE_NOT_OUT ? 'LABEL' : passable === PACK_POINTS_NOT_TICKED ? 'OWN' : tickPasses(passable) ? 'TICK' : 'WORDS' })
    else if (stop === PAPERS_NOT_ON_FILE) stops.push({ code: stop, ...said, way: 'STOP' })
    else return null
  }
  return stops
}

/** A label comes out in seconds: this long after the last one that did, the next one did not. The server counts the same. */
export const COMES_WITHIN_MS = LABEL_COMES_WITHIN_MS
/** The questions about a box's label (factory-domain shipping/leaving/door). One print answers them all. */
export const BOX_LINES: readonly string[] = [BOX_LABEL_AGAIN, BOX_LABEL_OLD_ON, BOX_LABEL_NOT_OUT]
/** What a person says of the label on a box, by its code. */
export const BOX_ANSWERS: readonly string[] = [BOX_LABEL_NEW_ON, BOX_LABEL_BY_HAND, BOX_LABEL_NOT_OUT]
/**
 * Whether a person may say that the label is on the box: of one that never came out, or a new one that was sent, by whichever page, at any time. Of
 * one that is not true any more only after this window sent a new one (`anew`), for every box of the line: the old one is on the box too.
 */
export const mayBeOnBox = (line: Pick<DoorLine, 'code' | 'of'>, anew: readonly string[]): boolean => line.code === BOX_LABEL_NOT_OUT || line.code === BOX_LABEL_OLD_ON || (line.code === BOX_LABEL_AGAIN && line.of.every(({ item, solved }) => solved || anew.includes(item.id)))
/**
 * The boxes a press prints, on the printer or as a PDF: those whose label is due, and those this window sent before that did not come out. A label
 * that was sent is not due any more in the server's list, also when the printer never answers: the next press still means it. With neither, those
 * another person just sent, still on their way. None at all: there is nothing to print here any more.
 */
export function boxesToPrint(read: { readonly due: readonly { readonly parcelId: string }[]; readonly prints?: Parameters<typeof printSaid>[1] | undefined }, before: readonly string[]): string[] {
  const is = (state: 'WAITS' | 'PRINTED') => (read.prints ?? []).filter((print) => print.state === state).map((print) => print.parcelId)
  const out = is('PRINTED')
  const mine = [...new Set([...read.due.map((box) => box.parcelId), ...before.filter((id) => !out.includes(id))])]
  return mine.length > 0 ? mine : is('WAITS')
}
/** With nothing left to print: whether the printer said of every label that it came out. Else nobody knows why none is due, and the window does not say "printed". */
export const allCameOut = (read: { readonly prints?: Parameters<typeof printSaid>[1] | undefined }): boolean => (read.prints ?? []).length > 0 && read.prints!.every((print) => print.state === 'PRINTED')
/** What the printer says of the labels just sent to it: all printed, one failed, or still on their way. */
export function printSaid(boxIds: readonly string[], prints: readonly { readonly parcelId: string; readonly state: 'WAITS' | 'PRINTED' | 'FAILED' }[]): 'WAITS' | 'PRINTED' | 'FAILED' {
  const states = boxIds.map((id) => prints.find((print) => print.parcelId === id)?.state ?? 'WAITS')
  return states.includes('FAILED') ? 'FAILED' : states.every((state) => state === 'PRINTED') ? 'PRINTED' : 'WAITS'
}
/**
 * Waits for the printer's word. A label sent is not a label on paper: only its "printed" counts. LATE: it failed, or nothing came in time; STOPPED:
 * the person went another way meanwhile. A read that fails is tried again.
 */
export async function printerSays(boxIds: readonly string[], read: () => Promise<Parameters<typeof printSaid>[1]>, wait: { readonly sleep: () => Promise<void>; readonly now: () => number; readonly stopped: () => boolean }): Promise<'PRINTED' | 'LATE' | 'STOPPED'> {
  let until = wait.now() + COMES_WITHIN_MS
  let out = 0
  for (;;) {
    await wait.sleep()
    if (wait.stopped()) return 'STOPPED'
    const prints = await read().catch(() => [])
    const said = printSaid(boxIds, prints)
    if (wait.stopped()) return 'STOPPED'
    if (said === 'PRINTED') return 'PRINTED'
    // Thirty boxes need their time: each label that comes out gives the next one its own seconds.
    const now = prints.filter((print) => print.state === 'PRINTED' && boxIds.includes(print.parcelId)).length
    if (now > out) until = wait.now() + COMES_WITHIN_MS
    out = Math.max(out, now)
    if (said === 'FAILED' || wait.now() >= until) return 'LATE'
  }
}

/** Who fetched the goods, and the plate of the car. */
export interface Taker {
  readonly name: string
  readonly plate: string
}
/** What the person did and wrote in the window. `solved`: a line put right since, by `<goods>.<code>` (nameOf). */
export interface DoorDraft {
  readonly reason: string
  /** The paper of the law: its own yes and its own words. `name`: what the history calls it beside another reason. */
  readonly law: { readonly yes: boolean; readonly reason: string; readonly name: string }
  /** Of the tag, the paper and the bag: words of their own, and what the history calls them. */
  readonly pack: { readonly reason: string; readonly name: string }
  readonly ticks: Readonly<Record<string, boolean>>
  readonly who: Taker
  /** Goods of several customers in one press: who took each of them, by the goods' name (nameOf); one that is not here: `who`. */
  readonly takers: Readonly<Record<string, Taker>>
  readonly solved: readonly string[]
  /** What a person says of ONE line, in ready words, by `<goods>.<code>`: it answers that line and no other, and goes into the history. `code`: the answer the press names. */
  readonly said: Readonly<Record<string, { readonly words: string; readonly code: string }>>
  /** The goods (door item ids) this window sent new labels of to a printer: that moved their version, whatever the printer says. */
  readonly printed: readonly string[]
  /** What was green in the question before this one, and is asked again: only an act makes it green now, never a read alone. */
  readonly stuck: readonly string[]
}
export const EMPTY_DRAFT: DoorDraft = Object.freeze({ reason: '', law: { yes: false, reason: '', name: '' }, pack: { reason: '', name: '' }, ticks: {}, who: { name: '', plate: '' }, takers: {}, solved: [], said: {}, printed: [], stuck: [] })
/** What goods are called in the window's answers: their shipment, or the orders it is still to be made of. */
export const nameOf = (item: Pick<DoorItem, 'id' | 'orderIds'>): string => item.id || (item.orderIds ?? []).join('+')
/** Who took these goods. */
export const takerOf = (draft: Pick<DoorDraft, 'who' | 'takers'>, item: Pick<DoorItem, 'id' | 'orderIds'>): Taker => draft.takers[nameOf(item)] ?? draft.who
/**
 * The goods that somebody fetches, those of one customer together: one name for each group. A name and a plate that are kept already (`kept`, by nameOf) stay with their
 * own goods, so two people who came for one customer are two groups.
 */
export function takerGroups(items: readonly DoorItem[], kept: Readonly<Record<string, Taker>>): (readonly DoorItem[])[] {
  const groups = new Map<string, DoorItem[]>()
  for (const item of items.filter((one) => one.stops.some((stop) => stop.way === 'WHO'))) {
    const key = JSON.stringify([item.customer ?? '', kept[nameOf(item)] ?? null])
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  return [...groups.values()]
}
export const solvedKey = (item: Pick<DoorItem, 'id' | 'orderIds'>, code: string): string => `${nameOf(item)}.${code}`
const answered = (item: DoorItem, code: string, draft: DoorDraft): boolean => draft.solved.includes(solvedKey(item, code)) || draft.said[solvedKey(item, code)] !== undefined
const openStops = (item: DoorItem, draft: DoorDraft): DoorStop[] => item.stops.filter((stop) => !answered(item, stop.code, draft))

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
  const order = [PAPERS_NOT_ON_FILE, GARMENT_LABELS_OWED, BOX_LABEL_AGAIN, BOX_LABEL_OLD_ON, BOX_LABEL_NOT_OUT, NOTE_NOT_OUT, COURIER_LABEL_MISSING]
  const codes = [...new Set(items.flatMap((item) => item.stops.map((stop) => stop.code)))]
  const rank = (code: string): number => (order.includes(code) ? order.indexOf(code) : isKind(code) ? 100 + ORDER_WARNING_KINDS.indexOf(code) : 10)
  return codes
    .sort((a, b) => rank(a) - rank(b))
    .map((code) => {
      const of = items.flatMap((item) => item.stops.filter((stop) => stop.code === code).map((stop) => ({ item, stop, solved: answered(item, code, draft) })))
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
  const takers = going.filter((item) => openStops(item, draft).some((stop) => stop.way === 'WHO')).map((item) => takerOf(draft, item))
  if (takers.some((taker) => taker.name.trim() === '')) return 'took.nameFirst'
  if (takers.some((taker) => taker.plate.trim() !== '' && !PLATE.test(plateOf(taker.plate)))) return 'took.plateWrong'
  if (open.some((stop) => stop.way === 'LAW') && (!draft.law.yes || draft.law.reason.trim().length < OVERRIDE_REASON.min)) return 'door.held.law'
  if (open.some((stop) => stop.way === 'LABEL')) return open.some((stop) => stop.way === 'LABEL' && stop.code !== NOTE_NOT_OUT) ? 'door.held.box' : 'door.held.note'
  if (open.some((stop) => stop.way === 'TICK' && !draft.ticks[stop.code])) return 'door.held.tick'
  if (open.some((stop) => stop.way === 'OWN') && draft.pack.reason.trim().length < OVERRIDE_REASON.min) return 'door.held.pack'
  if (open.some((stop) => stop.way === 'WORDS') && draft.reason.trim().length < OVERRIDE_REASON.min) return 'door.held.why'
  return null
}
/** A paper of the law that a person may pass is still open: of several, also beside one that nobody may pass. */
export const asksLaw = (items: readonly DoorItem[], draft: DoorDraft): boolean => mayGo(items, draft).some((item) => openStops(item, draft).some((stop) => stop.way === 'LAW'))
/** The window's next question starts from what was typed only when it asks the very same; who fetched the goods stays in any case. A line is never green before it is read again. */
export const nextDraft = (draft: DoorDraft, same: boolean): DoorDraft => ({
  ...(same ? draft : EMPTY_DRAFT),
  who: draft.who,
  takers: draft.takers,
  solved: [],
  printed: [],
  // Asked again about an old label: the word about the new one was of a label that is old by now.
  said: same ? Object.fromEntries(Object.entries(draft.said).filter(([key]) => !key.endsWith(`.${BOX_LABEL_AGAIN}`))) : {},
  stuck: draft.solved,
})
/** Whether the person's answers moved these goods on, so the press must name the version they have now: a label printed here, or put right here. */
export const movedByAnswer = (draft: DoorDraft, id: string): boolean => draft.printed.includes(id) || draft.solved.some((key) => key.startsWith(`${id}.`))
/** The longest words about the law, and about the tag, the paper and the bag; the one reason for the others takes the room that is left. */
export const LAW_MAX = 180
export const PACK_MAX = 100
export const whyMax = (beside: { readonly law: boolean; readonly pack: boolean }): number => OVERRIDE_REASON.max - (beside.law ? 240 : 0) - (beside.pack ? 140 : 0)
/** The words about the tag, the paper and the bag are still asked. */
export const asksPack = (items: readonly DoorItem[], draft: DoorDraft): boolean => mayGo(items, draft).some((item) => openStops(item, draft).some((stop) => stop.way === 'OWN'))
/** A reason is asked only while a line needs one. */
export const asksWhy = (items: readonly DoorItem[], draft: DoorDraft): boolean => mayGo(items, draft).some((item) => openStops(item, draft).some((stop) => stop.way === 'WORDS'))

/**
 * What goes with the press for one of them: only what stopped it and is still open, with what was passed before. `whoReason`: who took the
 * goods is kept, the note they signed is still to come; the history says so.
 */
export function passedOf(item: DoorItem, draft: DoorDraft, before: Passed = {}, whoReason: string | null = null): Passed {
  const open = openStops(item, draft)
  const overrides = ORDER_WARNING_KINDS.filter((kind) => before.overrides?.includes(kind) || open.some((stop) => stop.way === 'PASS' && stop.code === kind))
  const law = open.filter((stop) => stop.way === 'LAW').map((stop) => stop.code)
  const worded = open.filter((stop) => stop.way === 'WORDS').map((stop) => stop.code)
  const own = open.some((stop) => stop.way === 'OWN')
  const ticked = open.filter((stop) => stop.way === 'TICK').map((stop) => stop.code)
  // "The new label is on the box" says that it came out too, whichever of the two the server asks about by now.
  const said = item.stops.flatMap((stop) => {
    const word = draft.said[solvedKey(item, stop.code)]
    if (word === undefined || draft.solved.includes(solvedKey(item, stop.code))) return []
    return [{ codes: word.code === BOX_LABEL_NEW_ON ? [BOX_LABEL_NEW_ON, BOX_LABEL_NOT_OUT] : [word.code], words: word.words }]
  })
  const who = whoReason !== null && open.some((stop) => stop.way === 'WHO') ? [WHO_TOOK] : []
  const codes = [...new Set([...(before.override?.codes ?? []), ...law, ...(own ? [PACK_POINTS_SAID] : []), ...worded, ...said.flatMap((one) => one.codes), ...ticked, ...who])]
  // Beside another reason each says what it is about: the history never gives the word about a label as the word about the law.
  const other = worded.length > 0 || own || said.length > 0 || who.length > 0 || Boolean(before.override?.reason)
  const lawWords = law.length === 0 ? '' : other && draft.law.name ? `${draft.law.name}: ${draft.law.reason.trim()}` : draft.law.reason.trim()
  const reason = [before.override?.reason ?? '', lawWords, own ? `${draft.pack.name ? `${draft.pack.name}: ` : ''}${draft.pack.reason.trim()}` : '', worded.length > 0 ? draft.reason.trim() : '', ...said.map((one) => one.words), who.length > 0 ? whoReason! : ''].filter((words, index, all) => words !== '' && all.indexOf(words) === index).join(' · ')
  const ticks = [...new Set([...(before.override?.ticked ?? []), ...ticked])]
  return {
    ...(overrides.length > 0 ? { overrides } : {}),
    ...(codes.length > 0 ? { override: { reason: reason.slice(0, OVERRIDE_REASON.max), codes, ...(ticks.length > 0 && reason !== '' ? { ticked: ticks } : {}) } } : {}),
  }
}
