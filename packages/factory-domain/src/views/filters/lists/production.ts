import { WAITING_ON } from '../../../production-brand/waiting'
import { CUSTOMER_URGENCY_STATES } from '../../../production-brand/urgency-state'
import { BUNDLE_PLACES, STUCK_PLACES } from '../../../production/bundles/where'
import { CALL_KINDS, CALL_STATUSES } from '../../../production/calls/rules'
import { CUT_ORDER_KINDS } from '../../../production/cutorders/rules'
import { BASKET_TRACK_ACTS } from '../../../production/history/track'
import { EDIT_KINDS, INBOX_KINDS, LINE_DAY_STATES } from '../../../production/labour/rules'
import { REPLACEMENT_STATUSES } from '../../../production/scrap/rules'
import { WORK_ORDER_STATUSES } from '../../../production/work-orders/machine'
import { DEADLINE, listFilters, PAST } from '../spec'

/**
 * N33 — the filter bars of Production. A department, a team's line and a place are places in the factory, never a person: no list
 * of hours, pay or speed filters by person (Owner rule W1), and a work order's supervisor is only ever "Mine" (its tile). Who had
 * what (S5 N26, the last one here) is a list of hand acts: it alone filters by a person, where the site names its workers.
 */

export const WORK_ORDER_FILTERS = listFilters({
  list: 'production.work-orders',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'status', kind: 'choice', values: WORK_ORDER_STATUSES },
    { key: 'department', kind: 'choice' },
    { key: 'line', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'waitingOn', kind: 'choice', values: WAITING_ON },
    { key: 'risk', kind: 'choice', values: ['LATE', 'AT_RISK', 'BLOCKED', 'ON_TRACK'] },
    { key: 'blockedBy', kind: 'choice', values: ['HOLD', 'CUSTOMER', 'MATERIAL'] },
    { key: 'urgency', kind: 'choice', values: CUSTOMER_URGENCY_STATES },
    { key: 'rush', kind: 'choice', values: ['true'] },
  ],
})

/**
 * Cutting: the cut orders and the work orders' leather cuts stand in one list, so a state is one word for both: Waiting (a cut order
 * planned or released), Cutting, Cut (a cut order reconciled too), On hold (only a work order is held), Cancelled (only a cut order is).
 */
export const CUTTING_STATES = ['WAITING', 'CUTTING', 'CUT', 'HELD', 'CANCELLED'] as const
export type CuttingState = (typeof CUTTING_STATES)[number]

/** Cutting. No "who cut" (the list shows tables, hides and lots only). */
export const CUTTING_FILTERS = listFilters({
  list: 'production.cutting',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'state', kind: 'choice', values: CUTTING_STATES },
    { key: 'kind', kind: 'choice', values: CUT_ORDER_KINDS },
    { key: 'material', kind: 'choice' },
    { key: 'lot', kind: 'choice' },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'date', kind: 'day', words: PAST },
  ],
})

/**
 * Bundles. The place and "no scan past the limit" are worked out (production/bundles/where), never stored. No status beside them: a
 * void bundle's place is Void, every other place is an active one's.
 */
export const BUNDLE_FILTERS = listFilters({
  list: 'production.bundles',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'place', kind: 'choice', values: BUNDLE_PLACES },
    { key: 'product', kind: 'choice' },
    { key: 'colour', kind: 'choice', codes: true },
    { key: 'size', kind: 'choice', codes: true },
    { key: 'stuck', kind: 'choice', values: ['true'] },
  ],
})

/** Floor now › Stuck bundles: its fields are Bundles' own (one where on the server). The page picks the customer itself, for all its parts. */
export const STUCK_FILTERS = listFilters({
  list: 'production.stuck',
  fields: [
    { key: 'order', kind: 'choice' },
    { key: 'place', kind: 'choice', values: STUCK_PLACES },
    { key: 'product', kind: 'choice' },
    { key: 'colour', kind: 'choice', codes: true },
    { key: 'size', kind: 'choice', codes: true },
  ],
})

export const BASKET_STATES = ['WAITING', 'WORKING', 'PAUSED', 'READY'] as const
export const BASKET_MARKS = ['FIRST', 'PROBLEM', 'LATE'] as const
export type BasketMark = (typeof BASKET_MARKS)[number]

/**
 * Baskets board: the office's columns by department. `state` and `mark` are what a card says (`mark` LATE: somebody on the floor said it);
 * `due` is the day its work order must be done. No worker: what one person has now is that person's window (S5 N25).
 */
export const BASKET_BOARD_FILTERS = listFilters({
  list: 'production.baskets-board',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'department', kind: 'choice' },
    { key: 'team', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'state', kind: 'choice', values: BASKET_STATES },
    { key: 'mark', kind: 'choice', values: BASKET_MARKS },
    { key: 'due', kind: 'day', words: DEADLINE },
  ],
})

/** Teams: the orders on the board, under their teams and "No team yet". `promised`: the day of the order's card, late as the card says it. */
export const TEAMS_BOARD_FILTERS = listFilters({
  list: 'production.teams-board',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'team', kind: 'choice' },
    { key: 'department', kind: 'choice', codes: true },
    { key: 'product', kind: 'choice' },
    { key: 'state', kind: 'choice', values: ['NOT_STARTED', 'STARTED'] },
    { key: 'promised', kind: 'day', words: DEADLINE },
  ],
})

/** Help calls. Never who called, who came or a team's people: a call is a station's (Owner answers W1, F2). */
export const CALL_FILTERS = listFilters({
  list: 'production.calls',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: CALL_STATUSES },
    { key: 'kind', kind: 'choice', values: CALL_KINDS },
    { key: 'type', kind: 'choice', codes: true },
    { key: 'line', kind: 'choice' },
    { key: 'station', kind: 'choice' },
    { key: 'opened', kind: 'day', words: PAST },
  ],
})

/** What a row of Scrap & rework is: scrapped garments, a rework, or garments sent to second quality instead of scrap. */
export const SCRAP_ROW_KINDS = ['SCRAP', 'REWORK', 'SECOND'] as const
export type ScrapRowKind = (typeof SCRAP_ROW_KINDS)[number]

/**
 * Scrap & rework. `approval`: what became of the row's lower order quantity (its Approval column). Never who scrapped, reworked or
 * repaired (Statuto dei Lavoratori art. 4; Owner rule W1).
 */
export const SCRAP_FILTERS = listFilters({
  list: 'production.scrap',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: SCRAP_ROW_KINDS },
    { key: 'reason', kind: 'choice', codes: true },
    { key: 'product', kind: 'choice' },
    { key: 'operation', kind: 'choice', codes: true },
    { key: 'station', kind: 'choice' },
    { key: 'approval', kind: 'choice', values: REPLACEMENT_STATUSES },
    { key: 'date', kind: 'day', words: PAST },
  ],
})

/** What the Status column of Work instructions says: archived, a draft waiting, never published, or in force. One state each. */
export const INSTRUCTION_STATES = ['IN_FORCE', 'DRAFT', 'NONE', 'ARCHIVED'] as const
export type InstructionState = (typeof INSTRUCTION_STATES)[number]

/** Work instructions. The customer: the brand of the style it is for. Never who saw one (a count of people, Owner rule W1). */
export const INSTRUCTION_FILTERS = listFilters({
  list: 'production.instructions',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: INSTRUCTION_STATES },
    { key: 'product', kind: 'choice' },
    { key: 'operation', kind: 'choice' },
    { key: 'changed', kind: 'day', words: PAST },
  ],
})

/**
 * Labour & corrections: its queue (To decide), its changes and its line days, a bar each (`f`, `f2`, `f3`). Never a person: not who
 * worked, not who raised it, not who made the change (Owner rule W1; Statuto dei Lavoratori art. 4). Only a line day has a state:
 * every row of the queue waits, every change is done.
 */
export const LABOUR_QUEUE_FILTERS = listFilters({
  list: 'production.labour',
  fields: [
    { key: 'kind', kind: 'choice', values: INBOX_KINDS },
    { key: 'line', kind: 'choice' },
    { key: 'date', kind: 'day', words: PAST },
  ],
})
/** `changed`: the day the change was made (what the list is sorted by), not the day it is about. */
export const LABOUR_CHANGE_FILTERS = listFilters({
  list: 'production.labour.2',
  fields: [
    { key: 'kind', kind: 'choice', values: EDIT_KINDS },
    { key: 'line', kind: 'choice' },
    { key: 'changed', kind: 'day', words: PAST },
  ],
})
export const LINE_DAY_FILTERS = listFilters({
  list: 'production.labour.3',
  fields: [
    { key: 'state', kind: 'choice', values: LINE_DAY_STATES },
    { key: 'line', kind: 'choice' },
    { key: 'date', kind: 'day', words: PAST },
  ],
})

/**
 * Who had what (S5 N26, the Owner's yes of 2026-12-17): the one list of Production with a PERSON. It lists hand acts (given, taken back,
 * started for …), never a figure per person, and only a person whose site names its workers is a choice (the API's history/filters; a
 * term naming another one is refused in words). `date`: the day the act happened. `basket`: "History of this basket" links here.
 */
export const HISTORY_FILTERS = listFilters({
  list: 'production.history',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'department', kind: 'choice' },
    { key: 'team', kind: 'choice' },
    { key: 'person', kind: 'choice' },
    { key: 'act', kind: 'choice', values: BASKET_TRACK_ACTS },
    { key: 'date', kind: 'day', words: PAST },
    { key: 'basket', kind: 'choice' },
  ],
})
