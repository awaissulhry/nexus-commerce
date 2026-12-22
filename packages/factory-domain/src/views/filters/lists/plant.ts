import { DIE_CONDITIONS } from '../../../plant/machines/dies'
import { JOB_STATUSES, JOB_TYPES, MACHINE_STATUSES, PRIORITIES, REQUEST_STATUSES } from '../../../plant/rules'
import { CHECK_OUTCOMES } from '../../../plant/statutory/rules'
import { JUDGEMENT_STATES, VISIT_STATUSES, VISIT_TYPES } from '../../../safety/health/rules'
import { ITEM_STATES, KNOWN_CALENDAR_KINDS } from '../../../safety/calendar/rules'
import { CHEMICAL_STATUSES, CHEMICAL_USES, GHS_PICTOGRAMS } from '../../../safety/chemicals/rules'
import { INCIDENT_KINDS, INCIDENT_SEVERITIES, INCIDENT_STATUSES } from '../../../safety/incidents/rules'
import { SAFETY_ROLES } from '../../../safety/organisation/rules'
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

/** Risk assessments (DVR), one per site or production unit. A row can be in force AND have a newer version waiting; NONE = nothing signed yet. Late = the review's day is past. */
export const RISK_ASSESSMENT_FILTERS = listFilters({
  list: 'plant.risk.assessments',
  fields: [
    { key: 'state', kind: 'choice', values: ['IN_FORCE', 'AWAITING_SIGNATURES', 'NONE'] },
    { key: 'review', kind: 'day', words: DEADLINE },
    { key: 'site', kind: 'choice' },
  ],
})

/**
 * Improvement plan. The states and the sources are written out: safety/risk/rules reaches node:crypto, which no browser takes (a test
 * holds them equal). Late = due before today and still planned or in progress. Its owner is a person: no field ("Mine" stays).
 */
export const RISK_MEASURE_FILTERS = listFilters({
  list: 'plant.risk.measures',
  fields: [
    { key: 'status', kind: 'choice', values: ['PLANNED', 'IN_PROGRESS', 'DONE', 'VERIFIED', 'CANCELLED'] },
    { key: 'source', kind: 'choice', values: ['DVR', 'INCIDENT', 'INSPECTION', 'MEETING', 'OTHER'] },
    { key: 'role', kind: 'choice' },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'site', kind: 'choice' },
  ],
})

/** Role sheets. `missing` = what a sheet does not have yet: a protection kit, a training set. */
export const ROLE_SHEET_FILTERS = listFilters({
  list: 'plant.risk.roles',
  fields: [
    { key: 'missing', kind: 'choice', values: ['KIT', 'TRAINING'] },
    { key: 'changed', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/**
 * The chemical register. `hazard` = the pictograms on the product; `sheet` = its current safety data sheets (none, none in the company's
 * language, on file); `revised` = the day a current sheet was revised (no sheet has an expiry day here: the law names none).
 */
export const CHEMICAL_FILTERS = listFilters({
  list: 'plant.chemicals',
  fields: [
    { key: 'status', kind: 'choice', values: CHEMICAL_STATUSES },
    { key: 'use', kind: 'choice', values: CHEMICAL_USES },
    { key: 'hazard', kind: 'choice', values: GHS_PICTOGRAMS },
    { key: 'sheet', kind: 'choice', values: ['MISSING', 'OTHER_LANGUAGE', 'OK'] },
    { key: 'revised', kind: 'day', words: PAST },
    { key: 'cabinet', kind: 'choice', codes: true },
    { key: 'place', kind: 'choice', codes: true },
    { key: 'site', kind: 'choice' },
  ],
})

/** The library of the current safety data sheets, one row per product and language. */
export const DATA_SHEET_FILTERS = listFilters({
  list: 'plant.chemicals.sds',
  fields: [
    { key: 'language', kind: 'choice', codes: true },
    { key: 'revised', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/** The safety calendar, its month and its list. Late = before today and still to do. A deadline of the whole company has no site. No owner: that is a person. */
export const SAFETY_CALENDAR_FILTERS = listFilters({
  list: 'plant.calendar',
  fields: [
    { key: 'kind', kind: 'choice', values: KNOWN_CALENDAR_KINDS },
    { key: 'state', kind: 'choice', values: ITEM_STATES },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'site', kind: 'choice' },
  ],
})

/** The safety organisation: who holds each role. `until` = the last day of the term, none = open-ended. */
export const SAFETY_ORGANISATION_FILTERS = listFilters({
  list: 'plant.calendar.organisation',
  fields: [
    { key: 'role', kind: 'choice', values: SAFETY_ROLES },
    { key: 'status', kind: 'choice', values: ['IN_FORCE', 'LATER', 'ENDED'] },
    { key: 'until', kind: 'day', words: ['today', 'this-week', 'next-week', 'next-30-days', 'none'] },
    { key: 'site', kind: 'choice' },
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
