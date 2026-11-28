import { isQuietLineKey, QUIET_SIDES, type QuietLineKey } from '@nexus/factory-domain/threads/quiet-lines'

/**
 * owb-po6.4 (design § 5zi F "a change that speaks in the chat"; R61 a) — a quiet line in the customer's conversation: a small line in the
 * middle, with its time, no bubble, no face. Its words come from the event's key and args (`event: { key, args, count }`, server po2.3;
 * the keys are the domain's ONE list `QUIET_LINE_KEYS`), never from the stored English body. The side is said, never a person: "The
 * factory" (any office person) or "Your team" (`args.by`: FACTORY | CUSTOMER). An unknown key draws nothing. Pure.
 */

export interface QuietEvent {
  readonly key: string
  readonly args: Readonly<Record<string, string | number>>
  /** One side's lines of one key, consecutive, inside 10 minutes, as ONE line (the read groups them). */
  readonly count: number
}

type Words = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** The line's words in the reader's language, or null (an unknown key, a side the read does not name: nothing is drawn). */
export function quietLineOf(event: QuietEvent | null | undefined, t: Words): string | null {
  if (!event || !isQuietLineKey(event.key)) return null
  const key: QuietLineKey = event.key
  return [t(`quiet.${key.slice('quiet.'.length)}.${sideOf(event)}`), ...detailsOf(event, t)].join('')
}

/** owb-f1d: the office's event carries `who` (server f1b, office feed only): the person who made the change, or null (the side then). */
export interface OfficeQuietEvent extends QuietEvent {
  readonly who?: string | null | undefined
}

/**
 * owb-f1d (DONE-S1 "not done"): the same line in the OFFICE feed names the person — "Bea Esempio added a line" — when the office read
 * sends `who`; without it, the side: "The customer" / "The factory". The portal never shows a person (quietLineOf). Pure.
 */
export function officeQuietLineOf(event: OfficeQuietEvent | null | undefined, t: Words): string | null {
  if (!event || !isQuietLineKey(event.key)) return null
  const key: QuietLineKey = event.key
  const who = event.who?.trim() || t(`quiet.side.${sideOf(event)}`)
  return [t(`quiet.office.${key.slice('quiet.'.length)}`, { who }), ...detailsOf(event, t)].join('')
}

const sideOf = (event: QuietEvent): string => (typeof event.args.by === 'string' && (QUIET_SIDES as readonly string[]).includes(event.args.by) ? event.args.by : 'FACTORY')

/** The details the args carry, when they do (short values only: the line's words, its pieces, a file's or a column's name). */
function detailsOf(event: QuietEvent, t: Words): string[] {
  const parts: string[] = []
  if (typeof event.args.words === 'string' && event.args.words.trim()) parts.push(t('quiet.detail.words', { words: event.args.words.trim() }))
  if (typeof event.args.pieces === 'number') parts.push(t('quiet.detail.pieces', { count: event.args.pieces }))
  if (typeof event.args.name === 'string' && event.args.name.trim()) parts.push(t('quiet.detail.words', { words: event.args.name.trim() }))
  if (event.count > 1) parts.push(t('quiet.detail.count', { count: event.count }))
  return parts
}
