import { INCIDENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/plant'
import { addressBar, olderWindow, termOfAddress, withOlder, withoutField } from '../../../list-frame/filters/model'
import { tileOn } from '../_shared/bar-tile'
import { isApiError, issuePath } from '../../../lib/api/errors'
import {
  countdownOf,
  BODY_PARTS,
  INAIL_RULE,
  INCIDENT_KINDS,
  INCIDENT_LIMITS, UNNAMED_COLLEAGUE,
  INCIDENT_REFUSALS,
  INCIDENT_SEVERITIES,
  severityOfKind,
  INCIDENT_STATUSES,
  type BodyPart,
  type BodySide,
  type FilingState,
  type IncidentKind,
  type IncidentSeverity,
  type IncidentStatus,
  type InjuryNature,
  type Involvement,
} from '@nexus/factory-domain/safety/incidents/rules'
import type { Tone } from '@nexus/ui/primitives'
import type { CountsAnswer, EditBody, IncidentAction, IncidentPerson, IncidentRecord, IncidentRow, InailFiling, ListQuery, MakeBody, PersonBody, ReportBody } from './api'

/**
 * Plant › Health & safety › Incidents (SCR-210; B-W2b-149), pure: who may do what, the list's address (Rows ▾, status, the
 * window, the number, the dialogs), the tiles, the deadline in words, where it happened, the holds of every button in words,
 * the dialogs' drafts and the bodies they send, the API's refusals in our words, what a live event re-reads. No person here
 * beyond what a protected read handed the page: the list and the address never carry one.
 */

export const INCIDENTS_PATH = '/plant/incidents'
/** The INAIL portal (design tab:inail: an outside site, opened in a new tab by itself; the filing is a manual send). */
export const INAIL_PORTAL = 'https://www.inail.it/'

// ---- who may do what -------------------------------------------------------------------------------------------------------

export interface IncidentsCan {
  readonly view: boolean
  readonly report: boolean
  readonly manage: boolean
  readonly people: boolean
  /** The stations and machines of the report's Where (GET /plant/places, /plant/machines). */
  readonly plantView: boolean
  /** The staff list of the report's people (GET /safety/organisation/people: its route asks safety.organisation.manage). */
  readonly pickPeople: boolean
}

export function incidentsCan(permissions: Iterable<string>): IncidentsCan {
  const held = new Set(permissions)
  return {
    view: held.has('safety.incidents.view'),
    report: held.has('safety.incidents.report'),
    manage: held.has('safety.incidents.manage'),
    people: held.has('safety.incidents.people'),
    plantView: held.has('plant.view'),
    pickPeople: held.has('safety.organisation.manage'),
  }
}

// ---- the list's address ----------------------------------------------------------------------------------------------------

/** The saved rows (Rows ▾): what the address says of each, `?status=` or `?rows=INAIL_DUE` (the tile), as it always did. */
export const VIEWS = ['current', 'open', 'closed', 'cancelled', 'all', 'inail'] as const
export type IncidentsView = (typeof VIEWS)[number]
const VIEW_STATUS = { current: null, open: 'OPEN', closed: 'CLOSED', cancelled: 'CANCELLED', all: 'ALL', inail: null } as const

export interface IncidentsAddress {
  readonly view: IncidentsView
  /** N33: the filter bar. The older `?rows=INJURY|NEAR_MISS|HAZARD`, `?from=` and `?to=` are read into it. */
  readonly f: string
  readonly q: string | null
  /** Report an incident (`?new=1`, the band's primary, `c`). */
  readonly report: boolean
}

export const EMPTY_ADDRESS: IncidentsAddress = Object.freeze({ view: 'current', f: '', q: null, report: false })

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const pick = <T extends string>(value: string | null | undefined, allowed: readonly T[]): T | null => (value && (allowed as readonly string[]).includes(value) ? (value as T) : null)

export function addressOf(params: Pick<URLSearchParams, 'get'> | null): IncidentsAddress {
  if (!params) return EMPTY_ADDRESS
  const day = (name: string) => {
    const value = params.get(name)
    return value && DAY.test(value) ? value : null
  }
  const q = (params.get('q') ?? '').trim().slice(0, 40)
  const rows = params.get('rows')
  const status = params.get('status')
  const inail = rows === 'INAIL_DUE'
  const f = withOlder(INCIDENT_FILTERS, termOfAddress(params), {
    kind: pick(rows, INCIDENT_KINDS),
    date: olderWindow(day('from'), day('to')),
    // INAIL due is a saved row of its own: the status that stood beside it is the bar's.
    status: inail ? pick(status, INCIDENT_STATUSES) : null,
  })
  return { view: inail ? 'inail' : (VIEWS.find((view) => VIEW_STATUS[view] !== null && VIEW_STATUS[view] === status) ?? 'current'), f, q: q || null, report: params.get('new') === '1' }
}

/** The address terms (the export and a saved view read the same: the list's filters, never a dialog). */
export function addressTerms(address: IncidentsAddress, withDialog = true): string {
  const query = new URLSearchParams()
  if (address.view === 'inail') query.set('rows', 'INAIL_DUE')
  const status = VIEW_STATUS[address.view]
  if (status) query.set('status', status)
  if (address.f) query.set('f', address.f)
  if (address.q) query.set('q', address.q)
  if (withDialog && address.report) query.set('new', '1')
  const text = query.toString()
  return text ? `?${text}` : ''
}

export const withAddress = (address: IncidentsAddress, change: Partial<IncidentsAddress>): IncidentsAddress => ({ ...address, ...change })

/** N33 — the filter bar: one status is its own saved row; INAIL due never shows a cancelled incident. */
export const INCIDENTS_BAR = addressBar<typeof INCIDENT_FILTERS, IncidentsAddress>(INCIDENT_FILTERS, {
  views: { key: 'view', field: 'status', states: { open: 'OPEN', closed: 'CLOSED', cancelled: 'CANCELLED' }, all: 'all', base: 'current', excludes: { inail: ['CANCELLED'] } },
})

export const listQueryOf = (address: IncidentsAddress, siteId: string | null): ListQuery => ({ siteId, rows: address.view === 'inail' ? 'INAIL_DUE' : null, status: VIEW_STATUS[address.view], q: address.q, f: address.f })

/** Rows or a search beside the bar (the empty state says "nothing matches" then, not "nothing recorded"). */
export const filtered = (address: IncidentsAddress): boolean => address.view !== 'current' || Boolean(address.q)

// ---- tiles -----------------------------------------------------------------------------------------------------------------

export const TILES = ['openIncidents', 'inailOpen', 'nearMissesThisMonth', 'hazardsOpen', 'actionsOverdue'] as const
export type TileId = (typeof TILES)[number]

/** Each tile in the list's own words (N33): a saved row, and the fields of the bar it sets. Actions overdue has none: the API lists no such rows; it says so in its hint. */
const TILE: Readonly<Record<TileId, { readonly view: IncidentsView; readonly sets: Readonly<Record<string, string>> } | null>> = {
  openIncidents: { view: 'open', sets: {} },
  inailOpen: { view: 'inail', sets: {} },
  nearMissesThisMonth: { view: 'current', sets: { kind: 'NEAR_MISS', date: 'this-month' } },
  hazardsOpen: { view: 'open', sets: { kind: 'HAZARD' } },
  actionsOverdue: null,
}
export const tileFilters = (tile: TileId): boolean => TILE[tile] !== null

/** Whether a tile is the list's now. Hazards open is also an open incident: only the closer tile is pressed. */
export function tileActive(tile: TileId, address: IncidentsAddress): boolean {
  const own = TILE[tile]
  if (!own || own.view !== address.view) return false
  if (tile === 'openIncidents') return !tileActive('hazardsOpen', address)
  return Object.entries(own.sets).every(([key, value]) => tileOn(INCIDENT_FILTERS, address.f, key, value))
}

/** A tile pressed: its saved row and fields, beside the rest of the bar; pressed again: the list as it opens, its fields gone. */
export function tilePress(tile: TileId, address: IncidentsAddress): Partial<IncidentsAddress> | null {
  const own = TILE[tile]
  if (!own) return null
  const active = tileActive(tile, address)
  const bare = Object.keys(own.sets).reduce(withoutField, INCIDENTS_BAR.view(address, 'current').f ?? '')
  return { view: active ? 'current' : own.view, f: active ? bare : withOlder(INCIDENT_FILTERS, bare, own.sets) }
}

export function tilesOf(counts: CountsAnswer | null): { id: TileId; value: number | null }[] {
  return TILES.map((id) => ({ id, value: counts ? counts.tiles[id] : null }))
}

// ---- time ------------------------------------------------------------------------------------------------------------------

/** Today in a time zone (YYYY-MM-DD). */
export const todayIn = (timeZone: string, at: Date = new Date()): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

/**
 * A span in words ("3 h", "2 d 4 h", "25 min"): the deadline banner's late time and a list cell's time left, counted from
 * the server's `now` the read gave plus what the page's clock moved since (never the browser's clock alone).
 */
export function spanWords(ms: number): { key: string; params: Record<string, number> } {
  const minutes = Math.max(0, Math.floor(Math.abs(ms) / 60_000))
  if (minutes < 60) return { key: 'time.minutes', params: { minutes } }
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return { key: 'time.hours', params: { hours } }
  return { key: 'time.days', params: { days: Math.floor(hours / 24), hours: hours % 24 } }
}

/**
 * What is left of a deadline `passed` milliseconds after the read: counted by the server's own function (countdownOf, full minutes and full hours), as
 * Today counts it. So one deadline has one number, and it never says more time than there is. The start is the server's, not this computer's clock.
 */
export const leftAfter = (read: { readonly dueAt: string; readonly minutesLeft: number }, passed: number) => {
  const dueAt = new Date(read.dueAt)
  return countdownOf(dueAt, new Date(dueAt.getTime() - read.minutesLeft * 60_000 + passed))
}

/** A deadline's tone: late danger, under 24 h danger, else warning (a filing due is never neutral). */
export function deadlineTone(countdown: { late: boolean; under24h: boolean } | null): Tone {
  if (!countdown) return 'neutral'
  return countdown.late || countdown.under24h ? 'danger' : 'warning'
}

/** A filing state's tone (design "Not needed / Waiting certificate / Due / Overdue / Filed"). */
export const FILING_TONE: Readonly<Record<FilingState, Tone>> = Object.freeze({ NOT_NEEDED: 'neutral', WAITING_CERTIFICATE: 'info', DUE: 'warning', OVERDUE: 'danger', FILED: 'success' })
export const STATUS_TONE: Readonly<Record<IncidentStatus, Tone>> = Object.freeze({ OPEN: 'warning', CLOSED: 'success', CANCELLED: 'neutral' })
export const KIND_TONE: Readonly<Record<IncidentKind, Tone>> = Object.freeze({ INJURY: 'danger', NEAR_MISS: 'warning', HAZARD: 'info' })
export const SEVERITY_TONE: Readonly<Record<IncidentSeverity, Tone>> = Object.freeze({ NONE: 'neutral', FIRST_AID: 'warning', LOST_DAYS: 'danger', FATAL: 'danger' })

// ---- where it happened ------------------------------------------------------------------------------------------------------

/** Where, as the list's Area column says it: the area, the station, the place in words (the machine has its own column). */
export function whereText(row: Pick<IncidentRow, 'area' | 'station' | 'place'>): string {
  return [row.area?.name, row.station ? `${row.station.code}` : null, row.place].filter((part): part is string => Boolean(part && part.trim())).join(' · ')
}

// ---- holds (each in words) -------------------------------------------------------------------------------------------------

/** Report an incident: the right, then a company and a site to report at (an "All sites" top bar asks for one). */
export function reportHeldFirst(can: IncidentsCan, companyId: string | null): string | null {
  if (!can.report) return 'held.noReport'
  if (!companyId) return 'held.company'
  return null
}

/** How many of an incident's filings still wait (a certificate or the filing): close and cancel are held while any does. */
export const filingsWaiting = (record: Pick<IncidentRecord, 'inail'>): number => record.inail.deadlines.filter((deadline) => deadline.status === 'WAITING_CERTIFICATE' || deadline.status === 'DUE').length
export const actionsOpen = (record: Pick<IncidentRecord, 'actions'>): number => record.actions.filter((action) => action.status === 'OPEN').length

/** What holds the close and the cancelling alike: the right, a report that is over, an open action, a filing that waits. */
function waitsHeld(record: IncidentRecord): string | null {
  if (!record.canManage) return 'held.noManage'
  if (record.status !== 'OPEN') return 'held.notOpen'
  if (actionsOpen(record) > 0) return 'held.actionsOpen'
  if (filingsWaiting(record) > 0) return 'held.filingWaiting'
  return null
}

/** Cancel (a report made by mistake or twice, with the reason): never what INAIL holds, nor what is written as lost days or fatal (the server's rule). */
export function cancelHeld(record: IncidentRecord): string | null {
  const waits = waitsHeld(record)
  if (waits) return waits
  if (record.inail.deadlines.some((deadline) => deadline.status === 'FILED')) return 'refusal.CANCEL_INAIL_HAS_IT'
  return record.severity === 'LOST_DAYS' || record.severity === 'FATAL' ? 'refusal.CANCEL_SERIOUS' : null
}

/** Close (design pop:close): while nobody said how serious an injury is, somebody who was hurt is not named, or INAIL is still owed an answer, held. */
export function closeHeld(record: IncidentRecord): string | null {
  const waits = waitsHeld(record)
  if (waits) return waits
  if (record.kind === 'INJURY' && record.severity === null) return 'refusal.NO_SEVERITY'
  if (record.people.unnamed > 0) return 'refusal.PERSON_NOT_NAMED'
  return record.inail.question ? `refusal.OWES_${record.inail.question}` : null
}

export function reopenHeld(record: IncidentRecord): string | null {
  if (!record.canManage) return 'held.noManage'
  if (record.status !== 'CLOSED') return 'held.notClosed'
  return null
}

/** Edit the report (EditModeBar for the safety roles): manage, while OPEN. */
export function editHeld(record: IncidentRecord): string | null {
  if (!record.canManage) return 'held.noManage'
  if (record.status !== 'OPEN') return 'held.notOpenEdit'
  return null
}

/** The actions: add, make, done and cancel need manage on an OPEN incident; an action itself while OPEN. */
export function actionsHeld(record: IncidentRecord): string | null {
  if (!record.canManage) return 'held.noManage'
  if (record.status !== 'OPEN') return 'held.notOpenActions'
  return null
}

export function actionHeld(record: IncidentRecord, action: Pick<IncidentAction, 'status'>): string | null {
  return actionsHeld(record) ?? (action.status === 'OPEN' ? null : 'held.actionClosed')
}

/** Why an action may not be chosen for Mark done N (null: it may). */
export const actionSelectHeld = (record: IncidentRecord, action: IncidentAction): string | null => actionHeld(record, action)

/** A photo (office): manage, the incident not cancelled. */
export function photoHeld(record: IncidentRecord): string | null {
  if (!record.canManage) return 'held.noManagePhoto'
  if (record.status === 'CANCELLED') return 'held.cancelled'
  return null
}

/** The protected reads and the filings: safety.incidents.people (HR and the safety officer). */
export const peopleHeld = (record: Pick<IncidentRecord, 'canPeople'>): string | null => (record.canPeople ? null : 'held.noPeople')

/** Record INAIL filing (`f`, the record's primary): people, an open incident, an injury. */
export function filingHeld(record: IncidentRecord): string | null {
  if (!record.canPeople) return 'held.noPeople'
  if (record.kind !== 'INJURY') return 'held.notInjury'
  if (record.status !== 'OPEN' && filingsWaiting(record) === 0) return 'held.notOpen'
  return null
}

// ---- the report dialog -----------------------------------------------------------------------------------------------------

export interface PersonDraft {
  readonly key: string
  readonly who: 'EMPLOYEE' | 'COLLEAGUE' | 'OUTSIDE'
  readonly employeeId: string | null
  readonly employeeName: string | null
  readonly outsideName: string
  readonly involvement: Involvement
  readonly bodyParts: readonly BodyPart[]
  readonly bodySide: BodySide | null
  readonly nature: InjuryNature | null
  readonly firstAidGiven: boolean
  readonly sentToHospital: boolean
}

export interface ReportDraft {
  readonly kind: IncidentKind | null
  readonly what: string
  /** ISO instant ('' unset). */
  readonly occurredAt: string
  readonly stationId: string | null
  readonly machineId: string | null
  readonly place: string
  readonly immediateAction: string
  readonly people: readonly PersonDraft[]
  /** The call for a hurt person the report is made of, and whether the one who called was hurt. */
  readonly callId?: string | undefined
  readonly callerKnown?: boolean | undefined
  readonly callerHurt?: boolean | undefined
}

export const newReportDraft = (now: string): ReportDraft => ({ kind: null, what: '', occurredAt: now, stationId: null, machineId: null, place: '', immediateAction: '', people: [] })

/** `canPick`: this reader has the staff list; else a colleague is written by hand. */
export const newPersonDraft = (key: string, kind: IncidentKind | null, canPick = true): PersonDraft => ({
  key,
  who: canPick ? 'EMPLOYEE' : 'COLLEAGUE',
  employeeId: null,
  employeeName: null,
  outsideName: '',
  involvement: kind === 'INJURY' ? 'INJURED' : 'INVOLVED',
  bodyParts: [],
  bodySide: null,
  nature: null,
  firstAidGiven: false,
  sentToHospital: false,
})

/** A person's hold (null: fine), the guard's rules in our words. */
export function personHeld(person: PersonDraft, kind: IncidentKind | null): string | null {
  if (person.who === 'EMPLOYEE' && !person.employeeId) return 'held.person.choose'
  if (person.who === 'OUTSIDE' && !person.outsideName.trim()) return 'held.person.name'
  if (person.outsideName.trim().length > INCIDENT_LIMITS.outsideName) return 'held.person.nameLong'
  if (person.involvement === 'INJURED' && kind !== 'INJURY') return 'refusal.INJURED_NOT_INJURY'
  if (person.bodySide && person.bodyParts.length === 0) return 'held.person.side'
  return null
}

/** Send report (design pop:report): a kind, the words, when, where; each person as the guard asks; at most 20 people. */
export function reportHeld(draft: ReportDraft, now: Date): string | null {
  if (!draft.kind) return 'held.report.kind'
  if (!draft.what.trim()) return 'held.report.what'
  if (draft.what.trim().length > INCIDENT_LIMITS.what) return 'held.report.whatLong'
  if (!draft.occurredAt) return 'held.report.when'
  if (new Date(draft.occurredAt).getTime() > now.getTime() + 60_000) return 'refusal.OCCURRED_IN_FUTURE'
  if (!draft.stationId && !draft.machineId && !draft.place.trim()) return 'refusal.WHERE_MISSING'
  if (draft.people.length > INCIDENT_LIMITS.people) return 'held.report.people'
  for (const person of draft.people) {
    const held = personHeld(person, draft.kind)
    if (held) return held
  }
  const employees = draft.people.map((person) => person.employeeId).filter(Boolean)
  if (new Set(employees).size !== employees.length) return 'refusal.PERSON_TWICE'
  return null
}

export function personBody(person: PersonDraft): PersonBody {
  const injured = person.involvement === 'INJURED'
  return {
    involvement: person.involvement,
    ...(person.who === 'EMPLOYEE' && person.employeeId ? { employeeId: person.employeeId } : person.who === 'COLLEAGUE' ? { outsideName: person.outsideName.trim() || UNNAMED_COLLEAGUE, colleague: true } : { outsideName: person.outsideName.trim() }),
    ...(injured ? { bodyParts: [...person.bodyParts], bodySide: person.bodyParts.length > 0 ? person.bodySide : null, nature: person.nature, firstAidGiven: person.firstAidGiven, sentToHospital: person.sentToHospital } : {}),
  }
}

export function reportBody(draft: ReportDraft, place: { companyId: string; siteId: string }): ReportBody {
  return {
    companyId: place.companyId,
    siteId: place.siteId,
    kind: draft.kind!,
    occurredAt: new Date(draft.occurredAt).toISOString(),
    what: draft.what.trim(),
    ...(draft.stationId ? { stationId: draft.stationId } : {}),
    ...(draft.machineId ? { machineId: draft.machineId } : {}),
    ...(draft.place.trim() ? { place: draft.place.trim() } : {}),
    ...(draft.immediateAction.trim() ? { immediateAction: draft.immediateAction.trim() } : {}),
    ...(draft.people.length > 0 ? { people: draft.people.map(personBody) } : {}),
    ...(draft.callId ? { helpCallId: draft.callId, ...(draft.callerHurt && draft.kind === 'INJURY' ? { callerHurt: true } : {}) } : {}),
  }
}

/** The window filled with what a call for a hurt person knows: an injury, when, where, who came to help. What happened is for the person to say. */
export const draftFromCall = (call: { readonly id: string; readonly calledAt: string; readonly station: { readonly id: string } | null; readonly place: string | null; readonly callerKnown: boolean }, came = ''): ReportDraft => ({
  ...newReportDraft(call.calledAt),
  immediateAction: came.slice(0, INCIDENT_LIMITS.immediateAction),
  kind: 'INJURY',
  stationId: call.station?.id ?? null,
  place: call.station ? '' : (call.place ?? ''),
  callId: call.id,
  callerKnown: call.callerKnown,
})

/** A changed kind: people are injured only in an injury (the guard's rule): an injured person becomes involved, not hurt. */
export function withKind(draft: ReportDraft, kind: IncidentKind): ReportDraft {
  if (kind === 'INJURY') return { ...draft, kind }
  return { ...draft, kind, people: draft.people.map((person) => (person.involvement === 'INJURED' ? { ...person, involvement: 'INVOLVED', bodyParts: [], bodySide: null, nature: null, firstAidGiven: false, sentToHospital: false } : person)) }
}

export const toggleBodyPart = (parts: readonly BodyPart[], part: BodyPart): BodyPart[] => (parts.includes(part) ? parts.filter((entry) => entry !== part) : BODY_PARTS.filter((entry) => entry === part || parts.includes(entry)))

// ---- the edit of the report (EditModeBar) ----------------------------------------------------------------------------------

export interface EditDraft {
  readonly kind: IncidentKind
  readonly what: string
  readonly occurredAt: string
  readonly place: string
  readonly immediateAction: string
  readonly severity: IncidentSeverity | null
}

export const editDraftOf = (record: IncidentRecord): EditDraft => ({ kind: record.kind, what: record.what, occurredAt: record.occurredAt, place: record.place ?? '', immediateAction: record.immediateAction ?? '', severity: record.severity })

/** What an edit sends: only the fields that changed (none: nothing to save). */
export function editBody(record: IncidentRecord, draft: EditDraft): EditBody | null {
  const body: { -readonly [K in keyof EditBody]?: EditBody[K] } = {}
  if (draft.kind !== record.kind) body.kind = draft.kind
  if (draft.what.trim() !== record.what) body.what = draft.what.trim()
  if (draft.occurredAt && new Date(draft.occurredAt).getTime() !== new Date(record.occurredAt).getTime()) body.occurredAt = new Date(draft.occurredAt).toISOString()
  if (draft.place.trim() !== (record.place ?? '')) body.place = draft.place.trim() || null
  if (draft.immediateAction.trim() !== (record.immediateAction ?? '')) body.immediateAction = draft.immediateAction.trim() || null
  if (draft.severity !== record.severity) body.severity = draft.severity
  return Object.keys(body).length === 0 ? null : { version: record.version, ...body }
}

export function editDraftHeld(record: IncidentRecord, draft: EditDraft): string | null {
  if (!draft.what.trim()) return 'held.report.what'
  if (draft.kind !== 'INJURY' && record.people.injured > 0) return 'refusal.STAYS_INJURY'
  if (!record.station && !record.machine && !record.area && !draft.place.trim()) return 'refusal.WHERE_MISSING'
  const wrongKind = draft.kind === record.kind && draft.severity === record.severity ? null : severityOfKind(draft.kind, draft.severity)
  return wrongKind ? `refusal.${wrongKind}` : null
}

export const EDIT_SEVERITIES = INCIDENT_SEVERITIES
export const EDIT_KINDS = INCIDENT_KINDS

// ---- the actions -----------------------------------------------------------------------------------------------------------

export type MakeInto = 'NONE' | 'MAINTENANCE_JOB' | 'RISK_MEASURE' | 'TRAINING_SESSION'

export interface ActionDraft {
  readonly title: string
  readonly dueOn: string
  readonly mine: boolean
  readonly into: MakeInto
  readonly machineId: string | null
  readonly priority: 'P1' | 'P2' | 'P3' | null
  readonly problem: string
  readonly risk: string
  readonly evidenceNote: string
  readonly reason: string
}

export const newActionDraft = (into: MakeInto = 'NONE', machineId: string | null = null): ActionDraft => ({ title: '', dueOn: '', mine: false, into, machineId, priority: null, problem: '', risk: '', evidenceNote: '', reason: '' })

/**
 * Plan training is held in words: the API makes the session in one step, but no route lists the safety courses yet (the
 * Safety training page, B-W2b-133/-139, brings them): the person plans it there.
 */
export const TRAINING_HELD = 'held.trainingLater'

/** Make into …: the record it makes, in one step (design "'Make a job', 'Add to improvement plan', 'Plan training'"). */
export function makeHeld(into: MakeInto, draft: Pick<ActionDraft, 'machineId'>, record: Pick<IncidentRecord, 'machine'>): string | null {
  if (into === 'TRAINING_SESSION') return TRAINING_HELD
  if (into === 'MAINTENANCE_JOB' && !draft.machineId && !record.machine) return 'refusal.NO_MACHINE'
  return null
}

export function makeBodyOf(draft: ActionDraft, record: Pick<IncidentRecord, 'machine'>): MakeBody | undefined {
  if (draft.into === 'MAINTENANCE_JOB') {
    const machineId = draft.machineId ?? record.machine?.id
    return { into: 'MAINTENANCE_JOB', ...(machineId ? { machineId } : {}), type: 'SAFETY', ...(draft.priority ? { priority: draft.priority } : {}), ...(draft.problem.trim() ? { problem: draft.problem.trim() } : {}) }
  }
  if (draft.into === 'RISK_MEASURE') return { into: 'RISK_MEASURE', ...(draft.risk.trim() ? { risk: draft.risk.trim() } : {}) }
  return undefined
}

export function newActionHeld(draft: ActionDraft, record: IncidentRecord): string | null {
  const held = actionsHeld(record)
  if (held) return held
  if (!draft.title.trim()) return 'held.action.title'
  if (draft.title.trim().length > INCIDENT_LIMITS.title) return 'held.action.titleLong'
  return draft.into === 'NONE' ? null : makeHeld(draft.into, draft, record)
}

export function newActionBody(draft: ActionDraft, record: IncidentRecord, userId: string): { title: string; ownerId?: string; dueOn?: string; make?: MakeBody } {
  const make = makeBodyOf(draft, record)
  return { title: draft.title.trim(), ...(draft.mine ? { ownerId: userId } : {}), ...(draft.dueOn ? { dueOn: draft.dueOn } : {}), ...(make ? { make } : {}) }
}

/** Where an action's made record opens (its own page once built, else its panels). */
export const madeRecordKey = (action: Pick<IncidentAction, 'madeInto'>): string => (action.madeInto ? `madeInto.${action.madeInto}` : 'madeInto.none')

// ---- INAIL filings ---------------------------------------------------------------------------------------------------------

export interface FilingDraft {
  /** `new`: a person and the absence (the API decides the type); else the filing being recorded. */
  readonly filingId: string | 'new'
  readonly personId: string | null
  readonly expectedAbsenceDays: string
  readonly actualAbsenceDays: string
  readonly certificateReference: string
  readonly certificateReceivedAt: string
  readonly filedAt: string
  readonly protocolNumber: string
  readonly receipt: File | null
  /** B-W2b-GF2: a new filing for a fatal or presumed fatal accident (type FATAL: 24 hours from the accident, no absence, no certificate). */
  readonly fatal: boolean
}

/**
 * The filing as it is typed. `fatal`: nobody wrote whose report of the fatal accident it is, so a new one is that until the person says otherwise.
 * The one hurt person who has no answer yet is chosen; whose LIFE it is, is never guessed: chosen only when nobody else was hurt (`hurt`: all of
 * them, also from outside).
 */
export function filingDraftOf(filing: InailFiling | null, injured: readonly IncidentPerson[], fatal = false, hurt = injured.length): FilingDraft {
  const open = injured.filter(notAnswered)
  const [one] = fatal ? (hurt === 1 ? injured : []) : injured.length === 1 ? injured : open.length === 1 ? open : []
  if (!filing) return { filingId: 'new', personId: one?.id ?? null, expectedAbsenceDays: '', actualAbsenceDays: '', certificateReference: '', certificateReceivedAt: '', filedAt: '', protocolNumber: '', receipt: null, fatal }
  return {
    filingId: filing.id,
    personId: filing.personId,
    expectedAbsenceDays: filing.expectedAbsenceDays === null ? '' : String(filing.expectedAbsenceDays),
    actualAbsenceDays: filing.actualAbsenceDays === null ? '' : String(filing.actualAbsenceDays),
    certificateReference: filing.certificateReference ?? '',
    certificateReceivedAt: filing.certificateReceivedAt ?? '',
    filedAt: filing.filedAt ?? '',
    protocolNumber: filing.protocolNumber ?? '',
    receipt: null,
    fatal: filing.type === 'FATAL',
  }
}

const days = (value: string): number | null => (/^\d{1,4}$/.test(value.trim()) ? Number(value.trim()) : null)

/** The filing an absence calls for, said before it is sent (the API decides; null: none needed). */
export function filingTypeFor(absence: string): 'STATISTICAL' | 'INSURANCE' | null {
  const count = days(absence)
  if (count === null) return null
  if (count > INAIL_RULE.insuranceAboveDays) return 'INSURANCE'
  if (count >= INAIL_RULE.statisticalFromDays) return 'STATISTICAL'
  return null
}

// ---- "Say who it was" ----------------------------------------------------------------------------------------------------------

export type WhoSaid = { readonly employee: { readonly id: string; readonly name: string } } | { readonly outsideName: string; readonly colleague: boolean }

/** The first person who was hurt and has no staff record: INAIL's report cannot name them yet. */
export const firstWithoutRecord = (people: readonly IncidentPerson[]): IncidentPerson | null => people.find((person) => person.involvement === 'INJURED' && person.employee === null) ?? null

/** The whole person as the API takes them: who they are changes, the injury stays as it was read. */
export function whoBody(person: IncidentPerson, said: WhoSaid, version: number): PersonBody & { readonly version: number } {
  const injured = person.involvement === 'INJURED'
  return {
    version,
    involvement: person.involvement,
    ...('employee' in said ? { employeeId: said.employee.id } : { outsideName: said.outsideName, colleague: said.colleague }),
    ...(injured ? { bodyParts: [...person.bodyParts], bodySide: person.bodySide, nature: person.nature, firstAidGiven: person.firstAidGiven, sentToHospital: person.sentToHospital } : {}),
  }
}

/** The person after it was said, as the record would show them read again. */
export const saidWho = (person: IncidentPerson, said: WhoSaid, version: number): IncidentPerson =>
  'employee' in said
    ? { ...person, employee: said.employee, outsideName: null, colleague: false, version }
    : { ...person, employee: null, outsideName: said.outsideName, colleague: said.colleague, noDaysReport: person.noDaysReport && said.colleague, version }

/** The injured people of the company a filing is for (FILING_NOT_EMPLOYEE otherwise). */
/** Who is asked: the hurt people of ours, also a colleague without a staff record (0 days is an answer for them too). */
export const filingPeople = (people: readonly IncidentPerson[]): IncidentPerson[] => people.filter((person) => person.involvement === 'INJURED' && (person.employee !== null || person.colleague))
const notAnswered = (person: IncidentPerson): boolean => person.filings === 0 && !person.noDaysReport

/** Who must get a name before the filing opens: whoever is still asked is a colleague nobody named, or nobody who was hurt is one of ours. */
export function whoFirst(people: readonly IncidentPerson[]): IncidentPerson | null {
  const ours = filingPeople(people)
  if (ours.length === 0) return firstWithoutRecord(people)
  const open = ours.filter(notAnswered)
  return open.length > 0 && open.every((person) => person.employee === null && person.outsideName === UNNAMED_COLLEAGUE) ? open[0]! : null
}

/** Record filing (design pop:filing): the holds in our words, the same order as the API. */
export function filingDraftHeld(draft: FilingDraft, filing: InailFiling | null, facts: { occurredAt: string; now: Date; people?: readonly IncidentPerson[] }): string | null {
  // INAIL's report names a staff record; only "0 days" needs none.
  const byHand = draft.filingId === 'new' && facts.people?.find((person) => person.id === draft.personId)?.employee === null
  // A filing recorded as filed takes only INAIL's receipt now.
  if (filing?.status === 'FILED') return draft.receipt ? null : 'refusal.FILING_FILED'
  // B-W2b-GF2: a fatal accident's report runs from the accident: no absence, no certificate; sent after the accident.
  if (draft.fatal) {
    if (draft.filingId === 'new' && !draft.personId) return 'held.filing.person'
    if (byHand) return 'held.filing.who'
    if (draft.expectedAbsenceDays.trim() || draft.actualAbsenceDays.trim() || draft.certificateReceivedAt || draft.certificateReference.trim()) return 'refusal.FATAL_NO_CERTIFICATE'
    if (draft.filedAt || draft.protocolNumber.trim()) {
      if (!draft.filedAt) return 'held.filing.filedAt'
      if (!draft.protocolNumber.trim()) return 'held.filing.protocol'
      const filed = new Date(draft.filedAt).getTime()
      if (filed > facts.now.getTime() + 60_000) return 'refusal.FILED_IN_FUTURE'
      if (filed < new Date(facts.occurredAt).getTime()) return 'refusal.FILED_BEFORE_EVENT'
    } else if (draft.receipt) return 'held.filing.receiptAfter'
    return null
  }
  if (draft.filingId === 'new') {
    if (!draft.personId) return 'held.filing.person'
    const absence = days(draft.expectedAbsenceDays)
    if (absence === null) return 'held.filing.absence'
    if (absence > 0 && byHand) return 'held.filing.who'
    // 0 is an answer: no day was lost, so there is nothing to send and nothing else to write.
    if (absence === 0) return draft.certificateReceivedAt || draft.certificateReference.trim() || draft.filedAt || draft.protocolNumber.trim() || draft.receipt ? 'refusal.NO_FILING_NEEDED' : null
  } else {
    if (draft.expectedAbsenceDays.trim() && days(draft.expectedAbsenceDays) === null) return 'held.filing.absence'
    if (draft.actualAbsenceDays.trim() && days(draft.actualAbsenceDays) === null) return 'held.filing.absence'
  }
  if (draft.certificateReceivedAt) {
    const at = new Date(draft.certificateReceivedAt).getTime()
    if (at > facts.now.getTime() + 60_000) return 'refusal.CERTIFICATE_IN_FUTURE'
    if (at < new Date(facts.occurredAt).getTime()) return 'refusal.CERTIFICATE_BEFORE_EVENT'
  }
  const filing_ = draft.filedAt || draft.protocolNumber.trim()
  if (filing_) {
    if (!draft.certificateReceivedAt) return 'refusal.CERTIFICATE_MISSING'
    if (!draft.filedAt) return 'held.filing.filedAt'
    if (!draft.protocolNumber.trim()) return 'held.filing.protocol'
    const filed = new Date(draft.filedAt).getTime()
    if (filed > facts.now.getTime() + 60_000) return 'refusal.FILED_IN_FUTURE'
    if (filed < new Date(draft.certificateReceivedAt).getTime()) return 'refusal.FILED_BEFORE_CERTIFICATE'
  }
  if (draft.receipt && !filing_) return 'held.filing.receiptAfter'
  return null
}

/** The calls a recorded filing makes, in order: the absence and the certificate, then the filing, then the receipt. */
export interface FilingPlan {
  /** 0 days: the person's answer, kept on the person; no filing. */
  readonly none: { readonly personId: string } | null
  readonly add: { incidentPersonId: string; expectedAbsenceDays: number; certificateReference?: string; certificateReceivedAt?: string } | { incidentPersonId: string; fatal: true } | null
  readonly edit: { expectedAbsenceDays?: number | null; actualAbsenceDays?: number | null; certificateReference?: string | null; certificateReceivedAt?: string } | null
  readonly file: { filedAt: string; protocolNumber: string } | null
  readonly receipt: File | null
}

export function filingPlan(draft: FilingDraft, filing: InailFiling | null): FilingPlan {
  const file = draft.filedAt && draft.protocolNumber.trim() && filing?.status !== 'FILED' ? { filedAt: new Date(draft.filedAt).toISOString(), protocolNumber: draft.protocolNumber.trim() } : null
  if (draft.filingId === 'new' || !filing) {
    // B-W2b-GF2: a fatal accident's report: the person only (the API makes it due 24 hours after the accident).
    if (draft.fatal) return { none: null, add: { incidentPersonId: draft.personId ?? '', fatal: true }, edit: null, file, receipt: draft.receipt }
    if (days(draft.expectedAbsenceDays) === 0) return { none: { personId: draft.personId ?? '' }, add: null, edit: null, file: null, receipt: null }
    return {
      none: null,
      add: {
        incidentPersonId: draft.personId ?? '',
        expectedAbsenceDays: days(draft.expectedAbsenceDays) ?? 0,
        ...(draft.certificateReference.trim() ? { certificateReference: draft.certificateReference.trim() } : {}),
        ...(draft.certificateReceivedAt ? { certificateReceivedAt: new Date(draft.certificateReceivedAt).toISOString() } : {}),
      },
      edit: null,
      file,
      receipt: draft.receipt,
    }
  }
  const edit: { -readonly [K in keyof NonNullable<FilingPlan['edit']>]?: NonNullable<FilingPlan['edit']>[K] } = {}
  const expected = draft.expectedAbsenceDays.trim() ? days(draft.expectedAbsenceDays) : null
  const actual = draft.actualAbsenceDays.trim() ? days(draft.actualAbsenceDays) : null
  if (expected !== filing.expectedAbsenceDays) edit.expectedAbsenceDays = expected
  if (actual !== filing.actualAbsenceDays) edit.actualAbsenceDays = actual
  if (draft.certificateReference.trim() !== (filing.certificateReference ?? '')) edit.certificateReference = draft.certificateReference.trim() || null
  if (draft.certificateReceivedAt && (!filing.certificateReceivedAt || new Date(draft.certificateReceivedAt).getTime() !== new Date(filing.certificateReceivedAt).getTime())) edit.certificateReceivedAt = new Date(draft.certificateReceivedAt).toISOString()
  return { none: null, add: null, edit: filing.status === 'FILED' || Object.keys(edit).length === 0 ? null : edit, file, receipt: draft.receipt }
}

/** Nothing to send. */
export const planEmpty = (plan: FilingPlan): boolean => !plan.none && !plan.add && !plan.edit && !plan.file && !plan.receipt

// ---- the API's refusals in our words ----------------------------------------------------------------------------------------

export interface Problem {
  readonly key: string
  readonly field: string | null
}

const REFUSALS: ReadonlySet<string> = new Set(INCIDENT_REFUSALS)

export function problemOf(error: unknown): Problem {
  if (!isApiError(error)) return { key: 'problem.unavailable', field: null }
  let refusal: string | null = null
  let field: string | null = null
  for (const issue of error.issues) {
    const path = issuePath(issue)
    if (path.startsWith('refusal/') && !refusal) {
      const code = path.slice('refusal/'.length)
      if (REFUSALS.has(code)) refusal = code
    } else if (/^body[./]/.test(path) && !field) {
      field = path.replace(/^body[./]/, '').split(/[./]/)[0] || null
    }
  }
  if (refusal) return { key: `refusal.${refusal}`, field }
  switch (error.kind) {
    case 'invalid':
      return { key: field ? 'problem.field' : 'problem.invalid', field }
    case 'signed_out':
      return { key: 'problem.signedOut', field: null }
    case 'forbidden':
      return { key: 'problem.forbidden', field: null }
    case 'not_found':
      return { key: 'problem.notFound', field: null }
    case 'conflict':
      return { key: 'problem.conflict', field: null }
    case 'rate_limited':
      return { key: 'problem.rateLimited', field: null }
    case 'contract':
      return { key: 'problem.contract', field: null }
    case 'unavailable':
      return { key: error.code === 'network' ? 'problem.noAnswer' : 'problem.unavailable', field: null }
    default:
      return { key: 'problem.internal', field: null }
  }
}

/** A read that failed, in words (a section says it and offers Try again; never drawn as empty). */
export function readProblemOf(error: unknown): string {
  const problem = problemOf(error)
  if (problem.key === 'problem.forbidden' || problem.key === 'problem.signedOut' || problem.key === 'problem.notFound') return problem.key
  return 'problem.read'
}

// ---- live ------------------------------------------------------------------------------------------------------------------

const INCIDENT_EVENTS = new Set(['incident.reported', 'incident.changed', 'incident.seen', 'incident_action.changed', 'inail_filing.changed'])

/** Whether a live change moves this page (the list, the tiles, the banner), and which incident (the record re-reads its own). */
export function incidentOfChange(change: { readonly type: string; readonly fields: Readonly<Record<string, unknown>> }): { moves: boolean; incidentId: string | null } {
  if (!INCIDENT_EVENTS.has(change.type)) return { moves: false, incidentId: null }
  const id = change.fields.incidentId
  return { moves: true, incidentId: typeof id === 'string' ? id : null }
}

// ---- people in words (only what a protected read handed the page) ----------------------------------------------------------

export const personName = (person: Pick<IncidentPerson, 'employee' | 'outsideName' | 'colleague'>, t: (key: string) => string): string =>
  person.employee?.name ?? (person.colleague && person.outsideName === UNNAMED_COLLEAGUE ? t('person.unnamed') : person.outsideName) ?? ''
