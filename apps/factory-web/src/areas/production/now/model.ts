import type { NowFilter } from '@nexus/factory-domain/production/now/rows'
import { departmentOfAnswer, type Department } from '../../../lib/department/model'
import { basketNameOf } from '../../../lib/production/basket-name'
import type { Now, NowBasket, NowCall, NowHoldReason, NowPerson, NowRow, NowTeam, RouteEdit, Words } from './api'

/**
 * Production › Now without React or the network: which rows stand on the screen, what a press ticks, whom and where to baskets may go. The
 * reason, the button and the order of the rows are the server's (factory-domain production/now/rows); this file never decides them again.
 */

export const NOW_NS = 'production-now'
/** Its words, the hand acts' ("Do it anyway…"), the board's (the reasons of a move, the promise window) and the print windows'. */
/** Every catalogue of the page and of what opens over it: the print sheet and its card, the picture of a piece, the departments' words. */
export const NOW_NAMESPACES = [NOW_NS, 'production-hand', 'hand-acts', 'production-baskets', 'production-one-first', 'purchasing-ask', 'purchasing-requests', 'print-start', 'shipments', 'department', 'record-picture'] as const

export const wordsIn = (words: Words, locale: string): string => (locale === 'it' ? words.it : (words.i18n[locale] ?? words.en)) || words.en || words.it

export type Departments = ReadonlyMap<string, Department>
export const departmentsOf = (now: Now, locale: string): Departments =>
  new Map(now.departments.map(({ department }) => [department.id, departmentOfAnswer({ ...department, shortName: department.shortName ?? null, nameI18n: department.nameI18n ?? null, status: department.status ?? null }, locale)]))

// ---- the list -------------------------------------------------------------------------------------------------------------------------

/** What the list keeps: one chip, or one department (or the ready ones), and the words of the search. */
export interface Show {
  readonly filter: NowFilter | null
  readonly departmentId: string | null
  readonly find: string
  readonly by: 'ORDER' | 'CUSTOMER'
}
export const SHOW_ALL: Show = Object.freeze({ filter: null, departmentId: null, find: '', by: 'ORDER' })

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

/** A row answers to a search by its number, its title, its customer, or a basket's code (as the card shows it, or as a scanner reads it). */
export function answersTo(row: NowRow, find: string): boolean {
  const wanted = plain(find)
  if (wanted === '') return true
  return [row.number, row.title, row.customer?.name, row.customer?.code, ...row.baskets.flatMap((basket) => [basket.code, basketNameOf(basket.code)])].some((text) => text && plain(text).includes(wanted))
}

export const rowsShown = (rows: readonly NowRow[], show: Show): NowRow[] =>
  rows.filter((row) => (show.filter === null || row.filters.includes(show.filter)) && (show.departmentId === null || row.places.some((place) => place.departmentId === show.departmentId)) && answersTo(row, show.find))

export const countOf = (rows: readonly NowRow[], filter: NowFilter): number => rows.filter((row) => row.filters.includes(filter)).length

export interface Group {
  readonly key: string
  /** DO and WELL are said in words; else the customer's name (null: no customer). */
  readonly kind: 'DO' | 'WELL' | 'CUSTOMER'
  readonly name: string | null
  readonly rows: readonly NowRow[]
}

/** The rows under "Do these first" and "Goes well", or under their customer (the customer with the first thing to do on top). */
export function groupsOf(rows: readonly NowRow[], by: Show['by']): Group[] {
  if (by === 'ORDER') {
    const [todo, well] = [rows.filter((row) => row.group === 'DO'), rows.filter((row) => row.group === 'WELL')]
    return [...(todo.length > 0 ? [{ key: 'DO', kind: 'DO' as const, name: null, rows: todo }] : []), ...(well.length > 0 ? [{ key: 'WELL', kind: 'WELL' as const, name: null, rows: well }] : [])]
  }
  const groups = new Map<string, NowRow[]>()
  for (const row of rows) {
    const key = row.customer?.code ?? ''
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return [...groups].map(([key, members]) => ({ key: `customer:${key}`, kind: 'CUSTOMER' as const, name: members[0]!.customer?.name ?? members[0]!.customer?.code ?? null, rows: members }))
}

/** "Goes well" shows its first rows; the rest wait behind "Show all" (never while the list is filtered: then every row is an answer). */
export const WELL_SHOWN = 3
export const cutOf = (group: Group, all: boolean, filtered: boolean): readonly NowRow[] => (group.kind === 'WELL' && !all && !filtered ? group.rows.slice(0, WELL_SHOWN) : group.rows)

/** The row that opens: the one open (while it is there), else the first with something to do, else nothing. */
export function openRowOf(rows: readonly NowRow[], open: string | null): NowRow | null {
  return rows.find((row) => row.key === open) ?? rows.find((row) => row.group === 'DO') ?? null
}

/**
 * After an act on a row: it goes down when nothing is left to do on it, and the next one opens; else it stays open. `before`: the rows as they
 * stood when the button was pressed.
 */
export function nextOpen(before: readonly NowRow[], after: readonly NowRow[], acted: string): string | null {
  const now = after.find((row) => row.key === acted)
  if (now?.group === 'DO') return acted
  const from = before.findIndex((row) => row.key === acted)
  const wait = new Set(after.filter((row) => row.group === 'DO').map((row) => row.key))
  const next = [...before.slice(from + 1), ...before.slice(0, Math.max(from, 0))].find((row) => wait.has(row.key))
  return next?.key ?? after.find((row) => row.group === 'DO')?.key ?? (now ? acted : null)
}

// ---- the baskets of the open row -------------------------------------------------------------------------------------------------------

/** What a row ticks when it opens: the baskets its reason is about, else every basket that is not ready. */
export function firstTicks(row: NowRow): string[] {
  const here = new Set(row.baskets.map((basket) => basket.bundleId))
  const about = row.about.filter((id) => here.has(id))
  return about.length > 0 ? about : row.baskets.filter((basket) => !basket.ready).map((basket) => basket.bundleId)
}

export const tickedOf = (row: NowRow, ticks: readonly string[]): NowBasket[] => row.baskets.filter((basket) => ticks.includes(basket.bundleId))

/** The six acts of the panel. */
export const PANES = ['GIVE', 'MOVE', 'ROUTE', 'HOLD', 'PRINT', 'ASK'] as const
export type Pane = (typeof PANES)[number]

/** What the row's one button says to this person: its act when they may do it; ASK_SALES when only Sales may; else LOOK. */
export function actFor(row: NowRow, rights: NowRights): Exclude<NowRow['act'], 'SHIP'> | 'ASK_SALES' {
  const may: Readonly<Record<NowRow['act'], boolean>> = {
    ANSWER: rights.answer,
    START: rights.start && row.orderId !== null,
    REST: rights.start && row.orderId !== null,
    START_REST: rights.start && row.orderId !== null,
    FIRST: rights.promise && row.firsts.length > 0,
    SHIP: false,
    LET_GO: rights.hold && liftable(row).length > 0,
    LATE: rights.promise && row.orderId !== null,
    TEAM: rights.team && row.orderId !== null,
    GIVE: rights.give,
    LOOK: true,
  }
  if (row.act !== 'SHIP' && may[row.act]) return row.act
  return (row.act === 'LATE' || row.act === 'FIRST') && rights.ask && row.orderId !== null ? 'ASK_SALES' : 'LOOK'
}

/** The pane that stands open when a row opens: the one its button asks for. */
export function firstPane(row: NowRow, rights: NowRights): Pane | null {
  const act = actFor(row, rights)
  return act === 'GIVE' || act === 'TEAM' ? 'GIVE' : null
}

/** The work orders of the ticked baskets; `whole`: every open basket of each of them is ticked. */
export function workOf(row: NowRow, ticks: readonly string[]): { readonly ids: readonly string[]; readonly whole: boolean } {
  const ids = [...new Set(tickedOf(row, ticks).map((basket) => basket.workOrderId))]
  return { ids, whole: ids.length > 0 && row.baskets.filter((basket) => ids.includes(basket.workOrderId) && !basket.ready).every((basket) => ticks.includes(basket.bundleId)) }
}

// ---- Give to ----------------------------------------------------------------------------------------------------------------------------

export interface PersonChoice {
  readonly person: NowPerson
  /** Has no basket at all now: neither works nor was given one. */
  readonly free: boolean
  /** Works in the department of a ticked basket. */
  readonly here: boolean
}

/**
 * Whom the ticked baskets may go to: the people of the baskets' site; the ones of the department first, and of them the free ones first.
 * The server decides again (skills, a machine they run, another team's basket) and asks "Do it anyway…".
 */
export function peopleFor(people: readonly NowPerson[] | null, baskets: readonly NowBasket[], siteOfRow: string | null): PersonChoice[] {
  const wanted = new Set(baskets.flatMap((basket) => (basket.departmentId ? [basket.departmentId] : [])))
  return (people ?? [])
    .filter((person) => siteOfRow === null || person.siteId === siteOfRow)
    .map((person) => ({ person, free: person.works.length === 0 && person.given.length === 0 && !person.elsewhere, here: person.departmentIds.some((id) => wanted.has(id)) }))
    .sort((a, b) => Number(b.here) - Number(a.here) || Number(b.free) - Number(a.free) || a.person.name.localeCompare(b.person.name))
}

/** How many people stand on the panel before "Show everybody". */
export const PEOPLE_SHOWN = 5

/** The teams the whole order may go to: not the one that has it, the ones that take new orders first. */
export const teamsFor = (teams: readonly NowTeam[], row: NowRow, siteOfRow: string | null): NowTeam[] =>
  teams.filter((team) => (siteOfRow === null || team.siteId === siteOfRow) && !row.teams.some((own) => own.id === team.id)).sort((a, b) => Number(b.takesNewOrders) - Number(a.takesNewOrders) || (a.baskets ?? 0) - (b.baskets ?? 0) || a.name.localeCompare(b.name))

/** The site of a row, when its people and teams say so: the one site of the page, or none (several sites: the server decides). */
export const siteOf = (now: Now): string | null => {
  const sites = new Set([...(now.people ?? []).map((person) => person.siteId), ...now.teams.map((team) => team.siteId)])
  return sites.size === 1 ? [...sites][0]! : null
}

// ---- Move to ----------------------------------------------------------------------------------------------------------------------------

export interface PlaceChoice {
  /** null: Ready to ship. */
  readonly departmentId: string | null
  readonly where: 'HERE' | 'BACK' | 'FORWARD'
}

const live = (basket: NowBasket) => basket.route.filter((step) => step.state !== 'SKIPPED')
/** The place of a basket on its own route: the step it stands at; past the last one when it is ready. */
const atOf = (basket: NowBasket): number => {
  const steps = live(basket)
  if (basket.ready) return steps.length
  const here = steps.findIndex((step) => step.state === 'HERE')
  return here >= 0 ? here : steps.findIndex((step) => step.departmentId === basket.departmentId)
}

/**
 * Where the ticked baskets may go: every department of their routes, in route order, then Ready to ship. BACK when it lies behind any of them
 * (the server then asks why, and moves the others on: each basket goes its own way).
 */
export function placesFor(baskets: readonly NowBasket[]): PlaceChoice[] {
  const order: string[] = []
  for (const basket of baskets) for (const step of live(basket)) if (step.departmentId && !order.includes(step.departmentId)) order.push(step.departmentId)
  const wayTo = (departmentId: string): PlaceChoice['where'] => {
    const ways = baskets.flatMap((basket) => {
      const steps = live(basket)
      const at = atOf(basket)
      if (steps[at]?.departmentId === departmentId) return ['HERE' as const]
      const index = steps.findIndex((step) => step.departmentId === departmentId)
      return index < 0 ? [] : [index < at ? ('BACK' as const) : ('FORWARD' as const)]
    })
    return ways.includes('BACK') ? 'BACK' : ways.includes('FORWARD') ? 'FORWARD' : 'HERE'
  }
  return [...order.map((departmentId) => ({ departmentId, where: wayTo(departmentId) })), { departmentId: null, where: baskets.every((basket) => basket.ready) ? ('HERE' as const) : ('FORWARD' as const) }]
}

// ---- Route ------------------------------------------------------------------------------------------------------------------------------

export interface RouteLine {
  readonly departmentId: string
  /** HERE: a ticked basket stands there; DONE: all are past it; LAST: always there; IN / OUT: a press changes it. */
  readonly state: 'DONE' | 'HERE' | 'LAST' | 'IN' | 'OUT'
  /** Left out of some of them only. */
  readonly some: boolean
}

/** The ticked baskets' route as ONE list of departments; what is done stays, the last one stays. */
export function routeLines(baskets: readonly NowBasket[]): RouteLine[] {
  const order: string[] = []
  for (const basket of baskets) for (const step of basket.route) if (step.departmentId && !order.includes(step.departmentId)) order.push(step.departmentId)
  return order.map((departmentId) => {
    const steps = baskets.flatMap((basket) => basket.route.map((step, index) => ({ ...step, last: index === basket.route.length - 1 })).filter((step) => step.departmentId === departmentId))
    const out = steps.filter((step) => step.state === 'SKIPPED')
    const open = steps.filter((step) => step.state !== 'DONE')
    if (steps.some((step) => step.state === 'HERE')) return { departmentId, state: 'HERE', some: false }
    if (open.length === 0) return { departmentId, state: 'DONE', some: false }
    if (steps.some((step) => step.last)) return { departmentId, state: 'LAST', some: false }
    return { departmentId, state: out.length === open.length ? 'OUT' : 'IN', some: out.length > 0 && out.length < open.length }
  })
}

/** What the person changed: departments left out, put back, added. */
export interface RouteDraft {
  readonly out: readonly string[]
  readonly back: readonly string[]
  readonly add: readonly string[]
}
export const NO_ROUTE_CHANGE: RouteDraft = Object.freeze({ out: [], back: [], add: [] })
const toggle = (list: readonly string[], id: string): string[] => (list.includes(id) ? list.filter((one) => one !== id) : [...list, id])
/** A press on a line: IN is left out, OUT is put back; pressed again, as it was. */
export const pressLine = (draft: RouteDraft, line: RouteLine): RouteDraft => (line.state === 'IN' ? { ...draft, out: toggle(draft.out, line.departmentId) } : line.state === 'OUT' ? { ...draft, back: toggle(draft.back, line.departmentId) } : draft)
export const pressAdd = (draft: RouteDraft, departmentId: string): RouteDraft => ({ ...draft, add: toggle(draft.add, departmentId) })
export const editsOf = (draft: RouteDraft): RouteEdit[] => [...draft.out.map((departmentId) => ({ kind: 'SKIP' as const, departmentId })), ...draft.back.map((departmentId) => ({ kind: 'PUT_BACK' as const, departmentId })), ...draft.add.map((departmentId) => ({ kind: 'ADD' as const, departmentId }))]
/** Departments the route does not have. */
export const addable = (departments: Departments, lines: readonly RouteLine[]): Department[] => [...departments.values()].filter((department) => department.id && !department.closed && !lines.some((line) => line.departmentId === department.id))
/** A route of its own: something is left out of it, or was added. */
export const ownRoute = (baskets: readonly NowBasket[]): boolean => baskets.some((basket) => basket.route.some((step) => step.added || step.state === 'SKIPPED'))

// ---- Hold ---------------------------------------------------------------------------------------------------------------------------------

export const reasonOf = (reasons: readonly NowHoldReason[], code: string | null): NowHoldReason | null => reasons.find((reason) => reason.code === code) ?? null
/** The holds of a row a person of production may let go on: their own kind, on a work order. */
export const liftable = (row: NowRow) => row.holds.flatMap((hold) => (hold.kind !== 'QUALITY' && hold.workOrderId ? [{ workOrderId: hold.workOrderId, holdId: hold.holdId, version: hold.version }] : []))

// ---- what is said -------------------------------------------------------------------------------------------------------------------------

const DAY_MS = 86_400_000
const at = (day: string): number => Date.parse(`${day}T00:00:00Z`)
export const daysTo = (due: string, today: string): number => Math.round((at(due) - at(today)) / DAY_MS)

/** The promised day in words, from today: a key and its number. A late one is said by "late" (lib/production/late), not here. */
export function dueWords(due: string, today: string): { readonly key: string; readonly count: number } {
  const days = daysTo(due, today)
  if (days < 0) return { key: 'due.over', count: -days }
  if (days === 0) return { key: 'due.today', count: 0 }
  if (days === 1) return { key: 'due.tomorrow', count: 1 }
  return days < 14 ? { key: 'due.days', count: days } : { key: 'due.weeks', count: Math.round(days / 7) }
}

/** Since when: minutes in the first hour, then the time of today, else the day. */
export function sinceOf(iso: string, now: Date, dayOf: (date: Date) => string): { readonly kind: 'minutes' | 'time' | 'yesterday' | 'day'; readonly minutes: number } {
  const then = new Date(iso)
  const minutes = Math.max(0, Math.floor((now.getTime() - then.getTime()) / 60_000))
  if (minutes < 60) return { kind: 'minutes', minutes }
  if (dayOf(then) === dayOf(now)) return { kind: 'time', minutes }
  return { kind: dayOf(then) === dayOf(new Date(now.getTime() - DAY_MS)) ? 'yesterday' : 'day', minutes }
}

/** The baskets by name for a message: three names, then a number. */
export const basketNames = (baskets: readonly Pick<NowBasket, 'code'>[]): { readonly names: string; readonly more: number } => ({ names: baskets.slice(0, 3).map((basket) => basketNameOf(basket.code)).join(', '), more: Math.max(0, baskets.length - 3) })

/** The oldest of the times, for "since". */
export const oldest = (times: readonly (string | null)[]): string | null => times.filter((time): time is string => time !== null).sort()[0] ?? null

/** Calls that Purchasing can end: something is missing. */
export const wantsMaterial = (call: Pick<NowCall, 'code'>): boolean => call.code === 'MATERIAL'

// ---- who may ------------------------------------------------------------------------------------------------------------------------------

export interface NowRights {
  readonly give: boolean
  readonly team: boolean
  readonly move: boolean
  readonly route: boolean
  readonly hold: boolean
  readonly holdBasket: boolean
  readonly start: boolean
  readonly answer: boolean
  readonly promise: boolean
  readonly ship: boolean
  readonly order: boolean
  readonly ask: boolean
  readonly history: boolean
  readonly workOrder: boolean
  readonly bundle: boolean
  readonly scrap: boolean
}

/** What the person may press; the rest reads the words of who does it. The server asks again. */
export function nowRights(permissions: readonly string[]): NowRights {
  const has = (right: string) => permissions.includes(right)
  return {
    give: has('production.dispatch.manage'),
    team: has('production.teams.assign'),
    move: has('production.baskets.move'),
    route: has('production.baskets.route'),
    hold: has('workorders.hold'),
    holdBasket: has('quality.holds.place'),
    start: has('production.print.start'),
    answer: has('production.calls.answer'),
    promise: has('orders.manage'),
    ship: has('shipping.manage'),
    order: has('orders.view') || has('orders.view.own'),
    ask: has('tasks.manage'),
    history: has('production.dispatch.view'),
    workOrder: has('workorders.view'),
    bundle: has('production.bundles.view'),
    scrap: has('production.scrap.view'),
  }
}

/** The panes a person may use. */
export const panesFor = (rights: NowRights, row: NowRow): Pane[] =>
  PANES.filter((pane) => ({ GIVE: rights.give || (rights.team && row.orderId !== null), MOVE: rights.move || rights.route, ROUTE: rights.route, HOLD: rights.hold || rights.holdBasket, PRINT: rights.start && row.orderId !== null, ASK: row.orderId !== null && rights.order })[pane])
