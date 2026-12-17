import { DIE_CONDITIONS } from '../../../plant/machines/dies'
import { JOB_STATUSES, JOB_TYPES, MACHINE_STATUSES, PRIORITIES, REQUEST_STATUSES } from '../../../plant/rules'
import { CHECK_OUTCOMES } from '../../../plant/statutory/rules'
import { JUDGEMENT_STATES, VISIT_STATUSES, VISIT_TYPES } from '../../../safety/health/rules'
import { INCIDENT_KINDS, INCIDENT_SEVERITIES, INCIDENT_STATUSES } from '../../../safety/incidents/rules'
import { PPE_CATEGORIES, PPE_ISSUE_REASONS, RECEIPT_STATES } from '../../../safety/ppe/rules'
import { DEADLINE, DEADLINE_ALWAYS, listFilters, PAST } from '../spec'

/**
 * N33 — the filter bars of the plant and safety pages. No field is a person: not who reported a breakdown, not the technician of a job,
 * not the injured person, not who a visit is for (Statuto dei Lavoratori art. 4; the Owner's answer W1). Nothing tells one person's health.
 */

const YES_NO = ['yes', 'no'] as const

/** Breakdown calls. `routed` is the team a call went to (a call that went to one technician is found by its machine, never by the person). */
export const BREAKDOWN_FILTERS = listFilters({
  list: 'plant.requests',
  fields: [
    { key: 'machine', kind: 'choice' },
    { key: 'machineType', kind: 'choice' },
    { key: 'status', kind: 'choice', values: REQUEST_STATUSES },
    { key: 'unsafe', kind: 'choice', values: YES_NO },
    { key: 'routed', kind: 'choice' },
    { key: 'site', kind: 'choice' },
    { key: 'opened', kind: 'day', words: PAST },
  ],
})

/** Repair jobs. Late = due before today and not handed back, closed or cancelled (the Overdue tile counts by the hour). No technician (W1). */
export const REPAIR_JOB_FILTERS = listFilters({
  list: 'plant.jobs',
  fields: [
    { key: 'machine', kind: 'choice' },
    { key: 'machineType', kind: 'choice' },
    { key: 'status', kind: 'choice', values: JOB_STATUSES },
    { key: 'priority', kind: 'choice', values: PRIORITIES },
    { key: 'kind', kind: 'choice', values: JOB_TYPES },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'site', kind: 'choice' },
  ],
})

/**
 * Machines. `nextCheck` is the day of the column: the machine's NEXT statutory check, so a machine whose check is overdue is under Late
 * and not under a later one's week; No date = no check planned. `ce`: a CE declaration is on file. The purchase cost is no field.
 */
export const MACHINE_FILTERS = listFilters({
  list: 'plant.machines',
  fields: [
    { key: 'machineType', kind: 'choice' },
    { key: 'status', kind: 'choice', values: MACHINE_STATUSES },
    { key: 'workCentre', kind: 'choice' },
    { key: 'line', kind: 'choice' },
    { key: 'nextCheck', kind: 'day', words: DEADLINE },
    { key: 'ce', kind: 'choice', values: YES_NO },
    { key: 'site', kind: 'choice' },
  ],
})

/** Plans of the statutory checks. Late = the next due day is before today and the plan is in force (an ended plan is never late). */
export const CHECK_PLAN_FILTERS = listFilters({
  list: 'plant.preventive',
  fields: [
    { key: 'machine', kind: 'choice' },
    { key: 'check', kind: 'choice' },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'body', kind: 'choice' },
    { key: 'site', kind: 'choice' },
  ],
})

/** Check register. `reportMissing` as the tile counts it: a result in force with no report of its own or of a result it corrects. No inspector's name. */
export const CHECK_RESULT_FILTERS = listFilters({
  list: 'plant.preventive.register',
  fields: [
    { key: 'machine', kind: 'choice' },
    { key: 'check', kind: 'choice' },
    { key: 'outcome', kind: 'choice', values: CHECK_OUTCOMES },
    { key: 'reportMissing', kind: 'choice', values: YES_NO },
    { key: 'date', kind: 'day', words: PAST },
    { key: 'body', kind: 'choice' },
    { key: 'site', kind: 'choice' },
  ],
})

/** The checks on the calendar, filtered in the page (it reads its days whole). The body by its name: a row of the calendar carries no more. */
export const CHECK_CALENDAR_FILTERS = listFilters({
  list: 'plant.preventive.calendar',
  fields: [
    { key: 'machine', kind: 'choice' },
    { key: 'check', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: ['DUE', 'PROJECTED', 'DONE'] },
    { key: 'state', kind: 'choice', values: ['OVERDUE', 'DUE_SOON', 'PLANNED', 'DONE'] },
    { key: 'body', kind: 'choice', codes: true },
    { key: 'site', kind: 'choice' },
  ],
})

/**
 * Incidents (anonymised, GDPR art. 9). Only what every reader of the list sees in its columns: never a person, an injury, an absence, and
 * no INAIL filing (its tile stays a saved row of the list). UNKNOWN: the severity nobody has assessed yet.
 */
export const INCIDENT_FILTERS = listFilters({
  list: 'plant.incidents',
  fields: [
    { key: 'kind', kind: 'choice', values: INCIDENT_KINDS },
    { key: 'severity', kind: 'choice', values: [...INCIDENT_SEVERITIES, 'UNKNOWN'] },
    { key: 'status', kind: 'choice', values: INCIDENT_STATUSES },
    { key: 'machine', kind: 'choice' },
    { key: 'date', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/**
 * Health visits to book. The list is a RECORDED read (who looked): its term goes in the body of the POST. No person, no role (a role of one
 * person names them), no absence. `due` = the day a visit counts from: the booked day, else the day it is due. Late = before today and open.
 */
export const HEALTH_VISIT_FILTERS = listFilters({
  list: 'plant.health.visits',
  fields: [
    { key: 'status', kind: 'choice', values: VISIT_STATUSES },
    { key: 'type', kind: 'choice', values: VISIT_TYPES },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'site', kind: 'choice' },
  ],
})

/**
 * Fitness judgements, anonymised until Show. Only the two facts its rows say: never the outcome or a task limit (a person's health), and no
 * site (the rows do not say theirs; a site of one person would name them). Late = expired and still the person's judgement in force.
 */
export const JUDGEMENT_FILTERS = listFilters({
  list: 'plant.health.judgements',
  fields: [
    { key: 'state', kind: 'choice', values: JUDGEMENT_STATES },
    { key: 'expiry', kind: 'day', words: DEADLINE },
  ],
})

/**
 * Protection: who misses what. `item` follows the rows on screen: missing it, past its life, or (everyone) in their kit. `date` = the last
 * item handed to the person. A person is a row here, found by the search; never a field.
 */
export const PPE_GAP_FILTERS = listFilters({
  list: 'plant.ppe.gaps',
  fields: [
    { key: 'role', kind: 'choice' },
    { key: 'ppe', kind: 'choice' },
    { key: 'date', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/** Protection handed over, one row per line. `signed` = what the row says: the line voided, else how its receipt was signed. */
export const PPE_ISSUE_FILTERS = listFilters({
  list: 'plant.ppe.issues',
  fields: [
    { key: 'signed', kind: 'choice', values: RECEIPT_STATES },
    { key: 'ppe', kind: 'choice' },
    { key: 'reason', kind: 'choice', values: PPE_ISSUE_REASONS },
    { key: 'date', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/** Protection kits: one row per role. */
export const PPE_KIT_FILTERS = listFilters({
  list: 'plant.ppe.kits',
  fields: [
    { key: 'role', kind: 'choice' },
    { key: 'ppe', kind: 'choice' },
    { key: 'site', kind: 'choice' },
  ],
})

/** The protection catalogue. `inKit` = an active role's kit names the item. */
export const PPE_ITEM_FILTERS = listFilters({
  list: 'plant.ppe.items',
  fields: [
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'ARCHIVED'] },
    { key: 'category', kind: 'choice', values: PPE_CATEGORIES },
    { key: 'supplier', kind: 'choice' },
    { key: 'inKit', kind: 'choice', values: YES_NO },
  ],
})

/** Clicking dies. A size also finds the dies that cut every size; the product behind the brand wall. */
export const DIE_FILTERS = listFilters({
  list: 'plant.machines.dies',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'size', kind: 'choice', codes: true },
    { key: 'condition', kind: 'choice', values: DIE_CONDITIONS },
    { key: 'rack', kind: 'choice', codes: true },
    { key: 'site', kind: 'choice' },
  ],
})
