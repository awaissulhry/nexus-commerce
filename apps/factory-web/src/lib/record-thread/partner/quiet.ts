import { isQuietLineKey, QUIET_SIDES, type QuietLineKey } from '@nexus/factory-domain/threads/quiet-lines'

/**
 * owb-po6.4 (design § 5zi F "a change that speaks in the chat"; R61 a) — a quiet line in the customer's conversation: a small line in the
 * middle, with its time, no bubble, no face. Its words come from the event's key and args (`event: { key, args, count }`, server po2.3;
 * the keys are the domain's ONE list `QUIET_LINE_KEYS`), never from the stored English body. The side is said, never a person: "The
 * factory" (any office person) or "Your team" (`args.by`: FACTORY | CUSTOMER) — owr-s1-c2: or the person, when the read names them
 * (`who`). An unknown key draws nothing. Pure.
 */

export interface QuietEvent {
  readonly key: string
  readonly args: Readonly<Record<string, string | number>>
  /** One side's lines of one key, consecutive, inside 10 minutes, as ONE line (the read groups them). */
  readonly count: number
  /** owr-s1-5 (owr-s1-2 `quiet.personAdded` / `quiet.personTakenOut`): the person added or taken out — a Face; null / absent: none. */
  readonly whom?: QuietFace | null | undefined
}

/** owr-s1-c2: the portal's event — it may also name who made the change and the line (the office's `who` is a name: OfficeQuietEvent). */
export interface PortalQuietEvent extends QuietEvent {
  /**
   * owr-s1-c2 (finish audit CHAT row 2; prototype chat.js:47 sysLine): who made the change, when the portal may name them — the reader
   * (`you`), the customer's own people, an office person given to the customer (the server's face rule); null / absent: the side.
   */
  readonly who?: QuietFace | null | undefined
  /** owr-s1-c2: a line's quiet line names the line (its words and pieces, never a price); null / absent: none. */
  readonly line?: { readonly words: string; readonly pieces: number } | null | undefined
}

/** owr-s1-5: the face a person line names (S1-contract § 1 Face: the name, the reader, a factory person not given to the brand). */
export interface QuietFace {
  readonly name: string | null
  readonly you?: boolean | undefined
  readonly hidden?: boolean | undefined
}

/**
 * owr-s1-5 (prototype chat.js sysLine: "… you" / "… a factory person" / the name): the `{whom}` of a person line — "you" when it is the
 * reader, "a factory person" when the face is hidden (never a name the reader may not see), else the face's name.
 */
export function whomOf(whom: QuietFace | null | undefined, t: Words): string | null {
  if (!whom) return null
  if (whom.you) return t('quiet.whom.you')
  if (whom.hidden || !whom.name) return t('quiet.whom.factory')
  return whom.name
}

type Words = (key: string, params?: Readonly<Record<string, string | number>>) => string

/**
 * The line's words in the reader's language, or null (an unknown key: nothing is drawn). owr-s1-c2 (prototype chat.js:47 sysLine,
 * core.js:491): the person who made it when the read names them — "You added Sam Sales", "Sam Sales added a line: Race suit, 1 piece"
 * — else the side ("The factory added a line" · "Your team …"); a line's own words when the read sends them.
 */
export function quietLineOf(event: PortalQuietEvent | null | undefined, t: Words): string | null {
  if (!event || !isQuietLineKey(event.key)) return null
  const key: QuietLineKey = event.key
  const suffix = key.slice('quiet.'.length)
  const whom = whomOf(event.whom, t) // owr-s1-5
  const params = whom !== null ? { whom } : undefined
  const who = event.who && !event.who.hidden && event.who.name ? event.who : null
  const head = who?.you ? t(`quiet.mine.${suffix}`, params) : who ? t(`quiet.named.${suffix}`, { who: who.name!, ...(params ?? {}) }) : t(`quiet.${suffix}.${sideOf(event)}`, params)
  const named = event.line ? { ...event, args: { ...event.args, words: event.line.words, pieces: event.line.pieces } } : event
  return [head, ...detailsOf(named, t)].join('')
}

/** owb-f1d: the office's event carries `who` (server f1b, office feed only): the person who made the change, or null (the side then). */
export interface OfficeQuietEvent extends QuietEvent {
  readonly who?: string | null | undefined
  /** owr-s1-14 (look r10): that person's id (office feed only) — the reader's own change reads "You …" (model.ts linksOf). */
  readonly whoId?: string | null | undefined
  /** owr-s1-4 (S1-contract § 1, office feed only): a line's quiet line names the line — its words and pieces (no price); null: not this order's. */
  readonly line?: { readonly words: string; readonly pieces: number } | null | undefined
}

/**
 * owb-f1d (DONE-S1 "not done"): the same line in the OFFICE feed names the person — "Bea Esempio added a line" — when the office read
 * sends `who`; without it, the side: "The customer" / "The factory". The portal never shows a person (quietLineOf). Pure.
 */
export function officeQuietLineOf(event: OfficeQuietEvent | null | undefined, t: Words, mine = false): string | null {
  if (!event || !isQuietLineKey(event.key)) return null
  const key: QuietLineKey = event.key
  // owr-s1-4 (look r10; prototype chat.js sysLine: "You added a line: Race suit No. 8, 1 piece"): the reader's own line change says "You"
  // (its own sentence: Italian "Hai aggiunto una riga"); every other line names the person, else the side.
  const suffix = key.slice('quiet.'.length)
  const who = event.who?.trim() || t(`quiet.side.${sideOf(event)}`)
  const named = event.line ? { ...event, args: { ...event.args, words: event.line.words, pieces: event.line.pieces } } : event
  const whom = whomOf(event.whom, t) // owr-s1-5: "{who} added {whom}"
  const head = mine && MINE_KEYS.has(suffix) ? t(`quiet.mine.${suffix}`) : t(`quiet.office.${suffix}`, { who, ...(whom !== null ? { whom } : {}) })
  return [head, ...detailsOf(named, t)].join('')
}

/** owr-s1-4: the line changes that have a "You …" sentence of their own (`quiet.mine.<key>`). */
const MINE_KEYS: ReadonlySet<string> = new Set(['lineAdded', 'lineChanged', 'lineTakenOut'])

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
