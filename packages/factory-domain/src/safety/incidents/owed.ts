import type { IncidentKind, IncidentSeverity } from './rules'

/**
 * What an accident still owes INAIL, asked of each hurt person: the one question that Today's row, the bell of a fatal accident and "Close"
 * ask alike (apps/factory-api safety/incidents/owed.ts reads the facts). An accident with lost days, or a fatal one, is answered person by
 * person; a report whose hours run, or that waits for its certificate, is a filing of its own and no question any more. Pure.
 *
 *   NOBODY   nobody is written as hurt
 *   WHOSE    fatal, or a life in danger, and nobody said whose report it is (24 hours from the accident)
 *   DAYS     a hurt person of ours has no answer: how many days they stay away (none is an answer: `none`)
 *   NORMAL   the report of a fatal accident is sent, and nobody said if INAIL gets the normal report too
 */
export const INAIL_QUESTIONS = ['NOBODY', 'WHOSE', 'DAYS', 'NORMAL'] as const
export type InailQuestion = (typeof INAIL_QUESTIONS)[number]

export interface HurtPerson {
  /** One of ours, also while nobody said who. A person from outside is reported by their own company. */
  readonly ours: boolean
  /** The report of a fatal accident: it stands and is not sent, it is sent, or there is none (also: marked not needed). */
  readonly fatal: 'NONE' | 'RUNS' | 'SENT'
  /** A report by days of absence was written, also one that was marked not needed. */
  readonly days: boolean
  /** Somebody answered that no report by days is needed: no day was lost (after a fatal accident: no normal report either). */
  readonly none: boolean
}

export function inailQuestion(accident: { readonly kind: IncidentKind; readonly severity: IncidentSeverity | null; readonly hurt: readonly HurtPerson[] }): InailQuestion | null {
  const { kind, severity, hurt } = accident
  if (kind !== 'INJURY' || (severity !== 'LOST_DAYS' && severity !== 'FATAL')) return null
  if (hurt.length === 0) return 'NOBODY'
  const ours = hurt.filter((person) => person.ours)
  const open = ours.filter((person) => person.fatal === 'NONE' && !person.days && !person.none)
  // With an answer for each of ours it can only be the person from outside; with nobody from outside the word "fatal" cannot be right.
  if (severity === 'FATAL' && ours.every((person) => person.fatal === 'NONE') && (open.length > 0 || ours.length === hurt.length)) return 'WHOSE'
  if (open.length > 0) return 'DAYS'
  return ours.some((person) => person.fatal === 'SENT' && !person.days && !person.none) ? 'NORMAL' : null
}

/** The report of a fatal accident starts by itself only where nobody can be meant but this person: one hurt in all, and one of ours. */
export const theOneHurt = <Person extends { readonly ours: boolean }>(hurt: readonly Person[]): Person | null => (hurt.length === 1 && hurt[0]!.ours ? hurt[0]! : null)
