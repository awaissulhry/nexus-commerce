import { FLOOR_SESSION } from '@nexus/factory-domain/auth/floor/session'
import { MAX_NUMBER } from '@nexus/factory-domain/numbering/kinds'
import { madeOf, missingReady, READY_DEPARTMENTS, READY_MORE, READY_NUMBERS, type ReadyDepartment } from '@nexus/factory-domain/production/departments/ready'
import { departmentOfAnswer, type Department, type DepartmentAnswer } from '../../../lib/department/model'
import { addressLine } from '../companies/model'
import { workSayable } from '../../products/styles/routing/builder/manage'
import type { FillBody, NamedCall, SetupAnswer } from './api'

/**
 * "Fill in the usual things" and "Which departments do you have?" (Admin › All settings), pure: what a press would make (only what is
 * missing and what the person may make), what the window sends, and the department rows with their ticks. The server decides again.
 */

// ---- the departments ------------------------------------------------------------------------------------------------------------

/** The factory's rows as the domain list compares them (a department without a short name answers to its name). */
const known = (rows: readonly DepartmentAnswer[]) => rows.map((row) => ({ id: row.id, number: row.number, name: row.name, shortName: row.shortName ?? row.name, workCentreKind: row.workCentreKind ?? '' }))

/** Which of the six a first look ticks: all of them for a factory that has none yet; one that has some ticks what it wants. */
export function firstTicks(rows: readonly DepartmentAnswer[]): number[] {
  const own = known(rows)
  return READY_DEPARTMENTS.some((entry) => READY_NUMBERS.includes(entry.number) && madeOf(entry, own) !== null) ? [] : [...READY_NUMBERS]
}

export interface DepartmentTick {
  /** Its number on the ready list, or null for a department of the factory's own. */
  readonly ready: number | null
  /** The factory's row, or null: not made yet, the tick is a choice for "Fill in". */
  readonly row: DepartmentAnswer | null
  readonly dept: Department
  readonly ticked: boolean
  /** The floor works with it: it stays (the database keeps it open and keeps its name). */
  readonly fixed: boolean
  /** "What happens here?" may be said of it. */
  readonly sayable: boolean
  /** It has the name of a ready department and another kind of work: a route or a screen does not know it for what it is. */
  readonly wrong: boolean
}

/** A ready department as the parts draw it, in the page's language. */
export const lookOfReady = (entry: ReadyDepartment, locale: string): Department =>
  departmentOfAnswer({ id: '', number: entry.number, name: entry.name, shortName: entry.shortName, nameI18n: { it: entry.it }, tone: entry.tone, icon: entry.icon }, locale)

/** The rows of the card: the six in route order, then the factory's own in the factory's order (a closed one unticked: its tick opens it). */
export function departmentTicks(rows: readonly DepartmentAnswer[], ticks: readonly number[], locale: string): DepartmentTick[] {
  const own = known(rows)
  const tickOf = (row: DepartmentAnswer, ready: ReadyDepartment | null): DepartmentTick => {
    const dept = departmentOfAnswer(row, locale)
    const closed = row.status === 'CLOSED'
    return {
      ready: ready?.number ?? null,
      row,
      dept,
      ticked: !closed,
      fixed: row.floorReady === true,
      sayable: workSayable({ closed, kind: row.workCentreKind ?? null, dept }),
      wrong: ready !== null && !closed && row.workCentreKind !== ready.kind,
    }
  }
  const six = READY_DEPARTMENTS.filter((entry) => READY_NUMBERS.includes(entry.number)).map((entry): DepartmentTick => {
    const made = madeOf(entry, own)
    const row = made ? rows.find((each) => each.id === made.id)! : null
    if (row) return tickOf(row, entry)
    return { ready: entry.number, row: null, dept: lookOfReady(entry, locale), ticked: ticks.includes(entry.number), fixed: false, sayable: false, wrong: false }
  })
  const used = new Set(six.flatMap((tick) => (tick.row ? [tick.row.id] : [])))
  return [...six, ...rows.filter((row) => !used.has(row.id)).map((row) => tickOf(row, null))]
}

/** The ready departments beside the six that "Another one…" offers: those the factory has not. */
export const readyOffers = (rows: readonly DepartmentAnswer[], locale: string): { readonly number: number; readonly dept: Department }[] =>
  missingReady(READY_MORE, known(rows)).map((entry) => ({ number: entry.number, dept: lookOfReady(entry, locale) }))

// ---- the help calls ---------------------------------------------------------------------------------------------------------------

type CallsOfSite = NonNullable<SetupAnswer['helpCalls']>['sites'][number]
/** A site is ready only when a person who is hurt can call there and none of the usual calls is missing. */
export const lacksCalls = (site: Pick<CallsOfSite, 'safety' | 'missing'>): boolean => site.safety !== 'READY' || site.missing.length > 0
/** The words of a call for this reader. */
export const callWords = (call: NamedCall, locale: string): string => (locale === 'it' ? call.labelIt : call.labelEn)

/** The calls a press made, in words: the first three by name, the rest counted (the window named every one before the press). */
export function madeCallsWords(calls: readonly NamedCall[], locale: string, t: (key: string, params: Readonly<Record<string, string | number>>) => string): string {
  const names = calls.map((call) => callWords(call, locale))
  if (names.length <= 4) return new Intl.ListFormat(locale, { type: 'conjunction' }).format(names)
  return t('made.helpCallsMore', { calls: names.slice(0, 3).join(', '), count: names.length - 3 })
}

// ---- the press ------------------------------------------------------------------------------------------------------------------

export interface FillPlan {
  /** The only place of a company, while it has no address: it gets the company's, which stands in the window. */
  readonly addresses: readonly { readonly siteId: string; readonly name: string; readonly address: string }[]
  readonly numbers: readonly { readonly companyId: string; readonly name: string; readonly missing: readonly { readonly kind: string; readonly fiscal: boolean; readonly pattern: string }[] }[]
  readonly sizes: readonly { readonly code: string; readonly name: string }[]
  readonly departments: readonly ReadyDepartment[]
  /** Work centres the departments that are there already lack, by site and by the names they are made with. */
  readonly centres: readonly { readonly siteId: string; readonly siteCode: string; readonly kind: string; readonly name?: string }[]
  /** Stations the departments that are there already lack, by the names they are made with. */
  readonly stations: readonly { readonly siteCode: string; readonly name: string }[]
  readonly baskets: readonly { readonly siteId: string; readonly name: string }[]
  /** The usual places a plant lacks, by the names they are made with. */
  readonly places: readonly { readonly siteId: string; readonly name: string; readonly missing: readonly string[] }[]
  /** The plants where nobody switched the plan of every morning on, and the time a press sets. */
  readonly morningRun: readonly { readonly siteId: string; readonly name: string; readonly at: string }[]
  /** The help calls a site lacks, SAFETY first; `safetyOff`: its SAFETY is switched off, a press switches it on again. */
  readonly helpCalls: readonly { readonly siteId: string; readonly name: string; readonly missing: readonly NamedCall[]; readonly safetyOff: boolean }[]
  /** The sites that name no shift end, and the usual ends that stand in the window. */
  readonly shiftEnds: readonly { readonly siteId: string; readonly name: string; readonly usual: readonly string[] }[]
  readonly machines: number
  /** The usual boxes of a company that has none in use. */
  readonly cartons: readonly { readonly companyId: string; readonly name: string; readonly missing: NonNullable<SetupAnswer['cartons']>['companies'][number]['missing'] }[]
}

/** What a press makes now: the missing things of the parts this person may fill. */
export function fillPlanOf(setup: SetupAnswer, ticks: readonly number[]): FillPlan {
  const departments = setup.departments?.may ? setup.departments : null
  return {
    addresses: (setup.addresses?.sites ?? []).flatMap((site) => (site.may && !site.written && site.usual ? [{ siteId: site.siteId, name: site.name, address: addressLine(site.usual)! }] : [])),
    numbers: (setup.numbers?.companies ?? []).filter((company) => company.may && company.missing.length > 0).map(({ companyId, name, missing }) => ({ companyId, name, missing })),
    sizes: setup.sizes?.may ? setup.sizes.missing : [],
    departments: departments ? missingReady(ticks, known(departments.departments)) : [],
    centres: departments?.missingCentres ?? [],
    stations: departments?.missingStations ?? [],
    baskets: (setup.baskets?.sites ?? []).filter((site) => site.may && !site.on).map(({ siteId, name }) => ({ siteId, name })),
    places: (setup.places?.sites ?? []).filter((site) => site.may && site.missing.length > 0).map(({ siteId, name, missing }) => ({ siteId, name, missing: missing.map((place) => place.name) })),
    morningRun: (setup.morningRun?.sites ?? []).filter((site) => site.may && site.at === null).map(({ siteId, name }) => ({ siteId, name, at: setup.morningRun!.usual })),
    helpCalls: (setup.helpCalls?.sites ?? []).filter((site) => site.may && lacksCalls(site)).map(({ siteId, name, missing, safety }) => ({ siteId, name, missing, safetyOff: safety === 'OFF' })),
    shiftEnds: (setup.shiftEnds?.sites ?? []).filter((site) => site.may && site.ends.length === 0).map(({ siteId, name, usual }) => ({ siteId, name, usual })),
    machines: setup.machines?.may ? setup.machines.missing : 0,
    cartons: (setup.cartons?.companies ?? []).filter((company) => company.may && company.missing.length > 0).map(({ companyId, name, missing }) => ({ companyId, name, missing })),
  }
}

/** The parts a plan has something for, in the window's order. */
export const PLAN_PARTS = ['addresses', 'numbers', 'sizes', 'departments', 'centres', 'stations', 'baskets', 'places', 'morningRun', 'helpCalls', 'shiftEnds', 'machines', 'cartons'] as const
export type PlanPart = (typeof PLAN_PARTS)[number]
export const partsOf = (plan: FillPlan): PlanPart[] => PLAN_PARTS.filter((part) => (part === 'machines' ? plan.machines > 0 : plan[part].length > 0))
export const nothingToFill = (plan: FillPlan): boolean => partsOf(plan).length === 0

/** What a window with nothing to fill in may say: all of it is there; or only that this person has nothing to make (a part is somebody else's, or not theirs to read). */
export function whyNothing(setup: SetupAnswer, ticks: readonly number[]): 'allThere' | 'notYours' {
  const read = [setup.addresses, setup.numbers, setup.sizes, setup.departments, setup.baskets, setup.places, setup.morningRun, setup.helpCalls, setup.shiftEnds, setup.machines, setup.cartons]
  const asAll = JSON.parse(JSON.stringify(setup), (key, value: unknown) => (key === 'may' ? true : value)) as SetupAnswer
  return read.every(Boolean) && nothingToFill(fillPlanOf(asAll, ticks)) ? 'allThere' : 'notYours'
}

/** What the window holds: the parts left out, and the first number of each invoice and DDT series as typed. */
export interface FillDraft {
  readonly off: readonly PlanPart[]
  readonly starts: Readonly<Record<string, string>>
  /** When the shifts of each site end, as typed: "14:00, 22:00". */
  readonly ends: Readonly<Record<string, string>>
}

export const startKey = (companyId: string, kind: string): string => `${companyId}|${kind}`

/** Every part on; an invoice or a DDT series proposes 1, seen before the press because it is fixed after the first paper. */
export function firstDraft(plan: FillPlan): FillDraft {
  return { off: [], starts: Object.fromEntries(plan.numbers.flatMap((company) => company.missing.filter((row) => row.fiscal).map((row) => [startKey(company.companyId, row.kind), '1']))), ends: Object.fromEntries(plan.shiftEnds.map((site) => [site.siteId, site.usual.join(', ')])) }
}

/** A first number as typed: whole and in range; empty = not now (the series is left out); null = not a number the server takes. */
export function startValueOf(text: string): number | 'later' | null {
  const typed = text.trim()
  if (typed === '') return 'later'
  if (!/^\d{1,12}$/.test(typed)) return null
  const value = Number.parseInt(typed, 10)
  return value >= 1 && value <= MAX_NUMBER ? value : null
}

/** The first numbers that cannot be sent (keys of `starts`); a part left out is not looked at. */
export const badStarts = (draft: FillDraft): string[] => (draft.off.includes('numbers') ? [] : Object.entries(draft.starts).flatMap(([key, text]) => (startValueOf(text) === null ? [key] : [])))

/** An hour without its minutes that may be the morning or the afternoon ("5"): both, to ask which one. Nobody guesses when phones stop to ring. */
export function whichHour(text: string): { readonly morning: string; readonly afternoon: string } | null {
  const word = text.trim().split(/[\s,;]+/).find((one) => /^(0?[1-9]|1[01])$/.test(one))
  if (word === undefined) return null
  const hour = Number(word)
  return { morning: `${String(hour).padStart(2, '0')}:00`, afternoon: `${hour + 12}:00` }
}

/** The ends of the shifts as typed ("17", "17.00", "14:00 22:00"): the times; empty = not now; null = not times the server takes, or an hour that is asked first. */
export function endsOf(text: string): readonly string[] | 'later' | null {
  const words = text.trim().split(/[\s,;]+/).filter((word) => word !== '')
  if (words.length === 0) return 'later'
  if (whichHour(text) !== null) return null
  const times = words.map((word) => {
    const at = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(word)
    return at && Number(at[1]) < 24 && Number(at[2] ?? 0) < 60 ? `${at[1]!.padStart(2, '0')}:${at[2] ?? '00'}` : null
  })
  if (times.some((time) => time === null) || times.length > FLOOR_SESSION.maxShiftEnds) return null
  return [...new Set(times as string[])].sort()
}

/** The sites whose times cannot be sent; a part left out is not looked at. */
export const badEnds = (draft: FillDraft): string[] => (draft.off.includes('shiftEnds') ? [] : Object.entries(draft.ends).flatMap(([siteId, text]) => (endsOf(text) === null ? [siteId] : [])))

export function fillBodyOf(plan: FillPlan, draft: FillDraft): FillBody {
  const on = (part: PlanPart) => !draft.off.includes(part) && partsOf(plan).includes(part)
  const starts = (company: FillPlan['numbers'][number]) =>
    company.missing.flatMap((row) => {
      const value = row.fiscal ? startValueOf(draft.starts[startKey(company.companyId, row.kind)] ?? '') : 'later'
      return typeof value === 'number' ? [{ kind: row.kind, startValue: value }] : []
    })
  // A company of which only invoice or DDT numbers are missing, all left for later, gets nothing: it is not sent.
  const numbers = (on('numbers') ? plan.numbers : []).flatMap((company) => {
    const own = starts(company)
    return own.length > 0 || company.missing.some((row) => !row.fiscal) ? [{ companyId: company.companyId, starts: own }] : []
  })
  const shiftEnds = (on('shiftEnds') ? plan.shiftEnds : []).flatMap((site) => {
    const ends = endsOf(draft.ends[site.siteId] ?? '')
    return ends === null || ends === 'later' ? [] : [{ siteId: site.siteId, ends: [...ends] }]
  })
  return {
    ...(on('addresses') ? { addresses: plan.addresses.map((site) => site.siteId) } : {}),
    ...(numbers.length > 0 ? { numbers } : {}),
    ...(on('sizes') ? { sizes: true } : {}),
    ...(on('departments') ? { departments: plan.departments.map((entry) => entry.number) } : {}),
    ...(on('centres') ? { workCentres: true } : {}),
    ...(on('stations') ? { stations: true } : {}),
    ...(on('baskets') ? { baskets: plan.baskets.map((site) => site.siteId) } : {}),
    ...(on('places') ? { places: plan.places.map((site) => site.siteId) } : {}),
    ...(on('morningRun') ? { morningRun: plan.morningRun.map((site) => site.siteId) } : {}),
    ...(on('helpCalls') ? { helpCalls: plan.helpCalls.map((site) => site.siteId) } : {}),
    ...(shiftEnds.length > 0 ? { shiftEnds } : {}),
    ...(on('machines') ? { machines: true } : {}),
    ...(on('cartons') ? { cartons: plan.cartons.map((company) => company.companyId) } : {}),
  }
}

/** Nothing is asked for (every part left out, or left for later). */
export const emptyBody = (body: FillBody): boolean => Object.keys(body).length === 0
