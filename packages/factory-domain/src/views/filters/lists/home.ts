import { OTIF_OUTCOMES } from '../../../insights/kpis/otif'
import { ITEM_KINDS } from '../../../product/materials/rules'
import { PRODUCT_TYPES } from '../../../product/styles/rules'
import { SALES_ORDER_PRIORITY_LEVELS } from '../../../sales/orders-depth/rules'
import { ALERT_SEVERITIES, RULE_KINDS } from '../../../alerts/kinds'
import { ALERT_STATES, type AlertTile } from '../../../alerts/rules'
import { APPROVAL_TASK_STATUSES } from '../../../approvals/rules'
import { WORK_STATES, type QueueView } from '../../../mail-depth/rules'
import { NOTIFICATION_CATEGORIES, NOTIFICATION_STATES } from '../../../notifications/rules'
import { REMINDER_STATES } from '../../../reminders/rules'
import { TASK_STATUSES } from '../../../tasks/rules'
import { DEADLINE, listFilters, PAST } from '../spec'

/** N33 — the filter bars of the home pages. */

/**
 * My tasks. `assignee`, `createdBy`: whose the task is and who made it, among the tasks this person sees anyway (mine, or made by me); no
 * figure about anyone. `due` late: before today and still open. `recordType` NONE: a task of its own. No status asked: the open ones.
 */
export const TASK_FILTERS = listFilters({
  list: 'home.tasks',
  fields: [
    { key: 'assignee', kind: 'choice' },
    { key: 'createdBy', kind: 'choice' },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'status', kind: 'choice', values: TASK_STATUSES },
    { key: 'recordType', kind: 'choice', codes: true },
    { key: 'customer', kind: 'choice' },
  ],
})

/** My reminders. `when`: the day it comes back, or came back (none: when its record changes). */
export const REMINDER_FILTERS = listFilters({
  list: 'home.tasks.reminders',
  fields: [
    { key: 'state', kind: 'choice', values: REMINDER_STATES },
    { key: 'recordType', kind: 'choice', codes: true },
    { key: 'when', kind: 'day', words: [...new Set([...DEADLINE, ...PAST])].filter((word) => word !== 'late') },
  ],
})

/**
 * The approvals of one person: four sources in one list, read whole by the page. `askedBy`: who asked (a customer's request: the customer).
 * `due` late: before today and still waiting (the tile "Overdue" reads the hour too). By amount and by customer: not offered (approved plan).
 */
export const APPROVAL_FILTERS = listFilters({
  list: 'home.approvals',
  fields: [
    { key: 'kind', kind: 'choice', codes: true },
    { key: 'state', kind: 'choice', values: APPROVAL_TASK_STATUSES },
    { key: 'askedBy', kind: 'choice', codes: true /* a person, a customer, or WORKER: any floor worker */ },
    { key: 'since', kind: 'day', words: PAST },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'company', kind: 'choice' },
  ],
})

/**
 * The alerts. `state` as the list says it: an open or acknowledged alert put off until later is SNOOZED (the list opens without those).
 * `assignee`: whose the alert is now, NONE nobody yet; no figure about anyone.
 */
export const ALERT_FILTERS = listFilters({
  list: 'home.alerts',
  fields: [
    { key: 'severity', kind: 'choice', values: ALERT_SEVERITIES },
    { key: 'kind', kind: 'choice', values: RULE_KINDS },
    { key: 'rule', kind: 'choice' },
    { key: 'state', kind: 'choice', values: [...ALERT_STATES, 'SNOOZED'] },
    { key: 'assignee', kind: 'choice', none: true },
    { key: 'raised', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/** What a tile of the alerts says itself: never asked in the bar at the same time, and not under its own number. */
export const ALERT_TILE_SAYS: Readonly<Record<AlertTile, readonly string[]>> = Object.freeze({
  OPEN_FOR_ME: ['state', 'assignee'],
  CRITICAL: ['state', 'severity'],
  UNASSIGNED: ['state', 'assignee'],
  ACKNOWLEDGED: ['state'],
  RESOLVED_TODAY: ['state'],
})

/** My notifications (a person's own only). `state`: to look at, put off, done. */
export const NOTIFICATION_FILTERS = listFilters({
  list: 'home.notifications',
  fields: [
    { key: 'kind', kind: 'choice', values: NOTIFICATION_CATEGORIES },
    { key: 'state', kind: 'choice', values: NOTIFICATION_STATES },
    { key: 'unread', kind: 'choice', values: ['yes', 'no'] },
    { key: 'recordType', kind: 'choice', codes: true },
    { key: 'when', kind: 'day', words: PAST },
  ],
})

/** A team inbox's mail. `assignee`: who answers the mail (a member of the inbox; NONE: nobody yet). `followUp`: a follow-up waits for the sender. */
export const TEAM_INBOX_FILTERS = listFilters({
  list: 'home.mail.team-inbox',
  fields: [
    { key: 'assignee', kind: 'choice', none: true },
    { key: 'state', kind: 'choice', values: WORK_STATES },
    { key: 'followUp', kind: 'choice', values: ['yes', 'no'] },
    { key: 'received', kind: 'day', words: PAST },
  ],
})

/** What a view of the team inbox says itself (its number is counted without it); a state is always the view's. */
export const TEAM_INBOX_VIEW_SAYS: Readonly<Partial<Record<QueueView, 'assignee' | 'followUp'>>> = Object.freeze({ MINE: 'assignee', UNASSIGNED: 'assignee', FOLLOW_UP: 'followUp' })

/**
 * The records behind a KPI (Home › KPIs › Records): one bar per drill, of the terms its contract names. The figures above the rows are of
 * the rows the bar leaves (the drill is read again under it). Wip `waited`: whole days since the last report; `released`: the day it went to the floor.
 */
export const OTIF_RECORD_FILTERS = listFilters({
  list: 'home.kpis.otif',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'site', kind: 'choice' },
    { key: 'season', kind: 'choice' },
    { key: 'priority', kind: 'choice', values: SALES_ORDER_PRIORITY_LEVELS },
    { key: 'outcome', kind: 'choice', values: OTIF_OUTCOMES },
  ],
})
export const LEAD_RECORD_FILTERS = listFilters({
  list: 'home.kpis.lead-times',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'season', kind: 'choice' },
    { key: 'priority', kind: 'choice', values: SALES_ORDER_PRIORITY_LEVELS },
    { key: 'family', kind: 'choice', values: PRODUCT_TYPES },
  ],
})
export const WIP_RECORD_FILTERS = listFilters({
  list: 'home.kpis.wip',
  fields: [
    { key: 'site', kind: 'choice' },
    { key: 'line', kind: 'choice', none: true },
    { key: 'released', kind: 'day', words: PAST },
    { key: 'waited', kind: 'number' },
  ],
})
export const LEATHER_RECORD_FILTERS = listFilters({
  list: 'home.kpis.leather-yield',
  fields: [
    { key: 'site', kind: 'choice' },
    { key: 'grade', kind: 'choice', codes: true },
    { key: 'supplier', kind: 'choice' },
    { key: 'lot', kind: 'choice' },
    { key: 'product', kind: 'choice' },
  ],
})
export const MARGIN_RECORD_FILTERS = listFilters({
  list: 'home.kpis.margin',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'season', kind: 'choice' },
  ],
})
export const SUPPLY_RECORD_FILTERS = listFilters({
  list: 'home.kpis.supply',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'category', kind: 'choice', values: ITEM_KINDS },
    { key: 'site', kind: 'choice' },
  ],
})
