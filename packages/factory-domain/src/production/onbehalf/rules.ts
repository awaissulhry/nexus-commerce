import { said } from '../../core/errors'
import { UNDO_WINDOW_MS, undoDelay, type ScanFact, type ScanRefusal, type Viewer } from '../scans/rules'
import type { ScanSubject } from '../settings/monitoring'

/**
 * Scan on behalf and several bundles at once (B-W2b-47; MES-099, MES-100; design floor.supervisor "Scan on behalf",
 * floor.operation "Several bundles at once"). Pure rules; apps/factory-api modules/production/onbehalf applies them.
 *
 * On behalf: the team leader, signed in on their own tablet, picks the station (and the person where the site names
 * workers), scans the bundle, gives the counts and a reason tile. The REPORT names the person (or the station), and the
 * team leader as who entered it (createdById); its `reason` starts with ON_BEHALF_MARK, so every reader of the row can say
 * "entered by the team leader". It goes through the same rules as any report (the checks before it counts, the steps of
 * the operation, a hold): nothing is lifted by being entered by a team leader; a held check needs another team leader's
 * override (four eyes). A person is named only once they acknowledged the notice in force (Statuto art. 4 c.3).
 *
 * Several at once: each bundle is its own REPORT, judged on its own; a refused one stays out and never stops the others.
 * A stack starts no timing: the one-bundle-at-a-time rule of timed work stands (MES-093 stays Later), and a REPORT needs no
 * START (Owner answer F3).
 */

export const ON_BEHALF_REASON_CODES = ['BADGE_MISSING', 'TABLET_DOWN', 'CALLED_AWAY', 'FORGOT_TO_SCAN', 'OTHER'] as const
export type OnBehalfReasonCode = (typeof ON_BEHALF_REASON_CODES)[number]

export interface OnBehalfReason {
  readonly code: OnBehalfReasonCode
  readonly label: { readonly it: string; readonly en: string }
  readonly needsNote: boolean
}

/** The reason tiles, fixed for now: the reason lists have no list for them (a schema need of the step's notes). */
export const ON_BEHALF_REASONS: readonly OnBehalfReason[] = Object.freeze([
  { code: 'BADGE_MISSING', label: { it: 'Senza badge', en: 'No badge with them' }, needsNote: false },
  { code: 'TABLET_DOWN', label: { it: 'Tablet fuori uso', en: 'The tablet was not working' }, needsNote: false },
  { code: 'CALLED_AWAY', label: { it: 'Chiamato altrove', en: 'Called away before scanning' }, needsNote: false },
  { code: 'FORGOT_TO_SCAN', label: { it: 'Dimenticato di scansionare', en: 'Forgot to scan' }, needsNote: false },
  { code: 'OTHER', label: { it: 'Altro (scrivi perché)', en: 'Other (say why)' }, needsNote: true },
])

/** How the scan's `reason` starts: the mark on the record. */
export const ON_BEHALF_MARK = 'Entered by the team leader'

/** The scan's `reason`: the mark, the tile's English words, and the note when there is one. */
export function onBehalfReasonText(code: OnBehalfReasonCode, note: string | null): string {
  const tile = ON_BEHALF_REASONS.find((reason) => reason.code === code)!
  return `${ON_BEHALF_MARK}: ${tile.label.en}${note ? ` (${note})` : ''}`
}

export const isOnBehalfEntry = (reason: string | null): boolean => reason?.startsWith(`${ON_BEHALF_MARK}:`) ?? false

export interface OnBehalfFacts {
  readonly scanSubject: ScanSubject
  /** The team leader signed in. */
  readonly leadId: string
  /** The person picked; none where the site records the station. */
  readonly workerId: string | null
  /** The person is an ACTIVE worker of the device's site. */
  readonly personHere: boolean
  /** The person acknowledged the notice in force. */
  readonly acknowledged: boolean
  /** The station picked is an ACTIVE station of the device's site. */
  readonly stationHere: boolean
  readonly reasonCode: OnBehalfReasonCode
  readonly note: string | null
}

const refused = (code: ScanRefusal['code'], message: string, fix: string, final = true): ScanRefusal => ({ code, message, fix, final })

/** Who the entry names (the person where the site names workers, nobody where it records the station), or why not. */
function personRefusal(facts: Pick<OnBehalfFacts, 'scanSubject' | 'workerId' | 'personHere' | 'acknowledged'> & { readonly leadId: string | null }): ScanRefusal | null {
  if (facts.scanSubject === 'STATION') return facts.workerId !== null ? refused('BEHALF_NAMES_NOBODY', 'This site records the station, not the person.', 'Leave the person out.') : null
  if (facts.workerId === null) return refused('BEHALF_PERSON_NEEDED', 'This site names the person on every report.', 'Pick the person who did the work.')
  if (facts.workerId === facts.leadId) return refused('BEHALF_SELF', 'Your own work is your own scan, not an entry on behalf.', 'Scan the bundle on the operation screen.')
  if (!facts.personHere) return refused('BEHALF_PERSON_UNKNOWN', 'This person is not an active worker of this site.', 'Pick a worker of this site.')
  if (!facts.acknowledged) {
    return refused('BEHALF_NO_NOTICE', 'No record names this person before they acknowledge the information notice in force (L. 300/1970 art. 4 c.3; GDPR art. 13).', 'They read and acknowledge the notice on a tablet; then send it again.', false)
  }
  return null
}

/** Why this report cannot be entered on behalf, or null. Words never name the person. */
export function onBehalfRefusal(facts: OnBehalfFacts): ScanRefusal | null {
  if (!facts.stationHere) return refused('BEHALF_STATION_UNKNOWN', 'This is not an active station of this site.', 'Pick a station of this site.')
  const person = personRefusal(facts)
  if (person) return person
  const tile = ON_BEHALF_REASONS.find((reason) => reason.code === facts.reasonCode)
  if (tile?.needsNote && !facts.note) return refused('BEHALF_NOTE_MISSING', 'With "Other" say why in a few words.', 'Write why, then send it again.')
  return null
}

// ---- S5 N25: Done for and Start for a person, with no scan (phone, tablet and office) ---------------------------------------------

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25 "Done for" / "Start for"): the team leader (or the office) records that a
 * person finished a basket at its step (a REPORT on behalf, as above) or STARTED it (a START on behalf, POST /production/on-behalf/start:
 * the twin of the report — the same reason tiles, the same person rules and notice check, the leader as who entered it). The station
 * is the one picked, else the device's own (a tablet's); a phone has none: a site that names workers records the work with no station
 * (its phones' own scans do the same), a site that records stations needs one.
 *   HERE     the station named is an ACTIVE station of the site
 *   UNKNOWN  a station was named that is not
 *   NONE     no station at all (none picked, none on the device)
 */
export type HandStation = 'HERE' | 'UNKNOWN' | 'NONE'

export interface HandActFacts extends Omit<OnBehalfFacts, 'stationHere' | 'leadId'> {
  /** Who enters it: the team leader signed in; in the office the person's own worker at the site, if they have one (their own work is their own scan). */
  readonly leadId: string | null
  readonly station: HandStation
}

/** Why this Done for / Start for cannot be entered, or null (see above). Words never name the person. */
export function handActRefusal(facts: HandActFacts): ScanRefusal | null {
  if (facts.station === 'UNKNOWN' || (facts.station === 'NONE' && facts.scanSubject === 'STATION')) return refused('BEHALF_STATION_UNKNOWN', 'This is not an active station of this site.', 'Pick a station of this site.')
  const person = personRefusal(facts)
  if (person) return person
  const tile = ON_BEHALF_REASONS.find((reason) => reason.code === facts.reasonCode)
  if (tile?.needsNote && !facts.note) return refused('BEHALF_NOTE_MISSING', 'With "Other" say why in a few words.', 'Write why, then send it again.')
  return null
}

/** How an office entry's `reason` starts (never the team leader's mark: the record says who entered it). */
export const OFFICE_HAND_MARK = 'Entered in the office'

/** The `reason` of a Done for or a Start for: who entered it (the mark), the tile's English words, the note when there is one. */
export function handReasonText(by: EnteredBy, code: OnBehalfReasonCode, note: string | null): string {
  const lead = onBehalfReasonText(code, note)
  return by === 'LEAD' ? lead : `${OFFICE_HAND_MARK}${lead.slice(ON_BEHALF_MARK.length)}`
}

/** A row a hand entry wrote (its `reason` starts with the team leader's mark, or the office's). */
export const isHandEntry = (reason: string | null): boolean => isOnBehalfEntry(reason) || (reason?.startsWith(`${OFFICE_HAND_MARK}:`) ?? false)

/** The words of the row that closes a Start for taken back (S5 N25: every act has its one Undo). */
export const START_UNDONE_REASON = 'Started for them by mistake: undone right after.'

/** The words of the history's row when a Done for is taken back (the scans' undo). */
export const DONE_UNDONE_REASON = 'Done for them by mistake: undone right after.'

export interface StartForUndoFacts {
  /** The row to undo (its START), or null. */
  readonly target: (Pick<ScanFact, 'id' | 'deviceId' | 'deviceTime' | 'serverTime'> & { readonly kind: string; readonly reason: string | null; readonly createdById: string | null }) | null
  /** The newest row of the basket at the step. */
  readonly latestId: string | null
  /** Who undoes it, and their device (null: the office). */
  readonly actorId: string
  readonly deviceId: string | null
  readonly deviceTime: Date | null
  readonly now: Date
}

/**
 * S5 N25 — why this Undo of a Start for is refused, or null: the one who entered it, on the same device (the office: none), inside the
 * Undo time of a report (UNDO_WINDOW_MS), and before anything else was recorded on the basket at the step. The basket then waits
 * again (a HAND_BACK closes the stretch: the timing rows are kept, never removed).
 */
export function startForUndoRefusal(facts: StartForUndoFacts): ScanRefusal | null {
  const { target } = facts
  if (!target || target.kind !== 'START' || !isHandEntry(target.reason)) return refused('UNKNOWN_SCAN', 'The start it names is not on record.', 'Discard it.')
  if (target.createdById !== facts.actorId || target.deviceId !== facts.deviceId) return refused('NOT_YOURS', 'This start was entered by another person or on another tablet.', 'Ask who entered it.')
  if (facts.latestId !== target.id) return refused('NOT_LAST', 'Something was recorded on this basket after it.', 'Open the basket.')
  if (undoDelay(target, facts.deviceTime, facts.now) > UNDO_WINDOW_MS) return refused('UNDO_TOO_LATE', `More than ${UNDO_WINDOW_MS / 60_000} minutes passed since the start: it is undone only right after it.`, 'Give the basket to another person, or let them hand it back.')
  return null
}

// ---- owb-fl-lm16: the office counts at a chain's cell on someone's behalf ----------------------------------------------------------

/**
 * owb-fl-lm16 (S5; LF look/S5.md row 30; P/lines.js chainSelBar "Tap a cell to count pieces at a step."; lead 88's yes of 2026-11-29):
 * the office person who holds production.scan.behalf at the chain's site counts a bundle (or every bundle left) of a lot at a step
 * for the person who did it (where the site names workers) or the chain's station (where it records the station). The REPORT is
 * today's (apps/factory-api modules/production/scans reportScan, sent by the office): it names that person or station, the office
 * person as who entered it (createdById where it names a worker; the audit row's actor always), and its `reason` is the office's
 * one reason below (no tile to pick: the office counts what a step has done). Nothing else is lifted: the floor's checks, holds and
 * the one-report-per-bundle-and-step rule stand.
 */
export const OFFICE_CHAIN_REASON = Object.freeze({
  /** The events' and the audit row's reason code (production.scan_entered_on_behalf keeps its codes). */
  code: 'OTHER' as const satisfies OnBehalfReasonCode,
  label: Object.freeze({ it: 'Inserito in ufficio: contato sulla catena', en: 'Entered in the office: counted on the chain' }),
})

/** The scan's `reason` of an office count on a chain (the English words, as every entry on behalf keeps them). */
export const officeChainReasonText = (): string => said(OFFICE_CHAIN_REASON.label.en, OFFICE_CHAIN_REASON.label.it)

/**
 * S5 N25: a Done for entered by hand in the office (the office's mark), never a chain's count: the count has its own way back
 * (apps/factory-api chains/take-back.ts).
 */
export const isOfficeDoneFor = (reason: string | null): boolean => (reason?.startsWith(`${OFFICE_HAND_MARK}:`) ?? false) && !reason!.startsWith(officeChainReasonText())

/** Who entered a report for the person it names, the record's mark wherever it shows (the labour record, the worker's My day). */
export type EnteredBy = 'LEAD' | 'OFFICE'

/**
 * owb-fl-lm16: who entered this REPORT for its person, read from the record itself. 'OFFICE': no device sent it and no subcontract
 * receipt line brought it — only the office's count on a chain writes such a report (apps/factory-api scans reportFromOffice: the
 * office's sender), so its sender says it, never its words. 'LEAD': the team leader entered it on a tablet (B-W2b-47: the mark its
 * reason starts with). null: the person's own scan (and anything not a REPORT).
 */
export function enteredByOf(report: { readonly kind: string; readonly reason: string | null; readonly deviceId: string | null; readonly subcontractReceiptLineId: string | null }): EnteredBy | null {
  if (report.kind !== 'REPORT') return null
  if (report.deviceId === null && report.subcontractReceiptLineId === null) return 'OFFICE'
  return isOnBehalfEntry(report.reason) ? 'LEAD' : null
}

export interface OfficeChainFacts {
  readonly scanSubject: ScanSubject
  /** The office person's own worker at the site (a worker whose office account they are), if any: their own work is their own scan. */
  readonly selfWorkerId: string | null
  /** The person picked (where the site names workers). */
  readonly workerId: string | null
  /** The person is an ACTIVE worker of the chain's site. */
  readonly personHere: boolean
  /** The person acknowledged the notice in force. */
  readonly acknowledged: boolean
  /** The station picked (where the site records the station). */
  readonly stationId: string | null
  /** The station picked is an ACTIVE station of the chain. */
  readonly stationHere: boolean
}

/** Why the office cannot count this for that person or station, or null (owb-fl-lm16). Words never name the person. */
export function officeChainRefusal(facts: OfficeChainFacts): ScanRefusal | null {
  const station = facts.scanSubject === 'STATION' ? facts.stationId === null || !facts.stationHere : facts.stationId !== null && !facts.stationHere
  if (station) return refused('BEHALF_STATION_UNKNOWN', 'This is not an active station of this chain.', 'Pick a station of this chain.')
  return personRefusal({ ...facts, leadId: facts.selfWorkerId })
}

/**
 * The viewer the undo rules judge a report by: the team leader who may take back an entry on behalf stands in for its
 * person or station (the database's UNDO names them anyway); anyone else stays themself. The rules' other checks stand:
 * the same tablet, the last scan on it, the window, the next operation.
 */
export function undoViewer(viewer: Viewer, target: { readonly reason: string | null; readonly workerId: string | null; readonly stationId: string | null }, mayEnterOnBehalf: boolean): Viewer {
  return mayEnterOnBehalf && isOnBehalfEntry(target.reason) ? { ...viewer, workerId: target.workerId, stationId: target.stationId } : viewer
}

// ---- several bundles at once -----------------------------------------------------------------------------------------------------------

export const SEVERAL_LIMITS = Object.freeze({ maxBundles: 20 })

export interface SeveralTotals {
  readonly finished: number
  readonly refused: number
  readonly good: number
  readonly scrap: number
  readonly rework: number
}

/** The receipt of one Finish over a stack: "3 bundles finished · 60 good · 1 refused". */
export function severalWords(totals: SeveralTotals): string {
  const finished = `${totals.finished} ${totals.finished === 1 ? 'bundle' : 'bundles'} finished · ${totals.good} good`
  const defects = [totals.scrap > 0 ? `${totals.scrap} scrap` : null, totals.rework > 0 ? `${totals.rework} rework` : null].filter((part) => part !== null)
  return [finished, ...defects, ...(totals.refused > 0 ? [`${totals.refused} refused`] : [])].join(' · ')
}
