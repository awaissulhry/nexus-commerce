import { CAPA_PRIORITIES, CAPA_STATUSES, CAPA_TYPES, SOURCE_TYPES } from '../../../quality/capa/rules'
import { COMPLAINT_CATEGORIES, COMPLAINT_SEVERITIES, COMPLAINT_STATUSES } from '../../../quality/complaints/rules'
import { HOLD_STATUSES, HOLD_SUBJECT_TYPES } from '../../../quality/holds/rules'
import { NCR_STAGES } from '../../../quality/ncr/rules'
import { DEFECT_CLASSES, QUALITY_STAGES } from '../../../quality/defects/rules'
import { PLAN_STAGES, VERSION_STATUSES } from '../../../quality/plans/rules'
import { DEADLINE, listFilters, PAST } from '../spec'

/**
 * N33 — the filter bars of the quality pages. A person here is the one a row names as responsible for the case (its assigned
 * inspector, its owner); never the worker who made the fault, and no bench worker by name.
 */

/** The kinds of the one inspections list. */
export const INSPECTION_KINDS = ['INCOMING', 'INLINE', 'FINAL'] as const
/** A row's result in one set of words: an incoming lot decided as failed is FAILED; a line check red, rejected or failed is FAILED, amber is AMBER. */
export const INSPECTION_STATES = ['OPEN', 'PASSED', 'AMBER', 'FAILED', 'CANCELLED'] as const
/** Beside the office inspectors by name: a worker at the bench (no name in a list), or nobody. */
export const INSPECTOR_WORDS = ['bench', 'none'] as const

/**
 * Inspections: final, incoming and in-line rows in one list. A row answers only what it says: an incoming lot names its supplier and
 * no customer, a final inspection its customer and no supplier; a kind without the asked field has no row. `due` late: before today
 * and not decided (the Overdue tile counts the hour too).
 */
export const INSPECTION_FILTERS = listFilters({
  list: 'quality.inspections',
  fields: [
    { key: 'kind', kind: 'choice', values: INSPECTION_KINDS },
    { key: 'status', kind: 'choice', values: INSPECTION_STATES },
    { key: 'customer', kind: 'choice' },
    { key: 'workOrder', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'supplier', kind: 'choice', needs: ['quality.incoming.view'] },
    { key: 'inspector', kind: 'choice', codes: true },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'decided', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/** What the page's two other grids can answer: the releases taken back, and the material lots on hold. */
export const RELEASE_FIELDS = ['customer', 'workOrder', 'product', 'site'] as const
export const HELD_LOT_FIELDS = ['supplier', 'site'] as const

/**
 * Holds. `customer`: whose goods are held (a hold of a lot or a hide names none). `expected` late: the expected release is before today
 * and the goods are still on hold.
 */
export const HOLD_FILTERS = listFilters({
  list: 'quality.holds',
  fields: [
    { key: 'status', kind: 'choice', values: HOLD_STATUSES },
    { key: 'subject', kind: 'choice', values: HOLD_SUBJECT_TYPES },
    { key: 'customer', kind: 'choice' },
    { key: 'reason', kind: 'choice', codes: true },
    { key: 'owner', kind: 'choice' },
    { key: 'expected', kind: 'day', words: DEADLINE },
    { key: 'placed', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/**
 * Nonconformances, as a list and as a board by stage. `customer`: whose work it is about. `due` is the containment, late: before today
 * and nothing contained yet (the Containment overdue tile counts the hour too, and each action's own time). `owner`: who leads the case.
 */
export const NCR_FILTERS = listFilters({
  list: 'quality.ncr',
  fields: [
    { key: 'stage', kind: 'choice', values: NCR_STAGES },
    { key: 'severity', kind: 'choice', values: DEFECT_CLASSES },
    { key: 'customer', kind: 'choice' },
    { key: 'supplier', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'defect', kind: 'choice' },
    { key: 'owner', kind: 'choice' },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'found', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/**
 * Corrective actions. `source`: what they came from. `due`: the day the CAPA itself is due (its actions have their own days), late: before
 * today and not closed. `owner`: who leads it.
 */
export const CAPA_FILTERS = listFilters({
  list: 'quality.capa',
  fields: [
    { key: 'status', kind: 'choice', values: CAPA_STATUSES },
    { key: 'type', kind: 'choice', values: CAPA_TYPES },
    { key: 'priority', kind: 'choice', values: CAPA_PRIORITIES },
    { key: 'customer', kind: 'choice' },
    { key: 'owner', kind: 'choice' },
    { key: 'source', kind: 'choice', values: SOURCE_TYPES },
    { key: 'due', kind: 'day', words: DEADLINE },
  ],
})

/**
 * Customer complaints. `owner`: who follows it up. `answerDue` late: before today and the customer still waits for the answer (triaged or
 * under investigation), as the row's "overdue" says.
 */
export const COMPLAINT_FILTERS = listFilters({
  list: 'quality.complaints',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'status', kind: 'choice', values: COMPLAINT_STATUSES },
    { key: 'category', kind: 'choice', values: COMPLAINT_CATEGORIES },
    { key: 'severity', kind: 'choice', values: COMPLAINT_SEVERITIES },
    { key: 'owner', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'received', kind: 'day', words: PAST },
    { key: 'answerDue', kind: 'day', words: DEADLINE },
  ],
})

/** Inspection plans. `status`: the plan's own (a version in force: approved; else a draft; else retired). `owner`: who keeps it, or nobody yet. */
export const PLAN_FILTERS = listFilters({
  list: 'quality.plans',
  fields: [
    { key: 'stage', kind: 'choice', values: PLAN_STAGES },
    { key: 'status', kind: 'choice', values: VERSION_STATUSES },
    { key: 'owner', kind: 'choice', codes: true },
  ],
})

/** The defect library, read whole by its page: its bar runs in the browser. `severity`: the class a defect starts with. `stage`: where it applies. */
export const DEFECT_FILTERS = listFilters({
  list: 'quality.defects',
  fields: [
    { key: 'severity', kind: 'choice', values: DEFECT_CLASSES },
    { key: 'stage', kind: 'choice', values: QUALITY_STAGES },
    { key: 'status', kind: 'choice', values: ['active', 'retired'] },
  ],
})
