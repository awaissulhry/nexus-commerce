import { OVERRIDE_REASON } from '@nexus/factory-domain/core/overrides'
import { CHECK_ITEMS, NOTE_MAX, SOFT_CHECKLIST_CODES } from '@nexus/factory-domain/quality/final/rules'
import { LABEL_POINTS, notOnIt } from '@nexus/factory-domain/quality/final/tiles'
import { LABEL_WAITS } from '@nexus/factory-domain/quality/release/basket'
import { asksNoLabelPoints } from '@nexus/factory-domain/production/serials/owed'
import type { CheckBasket, Checks, PassBody, PassResult, Wait, WaitingRow } from './api'
import { pageDayOf } from '../../../lib/i18n/clock'
import { sized } from '../../../lib/size'

/**
 * The Quality check page's rules, without React or the network.
 *
 *   the lists    Waiting (to check, or checked and waiting for the release), Not good (being mended), Released
 *   a choice     one or many baskets of ONE kind: to check here, or checked and to be released; a check that runs on its own page opens there
 *   the points   the nine of the final check in three groups, and the step's own list (Stitching, Measures …) under Garment. Each stands on
 *                the screen by its name; "All good" ticks the ones that stand there. The ticks are for the baskets chosen then: another basket
 *                chosen later has been looked at by nobody yet, so the ticks go
 *   not good     of ONE basket and one point. A small one may pass with a few words, and a second person then releases that basket; a point
 *                the law asks (or the step's own) cannot: the basket goes back
 *   the press    a client id for each basket, kept until an answer came: pressed again after a lost answer, nothing is done twice
 */

export const CHECK_NS = 'quality-check'

export const TABS = ['waiting', 'notGood', 'released'] as const
export type CheckTab = (typeof TABS)[number]
export const tabOf = (value: string | null | undefined): CheckTab => ((TABS as readonly string[]).includes(value ?? '') ? (value as CheckTab) : 'waiting')

/** CHECK: checked on this page. RELEASE: its check is signed, its release waits. PAGE: its check runs on a page of its own. */
export type RowKind = 'CHECK' | 'RELEASE' | 'PAGE'
export const kindOf = (row: Pick<WaitingRow, 'state' | 'way'>): RowKind => (row.state !== 'TO_CHECK' ? 'RELEASE' : row.way.way === 'TILES' ? 'CHECK' : 'PAGE')

/** The most baskets one press takes (the API's own limit). */
export const MAX_CHOSEN = 50

// ---- the list ---------------------------------------------------------------------------------------------------------------------

/** What the list shows: all, the late ones first, or one customer (its code). */
export type Show = { readonly kind: 'all' } | { readonly kind: 'late' } | { readonly kind: 'customer'; readonly code: string }
export const SHOW_ALL: Show = Object.freeze({ kind: 'all' })

type Customer = WaitingRow['customer']
export const customerName = (customer: Customer): string | null => customer.name ?? customer.code

/** The customers of a list, each once, by name. */
export function customersOf(rows: readonly { readonly customer: Customer }[]): { readonly code: string; readonly name: string }[] {
  const found = new Map<string, string>()
  for (const { customer } of rows) if (customer.code) found.set(customer.code, customer.name ?? customer.code)
  return [...found].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name))
}

/** "Jacket · L" */
/** `toMeasure`: the words for a piece made to one person's measures (its size is only where the pattern starts). */
export const pieceName = (row: Pick<WaitingRow, 'label' | 'size' | 'toMeasure'>, toMeasure: string): string => [row.label, row.toMeasure ? toMeasure : sized(row.size)].filter(Boolean).join(' · ')

export interface Group<Row> {
  readonly key: string
  readonly customer: string | null
  readonly order: string
  readonly rows: readonly Row[]
}

/** The rows under their order, in the list's own order (the longest there first); "Late first" puts the orders with a late basket on top. */
/** The one order all these pieces are of; null: of several, or of none. */
export const orderOf = (rows: readonly Pick<WaitingRow, 'salesOrderId'>[]): string | null => (rows.length > 0 && rows.every((row) => row.salesOrderId === rows[0]!.salesOrderId) ? rows[0]!.salesOrderId : null)

export function groupsOf<Row extends Pick<WaitingRow, 'customer' | 'orderNumber' | 'workOrderNumber' | 'salesOrderId' | 'workOrderId' | 'late'>>(rows: readonly Row[], show: Show): Group<Row>[] {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    if (show.kind === 'customer' && row.customer.code !== show.code) continue
    const key = row.salesOrderId ?? row.workOrderId
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  const list = [...groups].map(([key, members]) => ({
    key,
    customer: customerName(members[0]!.customer),
    order: members[0]!.orderNumber ?? members[0]!.workOrderNumber,
    rows: show.kind === 'late' ? [...members].sort((a, b) => Number(b.late) - Number(a.late)) : members,
  }))
  return show.kind === 'late' ? list.sort((a, b) => Number(b.rows.some((row) => row.late)) - Number(a.rows.some((row) => row.late))) : list
}

/** Since when: today its time, yesterday the word, before that the day. */
export function sinceOf(at: string | null, now: Date): { readonly kind: 'none' | 'time' | 'yesterday' | 'date' } {
  if (!at) return { kind: 'none' }
  const day = pageDayOf(at)
  if (day === pageDayOf(now)) return { kind: 'time' }
  return { kind: day === pageDayOf(now.getTime() - 24 * 60 * 60 * 1000) ? 'yesterday' : 'date' }
}

// ---- the choice -------------------------------------------------------------------------------------------------------------------

/** A tick on a row: off, on beside its own kind, or (another kind) alone. A check with a page of its own is never one of many. */
export function toggled(chosen: readonly string[], row: WaitingRow, rows: readonly WaitingRow[]): readonly string[] {
  if (chosen.includes(row.bundleId)) return chosen.filter((id) => id !== row.bundleId)
  const kind = kindOf(row)
  const same = chosen.length > 0 && kind !== 'PAGE' && rows.filter((other) => chosen.includes(other.bundleId)).every((other) => kindOf(other) === kind)
  return same && chosen.length < MAX_CHOSEN ? [...chosen, row.bundleId] : same ? chosen : [row.bundleId]
}

/** Every basket shown that is checked here; with none of those, every one that waits for its release. */
export function allOf(rows: readonly WaitingRow[]): readonly string[] {
  const of = (kind: RowKind) => rows.filter((row) => kindOf(row) === kind && !row.onHold).map((row) => row.bundleId)
  const check = of('CHECK')
  return (check.length > 0 ? check : of('RELEASE')).slice(0, MAX_CHOSEN)
}

/** What was looked at and what is wrong, for the baskets chosen. */
export interface Draft {
  readonly marks: Readonly<Record<string, 'GOOD' | 'NOT_ON_IT'>>
  /** By basket, by point: the words it may pass with ('' while none are written). */
  readonly faults: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly statement: boolean
}
export const NEW_DRAFT: Draft = Object.freeze({ marks: {}, faults: {}, statement: false })

/** The draft for a new choice: a basket added has been looked at by nobody, so the ticks go; one taken away takes its faults with it. */
export function draftFor(draft: Draft, before: readonly string[], after: readonly string[]): Draft {
  if (after.length === 0 || after.some((id) => !before.includes(id))) return NEW_DRAFT
  return { ...draft, faults: Object.fromEntries(Object.entries(draft.faults).filter(([id]) => after.includes(id))) }
}

// ---- the points -------------------------------------------------------------------------------------------------------------------

export const GROUPS = ['LABELS', 'GARMENT', 'ARMOUR'] as const
export type GroupId = (typeof GROUPS)[number]
export interface Point {
  /** The code of a point of the final check, or `step:<code>` for one of the step's own list. */
  readonly key: string
  readonly group: GroupId
  /** The step's own words; null: a point of the final check (the page's catalogue has its words). */
  readonly words: string | null
  /** It may pass with a few words when it is not quite good. */
  readonly soft: boolean
  readonly required: boolean
}
const STEP = 'step:'
const FINAL_POINTS: readonly Point[] = CHECK_ITEMS.map((item) => ({ key: item.code, group: item.group as GroupId, words: null, soft: (SOFT_CHECKLIST_CODES as readonly string[]).includes(item.code), required: true }))

/** The step's own list without its photos and without the tiles that only ask the points. */
const ownSteps = (basket: CheckBasket) => (basket.quality?.steps ?? []).filter((step) => !step.photo && (step.points ?? []).length === 0)

/** The points that stand on the screen for these baskets: the step's own list (each word once), then those of the nine that they have. */
export function pointsOf(baskets: readonly CheckBasket[]): readonly Point[] {
  const own = new Map<string, Point>()
  for (const step of baskets.flatMap(ownSteps)) if (!own.has(step.code)) own.set(step.code, { key: `${STEP}${step.code}`, group: 'GARMENT', words: step.words, soft: false, required: step.required })
  // Only what these garments have: the server says what is not on them (a T-shirt has no protectors to look at).
  const none = (code: string): boolean => baskets.length > 0 && baskets.every((basket) => basket.quality?.notOnIt?.includes(code) === true)
  return [...own.values(), ...FINAL_POINTS.filter((point) => !none(point.key))]
}

export const allGood = (points: readonly Point[], draft: Draft): Draft => ({ ...draft, marks: Object.fromEntries(points.map((point) => [point.key, draft.marks[point.key] ?? 'GOOD'])) })
export const isAllMarked = (points: readonly Point[], draft: Draft): boolean => points.length > 0 && points.every((point) => draft.marks[point.key] !== undefined)

/** One point's answer; pressed again it is open. Only a point of the final check can be "not on this garment". */
export function marked(draft: Draft, key: string, mark: 'GOOD' | 'NOT_ON_IT'): Draft {
  const { [key]: before, ...others } = draft.marks
  return { ...draft, marks: before === mark ? others : { ...others, [key]: mark } }
}

export function faulted(draft: Draft, bundleId: string, key: string, note: string | null): Draft {
  const { [key]: _before, ...others } = draft.faults[bundleId] ?? {}
  return { ...draft, faults: { ...draft.faults, [bundleId]: note === null ? others : { ...others, [key]: note } } }
}

export interface Fault {
  readonly bundleId: string
  readonly key: string
  readonly note: string
}
export const faultsOf = (draft: Draft): Fault[] => Object.entries(draft.faults).flatMap(([bundleId, faults]) => Object.entries(faults).map(([key, note]) => ({ bundleId, key, note })))

const NONE: ReadonlySet<string> = new Set()
/** The baskets whose garments have no label now: the check asks nothing of it. */
export const labelsToCome = (baskets: readonly CheckBasket[], labelReason: string): ReadonlySet<string> => new Set(baskets.filter((basket) => asksNoLabelPoints(basket.check?.rights?.labelToCome, labelReason)).map((basket) => basket.basket.id))
/** The points nobody answered yet for a basket: not ticked, and not said to be faulty. */
const openFor = (points: readonly Point[], draft: Draft, bundleId: string, toCome: ReadonlySet<string>): Point[] =>
  points.filter((point) => !(point.group === 'LABELS' && toCome.has(bundleId)) && point.required && draft.marks[point.key] === undefined && draft.faults[bundleId]?.[point.key] === undefined)
export const openCount = (points: readonly Point[], draft: Draft, chosen: readonly string[], toCome: ReadonlySet<string> = NONE): number => new Set(chosen.flatMap((id) => openFor(points, draft, id, toCome).map((point) => point.key))).size

export const NOTE_MIN = 3
export { NOTE_MAX }

/** Why the press waits, as a message key; null: it may go. */
export function pressHeld(input: { readonly rows: readonly WaitingRow[]; readonly baskets: readonly CheckBasket[] | null; readonly points: readonly Point[]; readonly draft: Draft; readonly toCome?: ReadonlySet<string> }): { readonly key: string; readonly count?: number } | null {
  const { rows, baskets, points, draft } = input
  if (baskets === null) return { key: 'held.reading' }
  if (rows.some((row) => row.onHold)) return { key: 'held.onHold' }
  if (baskets.some((basket) => basket.check?.rights?.mayPass !== true)) return { key: 'held.noRight' }
  const faults = faultsOf(draft)
  if (faults.length > 0 && baskets.some((basket) => basket.check?.rights?.mayOverFault !== true)) return { key: 'held.noFaultRight' }
  if (faults.some((fault) => fault.note.trim().length < NOTE_MIN)) return { key: 'held.words' }
  const open = openCount(points, draft, rows.map((row) => row.bundleId), input.toCome)
  if (open > 0) return { key: 'held.points', count: open }
  if (baskets.some((basket) => basket.check?.rights?.statementNeeded) && !draft.statement) return { key: 'held.statement' }
  return null
}

/** What the release of each basket chosen would wait for if its check were signed now. */
export const aheadOf = (rows: readonly WaitingRow[], baskets: readonly CheckBasket[]): ReadonlyMap<string, readonly Wait[]> => new Map(rows.map((row) => [row.bundleId, baskets.find((basket) => basket.basket.id === row.bundleId)?.check?.rights?.waits ?? []]))

/** The same waits said once for the baskets that share them, with the sizes they are for (null: for every basket chosen). */
export function aheadGroups(rows: readonly WaitingRow[], ahead: ReadonlyMap<string, readonly Wait[]>): readonly { readonly wait: Wait; readonly sizes: string | null }[] {
  const found = new Map<string, { wait: Wait; rows: WaitingRow[] }>()
  for (const row of rows) {
    for (const wait of ahead.get(row.bundleId) ?? []) {
      const key = [wait.code, wait.styleId, ...(wait.papers ?? []), ...(wait.languages ?? []), wait.label ?? '', JSON.stringify(wait.labelWhy ?? null), knownWait(wait.code) ? '' : wait.message].join('|')
      const one = found.get(key)
      if (one) one.rows.push(row)
      else found.set(key, { wait, rows: [row] })
    }
  }
  return [...found.values()].map((one) => ({ wait: one.wait, sizes: one.rows.length === rows.length ? null : [...new Set(one.rows.map((row) => row.size))].join(', ') }))
}

/**
 * The work orders of the pieces chosen whose labels lack exactly what this wait says. One that lacks something else has a line, and a yes, of its
 * own: nobody says yes to a substitute that the page did not show.
 */
export function ordersLacking(wait: Pick<Wait, 'styleId' | 'labelWhy'>, baskets: readonly CheckBasket[]): readonly string[] {
  const what = (one: Pick<Wait, 'styleId' | 'labelWhy'>) => JSON.stringify([one.styleId, one.labelWhy?.parts ?? [], (one.labelWhy?.materials ?? []).map(({ id, lacks, by }) => [id, lacks, by ?? null])])
  return [...new Set(baskets.filter(({ check }) => (check?.standing?.waits ?? check?.rights?.waits ?? []).some((one) => one.label === 'NO_FIBRES' && what(one) === what(wait))).map(({ basket }) => basket.workOrderId))]
}

/** Of the baskets chosen: the ones this press releases, the ones a second person must release, and the ones that wait for something missing. */
export function splitOf(rows: readonly WaitingRow[], draft: Draft, ahead: ReadonlyMap<string, readonly Wait[]> = new Map()): { readonly now: readonly WaitingRow[]; readonly second: readonly WaitingRow[]; readonly waits: readonly WaitingRow[] } {
  const waits = (row: WaitingRow) => (ahead.get(row.bundleId) ?? []).length > 0
  const asks = (row: WaitingRow) => row.secondName || Object.keys(draft.faults[row.bundleId] ?? {}).length > 0
  return { now: rows.filter((row) => !waits(row) && !asks(row)), second: rows.filter((row) => !waits(row) && asks(row)), waits: rows.filter(waits) }
}

/** A label nobody can print here: this reader may release the basket without it, and says why. */
export const mayGoWithout = (wait: Pick<Wait, 'pass' | 'mine'>): boolean => Boolean(wait.pass) && wait.mine === true
export const labelReasonReady = (reason: string): boolean => reason.trim().length >= OVERRIDE_REASON.min

/** The waits that still stand when the reason for a missing label is written. */
export const stillWaits = (waits: readonly Wait[], labelReason: string): readonly Wait[] => (labelReasonReady(labelReason) ? waits.filter((wait) => !mayGoWithout(wait)) : waits)

/** Of the checked baskets chosen: whether each may be released by this reader, and whether one of them asks why it goes without a label. */
export function releaseHeldBy(rows: readonly WaitingRow[], baskets: readonly CheckBasket[], labelReason: string): { readonly key: string } | null {
  const standings = rows.map((row) => baskets.find((basket) => basket.basket.id === row.bundleId)?.check?.standing ?? null)
  if (standings.some((standing) => standing?.mayRelease !== true)) return { key: rows.length === 1 ? 'held.waits' : 'held.waitsSome' }
  return standings.some((standing) => stillWaits(standing!.waits, labelReason).length > 0) ? { key: 'held.labelReason' } : null
}

/** The reason said before for the orders of these baskets, when it is the same one for each of them; '' : none. */
export function labelReasonOf(rows: readonly Pick<WaitingRow, 'workOrderId'>[], said: ReadonlyMap<string, string>): string {
  const reasons = new Set(rows.map((row) => said.get(row.workOrderId) ?? ''))
  return reasons.size === 1 ? [...reasons][0]! : ''
}

/** The reasons that are kept while this tab is open, by work order: the newest fifty; a text that is none of ours is none. */
export function saidFrom(text: string | null): Map<string, string> {
  try {
    const rows = JSON.parse(text ?? '[]') as unknown
    return new Map(Array.isArray(rows) ? rows.filter((row): row is [string, string] => Array.isArray(row) && row.length === 2 && row.every((part) => typeof part === 'string')) : [])
  } catch {
    return new Map()
  }
}
export const saidText = (said: ReadonlyMap<string, string>): string => JSON.stringify([...said].filter(([, reason]) => reason.trim() !== '').slice(-50))

/** What the button of the check says: what the press will really do with the baskets chosen. */
export function pressWords(rows: readonly WaitingRow[], split: ReturnType<typeof splitOf>): { readonly key: string; readonly params?: Readonly<Record<string, string | number>> } {
  const { now, second, waits } = split
  const nameOf = (list: readonly WaitingRow[]) => (list.length === 1 ? list[0]!.size : String(list.length))
  if (waits.length > 0) {
    if (now.length > 0) return { key: 'press.partly', params: { count: rows.length, now: now.length } }
    return rows.length === 1 ? { key: 'press.passed' } : { key: 'press.passedMany', params: { count: rows.length } }
  }
  if (second.length === 0) return rows.length === 1 ? { key: 'press.release' } : { key: 'press.releaseMany', params: { count: rows.length } }
  return now.length === 0 ? { key: 'press.second' } : { key: 'press.both', params: { now: nameOf(now), second: nameOf(second) } }
}

/** What the press sends for one basket: exactly the points and the steps of ITS OWN list that were ticked, and its faults. */
export function passBody(row: WaitingRow, basket: CheckBasket | undefined, draft: Draft, clientEventId: string, without: { readonly reason: string; readonly waits: readonly Wait[] } = { reason: '', waits: [] }): PassBody {
  const codes = labelReasonReady(without.reason) ? [...new Set(without.waits.flatMap((wait) => (mayGoWithout(wait) ? [wait.pass!] : [])))] : []
  const override = codes.length > 0 ? { override: { reason: without.reason.trim(), codes } } : {}
  if (kindOf(row) === 'RELEASE') return { bundleId: row.bundleId, clientEventId, ...override }
  const faults = draft.faults[row.bundleId] ?? {}
  const own = basket ? ownSteps(basket).map((step) => step.code) : []
  // Of a label that is still to come nothing is said: the server writes that it is not on the garment.
  const noLabel = asksNoLabelPoints(basket?.check?.rights?.labelToCome, without.reason)
  return {
    bundleId: row.bundleId,
    clientEventId,
    points: FINAL_POINTS.flatMap(({ key }) => (faults[key] !== undefined || draft.marks[key] === undefined || (noLabel && (LABEL_POINTS as readonly string[]).includes(key)) ? [] : [draft.marks[key] === 'NOT_ON_IT' ? notOnIt(key) : key])),
    steps: own.filter((code) => draft.marks[`${STEP}${code}`] === 'GOOD'),
    ...(Object.keys(faults).length > 0 ? { faults: Object.entries(faults).map(([code, note]) => ({ code, note: note.trim() })) } : {}),
    ...(basket?.check?.rights?.statementNeeded && draft.statement ? { notMakerStatement: true } : {}),
    ...override,
  }
}

/** What this reader may put right for a garment label: the printers, the size lists, the labels. */
export interface LabelRights {
  readonly printers: boolean
  readonly sizes: boolean
  readonly labels: boolean
  readonly certificates: boolean
  /** The records of measures of garments made to measure: write one, confirm one. */
  readonly personRecord: boolean
  readonly personReview: boolean
}

/** The papers a wait names, one by one, each with the languages it is missing in: one window adds them all, so they are one line of the list. */
export const eachPaper = (wait: Wait): readonly Wait[] => {
  const lacks = wait.code !== 'DOCUMENTS' ? [] : (wait.lacks ?? (wait.papers ?? []).map((paper) => ({ paper, languages: wait.languages ?? [] })))
  return lacks.length === 0 ? [wait] : lacks.map(({ paper, languages }) => ({ ...wait, papers: [paper], languages, lacks: [{ paper, languages }] }))
}

/** What a label's own plan need not say again: the release says it for the same pieces. */
export const asksSaid = (waits: readonly Pick<Wait, 'code'>[]): readonly ('PAPER' | 'CERTIFICATE')[] => [...(waits.some((wait) => wait.code === 'DOCUMENTS') ? (['PAPER'] as const) : []), ...(waits.some((wait) => wait.code === 'CERTIFICATE') ? (['CERTIFICATE'] as const) : [])]
/** Where the one thing that stops a garment label is put right, and the button's words (`do.<key>`); null: somebody else does it. */
export function wayToLabel(wait: Pick<Wait, 'code' | 'label' | 'labelWhy' | 'styleId'>, prefix: string, may: LabelRights): { readonly key: string; readonly href: string } | null {
  if (wait.code !== 'LABELS') return null
  const enc = encodeURIComponent
  switch (wait.label) {
    case 'NO_PRINTER':
      return may.printers ? { key: 'PRINTER_ADD', href: `${prefix}/admin/devices?mode=printers&new=printer` } : null
    case 'PRINTER_TOO_SMALL':
      return may.printers ? { key: 'PRINTER_CHANGE', href: `${prefix}/admin/devices?mode=printers${wait.labelWhy?.printer ? `&change=${enc(wait.labelWhy.printer.id)}` : ''}` } : null
    case 'NO_MEASURES':
    case 'MEASURES_TO_CHECK':
      return may.sizes ? { key: wait.label === 'NO_MEASURES' ? 'MEASURES' : 'MEASURES_TO_CHECK', href: `${prefix}/products/sizes${wait.labelWhy?.scaleId ? `/${enc(wait.labelWhy.scaleId)}` : ''}` } : null
    case 'PERSON_NO_POINT':
      return may.sizes ? { key: 'PERSON_NO_POINT', href: `${prefix}/products/sizes?view=templates` } : null
    case 'NO_PERSON_MEASURES':
    case 'PERSON_TO_CHECK':
    case 'PERSON_CHANGED': {
      // Without a record of measures there is nothing to open: the label goes on from elsewhere, with a reason.
      const review = wait.label === 'PERSON_TO_CHECK'
      return wait.labelWhy?.profileId && (review ? may.personReview : may.personRecord) ? { key: review ? 'PERSON_TO_CHECK' : wait.label === 'PERSON_CHANGED' ? 'PERSON_CHANGED' : 'PERSON', href: `${prefix}/sales/made-to-measure/${enc(wait.labelWhy.profileId)}?do=${review ? 'review' : 'revision'}` } : null
    }
    case 'CERTIFICATE':
      return may.certificates ? { key: 'CHANGE', href: `${prefix}/compliance/certificates?view=changes` } : null
    case 'NO_LANGUAGE':
    case 'NO_ROOM':
    case 'RETIRED':
    case 'RULE':
    case 'NOT_PRINTABLE':
      return may.labels ? { key: 'LABEL', href: `${prefix}/compliance/labels?${wait.styleId ? `new=1&style=${enc(wait.styleId)}` : ''}` } : null
    default:
      return null
  }
}

/** Where whoever may do it adds what is missing, and the button's words (`do.<key>`); null: another person, or nothing to open. */
export function wayTo(wait: Pick<Wait, 'code' | 'mine' | 'styleId' | 'papers' | 'languages'>, prefix: string): { readonly key: string; readonly href: string } | null {
  if (wait.mine !== true) return null
  const style = wait.styleId ? encodeURIComponent(wait.styleId) : null
  switch (wait.code) {
    case 'CERTIFICATE':
      return { key: 'CERTIFICATE', href: `${prefix}/compliance/certificates?new=1` }
    case 'DOCUMENTS': {
      const paper = wait.papers?.[0] ?? 'DECLARATION_OF_CONFORMITY'
      return style ? { key: paper === 'USER_INFORMATION' ? 'USER_INFORMATION' : 'DECLARATION', href: `${prefix}/compliance/declarations?new=1&style=${style}&newKind=${paper === 'USER_INFORMATION' ? 'USER_INFORMATION' : 'DECLARATION_OF_CONFORMITY'}${wait.languages?.[0] ? `&lang=${encodeURIComponent(wait.languages[0])}` : ''}` } : null
    }
    case 'COMPLIANCE':
      return style ? { key: 'COMPLIANCE', href: `${prefix}/products/styles/${style}?tab=compliance` } : null
    case 'LOTS':
      return { key: 'LOTS', href: `${prefix}/compliance/tests` }
    default:
      return null
  }
}

/**
 * The work order whose pieces wait for this product's paper: of the baskets chosen, else of what the last press left waiting. The window asks
 * exactly what THAT release waits for (its revision, its label's languages); null: the product's own answer.
 */
export function orderWaitingFor(styleId: string, rows: readonly Pick<WaitingRow, 'bundleId' | 'workOrderId'>[], baskets: readonly CheckBasket[], outcome: Outcome | null, waiting: readonly Pick<WaitingRow, 'bundleId' | 'workOrderId'>[]): string | null {
  const names = (waits: readonly Pick<Wait, 'styleId'>[] | undefined) => (waits ?? []).some((wait) => wait.styleId === styleId)
  const chosen = baskets.find((basket) => names(basket.check?.standing?.waits) || names(basket.check?.rights?.waits))
  if (chosen && rows.some((row) => row.workOrderId === chosen.basket.workOrderId)) return chosen.basket.workOrderId
  const left = outcome?.waits.find((row) => names(row.waits))
  return waiting.find((row) => row.bundleId === left?.bundleId)?.workOrderId ?? null
}

/** The papers of a product are in: what the last press said of them is over; what it said of anything else stands. */
export function withoutPapersOf(outcome: Outcome | null, styleId: string): Outcome | null {
  if (!outcome) return null
  const waits = outcome.waits.map((row) => ({ ...row, waits: row.waits.filter((wait) => !(wait.code === 'DOCUMENTS' && wait.styleId === styleId)) })).filter((row) => row.waits.length > 0)
  return waits.length + outcome.problems.length + outcome.labels.length > 0 ? { ...outcome, waits } : null
}

/** What the press did, basket by basket. */
export interface Outcome {
  readonly released: readonly { readonly bundleId: string; readonly code: string; readonly releaseId: string }[]
  readonly waits: readonly { readonly bundleId: string; readonly code: string; readonly waits: NonNullable<PassResult['answer']>['waits'] }[]
  readonly problems: readonly { readonly bundleId: string; readonly code: string; readonly message: string; readonly fix: string | null }[]
  /** Released, but the garment label is not on the printer. */
  readonly labels: readonly { readonly code: string; readonly problem: string }[]
}
export function outcomeOf(results: readonly PassResult[], codeOf: (bundleId: string) => string): Outcome {
  return {
    released: results.flatMap(({ bundleId, answer }) => (answer?.release ? [{ bundleId, code: answer.code, releaseId: answer.release.id }] : [])),
    waits: results.flatMap(({ bundleId, answer }) => (answer && !answer.release ? [{ bundleId, code: answer.code, waits: answer.waits }] : [])),
    problems: results.flatMap(({ bundleId, problem }) => (problem ? [{ bundleId, code: codeOf(bundleId), message: problem.message, fix: problem.fix }] : [])),
    labels: results.flatMap(({ answer }) => (answer?.release && answer.labels.problem ? [{ code: answer.code, problem: answer.labels.problem }] : [])),
  }
}

/** The waits the page has words for; another one is said with the API's own sentence. */
export const WAIT_CODES = ['DOCUMENTS', 'CERTIFICATE', 'COMPLIANCE', 'LOTS', 'LABELS', 'SECOND_PERSON'] as const
/** The papers the page has words for. */
const PAPERS = ['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'] as const
/** The key of a wait's words: a missing label says why there is none, a missing paper which one it is. */
export function waitWords(wait: Pick<Wait, 'code' | 'label' | 'labelWhy' | 'languages' | 'papers'>): string {
  const paper = wait.code === 'DOCUMENTS' ? PAPERS.find((code) => code === wait.papers?.[0]) : undefined
  if (paper) return `wait.${paper}${(wait.languages ?? []).length > 0 ? '_IN' : ''}`
  if (wait.code !== 'LABELS' || !(LABEL_WAITS as readonly string[]).includes(wait.label ?? '')) return `wait.${wait.code}`
  if (wait.label === 'CERTIFICATE') return 'wait.LABEL_CERTIFICATE'
  if (wait.label === 'NO_PERSON_MEASURES' && !wait.labelWhy?.profileId) return 'wait.NO_PERSON_RECORD'
  if (wait.label === 'NO_PERSON_MEASURES' && (wait.labelWhy?.lacks ?? []).length === 0) return 'wait.PERSON_INCOMPLETE'
  return wait.label === 'NO_MEASURES' && (wait.labelWhy?.open ?? []).length > 0 ? 'wait.OPEN_MEASURES' : `wait.${wait.label}`
}
/** The body measures the page has a name for; another one is said by its code. */
export const MEASURE_POINTS = ['chest', 'bust', 'waist', 'height', 'hand', 'foot'] as const
/** The facts in those words; `named`: a language, a measure, a day as people say them. */
export function waitFacts(wait: Pick<Wait, 'labelWhy' | 'languages'>, named: { readonly language: (code: string) => string; readonly point: (code: string) => string; readonly day: (date: string) => string; readonly list: (names: readonly string[]) => string }): Readonly<Record<string, string>> {
  const { labelWhy: why } = wait
  return {
    size: why?.size ?? '',
    points: named.list([...(why?.open ?? []).map((one) => one.point), ...(why?.again?.points ?? why?.lacks ?? [])].map(named.point)),
    day: why?.again ? named.day(why.again.takenOn) : '',
    languages: named.list((why?.languages.length ? why.languages : (wait.languages ?? [])).map(named.language)),
    printer: why?.printer?.code ?? '',
    holds: why?.printer ? `${why.printer.widthMm} × ${why.printer.heightMm}` : '',
    label: why?.label ? `${why.label.widthMm} × ${why.label.heightMm}` : '',
  }
}
export const knownWait = (code: string): boolean => (WAIT_CODES as readonly string[]).includes(code)

// ---- not good: send back ----------------------------------------------------------------------------------------------------------

/** The steps a basket may go back to, from the one just before it: done ones of its own route before the step it stands at. */
export function backStepsOf(basket: CheckBasket): CheckBasket['route']['steps'] {
  const at = basket.route.steps.findIndex((step) => step.operationId === basket.place.operationId)
  return at <= 0 ? [] : basket.route.steps.slice(0, at).filter((step) => step.state !== 'SKIPPED').reverse()
}

/** One of the baskets read for each work order: they share the step's list and the route. */
export const onePerOrder = (baskets: readonly CheckBasket[]): readonly CheckBasket[] => [...new Map(baskets.map((basket) => [basket.basket.workOrderId, basket])).values()]

/** The baskets that go back with one act each work order (a step belongs to one), and the step each goes to. */
export function backMoves(rows: readonly WaitingRow[], baskets: readonly CheckBasket[], chosenStep: string | null): { readonly toOperationId: string; readonly bundleIds: readonly string[] }[] {
  return onePerOrder(baskets).flatMap((basket) => {
    const steps = backStepsOf(basket)
    const to = steps.find((step) => step.operationId === chosenStep) ?? steps[0]
    const bundleIds = rows.filter((row) => row.workOrderId === basket.basket.workOrderId).map((row) => row.bundleId)
    return to && bundleIds.length > 0 ? [{ toOperationId: to.operationId, bundleIds }] : []
  })
}

/** The page's live events: a check, a release, a scan or a move may change a list. */
export const CHECK_EVENTS = ['quality.', 'production.'] as const

/** The choice that still stands after the lists were read again: the baskets still there, all of one kind (somebody else may have checked one). */
/** What a link names: a basket, or a work order (Today): the first of its pieces that waits. */
export function askedPieces(chosen: readonly string[], checks: Pick<Checks, 'waiting'>): readonly string[] {
  return chosen.flatMap((id) => (checks.waiting.some((row) => row.bundleId === id) ? [id] : checks.waiting.filter((row) => row.workOrderId === id).slice(0, 1).map((row) => row.bundleId)))
}

export function stillThere(chosen: readonly string[], checks: Pick<Checks, 'waiting'>): readonly string[] {
  const rows = chosen.flatMap((id) => checks.waiting.filter((row) => row.bundleId === id))
  return rows.filter((row) => kindOf(row) === kindOf(rows[0]!)).map((row) => row.bundleId)
}
