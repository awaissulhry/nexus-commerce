import type { RepairAct } from '@nexus/factory-domain/plant/repairs/rules'
import { isApiError } from '../../../lib/api/errors'
import { formatDate, formatDateTime, formatTime } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import { type Tone } from '../_shared/model'
import type { Repair } from './api'
import { pageTimeZone } from '../../../lib/i18n/clock'

/** Machines & safety › Repairs: what the page reads from a row, without React. */

export const NS = 'plant-repairs'
/** What the open page listens to: a report, an answer, a job's step, a machine's state, a call for help, a part that was ordered. */
export const EVENTS = [
  'maintenance_request.reported',
  'maintenance_request.triaged',
  'maintenance_request.progressed',
  'maintenance_request.signed_safe',
  'maintenance_request.locked',
  'maintenance_job.created',
  'maintenance_job.changed',
  'maintenance_job.assigned',
  'maintenance_job.moved',
  'machine.status_changed',
  'help_call.sent',
  'help_call.answered',
  'help_call.changed',
] as const

/** The questions of the old list of reports: with one of them its page still opens. */
const QUEUE_QUESTIONS = ['view', 'tile', 'site', 'open', 'f', 'machine', 'report', 'q'] as const
export const asksQueue = (params: { has(name: string): boolean } | null): boolean => params !== null && QUEUE_QUESTIONS.some((name) => params.has(name))

export const STATE_TONE: Readonly<Record<Repair['state'], Tone>> = { CALLED: 'warning', REPORTED: 'warning', GOING: 'info', WAITS: 'warning', STOPPED: 'neutral', WORKS: 'success' }

export const isDone = (repair: Pick<Repair, 'state'>): boolean => repair.state === 'WORKS' || repair.state === 'STOPPED'

/** The presses of a row beside its first one. "It waits" and "Order the part" stand together. */
export const menuActs = (repair: Pick<Repair, 'acts'>): readonly RepairAct[] => repair.acts.slice(1)
/** A part is ordered while the machine is broken, by who may ask the buyers and works on it. */
export const mayOrder = (repair: Pick<Repair, 'acts'>, askToBuy: boolean): boolean => askToBuy && (repair.acts.includes('WAIT') || repair.acts.includes('PART_HERE'))

/** "09:12" today, "yesterday's day and time" before. */
export function whenOf(at: string, asOf: string, locale: Locale): string {
  const day = (value: string) => formatDate(value, { locale, timeZone: pageTimeZone() })
  return day(at) === day(asOf) ? formatTime(at, { locale, timeZone: pageTimeZone() }) : formatDateTime(at, { locale, timeZone: pageTimeZone() })
}

export const minutesFrom = (since: string | null, asOf: string): number | null => (since === null ? null : Math.max(0, Math.floor((new Date(asOf).getTime() - new Date(since).getTime()) / 60_000)))

/** The machine as people call it: its number, else the bench of the call. */
export const machineName = (repair: Pick<Repair, 'machine' | 'station'>): string => repair.machine?.assetNumber ?? repair.station?.name ?? '–'

const PROBLEMS: Readonly<Record<string, string>> = {
  REPAIR_NOT_NOW: 'problem.notNow',
  REPAIR_NOT_YOURS: 'problem.notYours',
  REPAIR_TOO_LATE: 'problem.tooLate',
  REPAIR_NO_JOB: 'problem.tooLate',
  REPAIR_OTHER_LOCK: 'problem.otherLock',
  ALREADY_TRIAGED: 'problem.notNow',
  MOVE_NOT_ALLOWED: 'problem.notNow',
  ON_THE_WAY_ALREADY: 'problem.notNow',
}

/** The plain sentence of a press that did not work. */
export function problemOf(error: unknown): string {
  if (!isApiError(error)) return 'problem.offline'
  for (const issue of error.issues) {
    const path = String((issue as { path?: unknown }).path ?? '')
    if (path.startsWith('refusal/')) return PROBLEMS[path.slice('refusal/'.length)] ?? 'problem.failed'
    if (path === 'body/checked') return 'problem.checked'
  }
  if (error.kind === 'forbidden') return 'problem.mayNot'
  if (error.kind === 'conflict') return 'problem.notNow'
  if (error.kind === 'unavailable') return 'problem.offline'
  return 'problem.failed'
}
/** The server wants to know which machine a call is about. */
export const asksWhich = (error: unknown): boolean => isApiError(error) && error.issues.some((issue) => String((issue as { path?: unknown }).path ?? '') === 'refusal/REPAIR_WHICH_MACHINE')
