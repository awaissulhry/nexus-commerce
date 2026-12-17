import { HISTORY_WORDS, TEAM_ACTS, type BasketTrackAct } from '@nexus/factory-domain/production/history/track'
import { DONE_UNDONE_REASON, OFFICE_HAND_MARK, ON_BEHALF_MARK, ON_BEHALF_REASONS, START_UNDONE_REASON } from '@nexus/factory-domain/production/onbehalf/rules'
import { formatDayTime, formatTime, type FormatPlace } from '../../../lib/i18n/format'
import type { Translate } from '../../../lib/i18n/messages'
import { basketNameOf } from '../../../lib/production/basket-name'
import { termOfAddress } from '../../../list-frame/filters/model'
import { HAND_REASONS, handShortName } from '../../../lib/team-hand/model'
import type { HistoryPerson, HistoryRow } from './api'

/**
 * Production › Who had what (S5 N26; the approved pictures office-history-pc / -phone), without a screen: the address (`?q=&f=`, the
 * filter bar's term), the links other pages open it with, the colour of an act, and the words of a row — the people (a name the site
 * keeps back says "A person"), the department it was in or went to, and the note ("Given 10:02 → 10:40", "Held 38 min").
 */

export const HISTORY_NAMESPACE = 'production-history'
export const HISTORY_NAMESPACES = [HISTORY_NAMESPACE, 'hand-acts', 'production', 'lists'] as const
export const HISTORY_RIGHT = 'production.dispatch.view'

// ---- the address -----------------------------------------------------------------------------------------------------------------

export interface HistoryAddress {
  readonly q: string
  readonly f: string
}
interface Params {
  get(name: string): string | null
}

export const addressOf = (params: Params | null): HistoryAddress => ({ q: params?.get('q')?.trim() ?? '', f: termOfAddress(params) })

export function addressText(address: HistoryAddress): string {
  const query = new URLSearchParams()
  if (address.q.trim()) query.set('q', address.q.trim())
  if (address.f) query.set('f', address.f)
  const text = query.toString()
  return text ? `?${text}` : ''
}

/** The history of one basket, one order or one person: the page with that filter on (the basket window, the order page, the person window). */
export const historyHref = (prefix: string, about: { readonly field: 'basket' | 'order' | 'person'; readonly id: string }): string =>
  `${prefix}/production/history${addressText({ q: '', f: `${about.field}:${about.id}` })}`

/** The events that write a row of the history (a hint: the page says "N updates · Show", the rows never move by themselves). */
export const isHistoryChange = (type: string): boolean => /^(dispatch\.assignment_changed|production\.(basket_|order_teams_changed|scan_entered_on_behalf))/.test(type)

// ---- the acts --------------------------------------------------------------------------------------------------------------------

/** A DS grid tone per act (the picture's dots). Never the colour alone: the act's word stands beside it. */
export const ACT_TONE: Readonly<Record<BasketTrackAct, 'red' | 'emerald' | 'violet' | 'cyan' | 'blue' | 'orange'>> = Object.freeze({
  GIVEN: 'violet',
  TAKEN_BACK: 'red',
  PASSED_ON: 'violet',
  REMOVED: 'red',
  HELP_TAKEN: 'violet',
  TAKEN_OVER: 'violet',
  MOVED: 'blue',
  SENT_BACK: 'red',
  MOVE_UNDONE: 'blue',
  TEAM_GIVEN: 'orange',
  TEAM_TAKEN_OFF: 'red',
  STARTED_FOR: 'cyan',
  DONE_FOR: 'emerald',
})

/** The words the page shares with the export (factory-domain HISTORY_WORDS): the acts, the system, a rule, "A person". */
export const historyWord = (locale: string, code: string): string => HISTORY_WORDS[locale === 'it' ? 'it' : 'en'][code] ?? code
export const actWords = (locale: string, act: string): string => historyWord(locale, `act.${act}`)

const MOVES: readonly BasketTrackAct[] = ['MOVED', 'SENT_BACK', 'MOVE_UNDONE']
export const isMove = (row: Pick<HistoryRow, 'act'>): boolean => MOVES.includes(row.act)
export const isTeamAct = (row: Pick<HistoryRow, 'act'>): boolean => TEAM_ACTS.includes(row.act)

// ---- the cells -------------------------------------------------------------------------------------------------------------------

/**
 * The workers of the rows by the name the floor says: the first name, the whole one when two of them share it (the picture: "Omar",
 * "Tilde · phone"). An office user keeps the whole name.
 */
export type ShortNames = ReadonlyMap<string, string>
export function shortNamesOf(rows: readonly Pick<HistoryRow, 'to' | 'from' | 'by'>[]): ShortNames {
  const names = [...new Set(rows.flatMap((row) => [row.to, row.from, row.by]).flatMap((person) => (person?.kind === 'WORKER' && person.name ? [person.name] : [])))]
  return new Map(names.map((name) => [name, handShortName(name, names)]))
}

/** A person as the row shows them: the name; "A person" where the site keeps it back; the system or a rule in words. */
export function personWords(person: HistoryPerson | null, locale: string, short?: ShortNames): string {
  if (!person) return ''
  if (person.hidden) return historyWord(locale, 'hidden')
  if (person.kind === 'SYSTEM' || person.kind === 'RULE') return historyWord(locale, `by.${person.kind}`)
  if (person.name === null) return historyWord(locale, 'hidden')
  return (person.kind === 'WORKER' ? short?.get(person.name) : undefined) ?? person.name
}

/** By: the person, and what they did it on when it was on the floor ("Tilde Team-leader · phone"). */
export function byWords(row: Pick<HistoryRow, 'by' | 'byDevice'>, t: Translate, locale: string, short?: ShortNames): string {
  const who = personWords(row.by, locale, short)
  return row.by.kind === 'WORKER' && row.byDevice ? `${who} · ${t(`on.${row.byDevice}`)}` : who
}

export const basketWords = (row: Pick<HistoryRow, 'act' | 'basket'>, locale: string): string =>
  row.basket?.code ? basketNameOf(row.basket.code) : historyWord(locale, isTeamAct(row) ? 'wholeOrder' : 'wholeStep')

/** The department the row stands under: the one of the act; of a move, the one it went to. `ready`: Ready to ship (no department). */
export function departmentOf(row: Pick<HistoryRow, 'act' | 'department' | 'toDepartment' | 'toStep'>): { readonly department: HistoryRow['department']; readonly ready: boolean } {
  if (!isMove(row)) return { department: row.department, ready: false }
  return row.toDepartment ? { department: row.toDepartment, ready: false } : { department: null, ready: row.toStep === null }
}

/** How long it was held: "38 min", "2 h 05 min", "3 days". */
function lasted(from: string, to: string, t: Translate): string {
  const minutes = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60_000))
  if (minutes < 60) return t('note.min', { m: minutes })
  if (minutes < 24 * 60) return t('note.hours', { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, '0') })
  return t('note.days', { count: Math.floor(minutes / (24 * 60)) })
}

/**
 * Why a Start for or a Done for was entered: the record's mark ("Entered by the team leader:") is the By column's to say, and the tile's
 * English words become the page's own (`reason`: the hand-acts words, as the floor's tiles say them). Any other reason as it was written.
 */
export function reasonWords(reason: string | null, reasonT: Translate, locale: string): string | null {
  const mark = [ON_BEHALF_MARK, OFFICE_HAND_MARK].find((words) => reason?.startsWith(`${words}: `))
  if (!reason || !mark) return reason
  const said = reason.slice(mark.length + 2)
  const tile = ON_BEHALF_REASONS.find((entry) => said === entry.label.en || said.startsWith(`${entry.label.en} (`))
  if (!tile) return said
  const note = said.slice(tile.label.en.length).trim().replace(/^\(([\s\S]*)\)$/, '$1')
  if (tile.needsNote && note) return note
  const key = HAND_REASONS.find((entry) => entry.code === tile.code)?.key
  const words = key ? reasonT(`for.reason.${key}`) : tile.label[locale === 'it' ? 'it' : 'en']
  return note ? `${words} (${note})` : words
}

/** Why a Start for or a Done for was taken back right after it: the server's words, in the reader's language. */
const UNDONE: Readonly<Record<string, string>> = { [START_UNDONE_REASON]: 'note.startUndone', [DONE_UNDONE_REASON]: 'note.doneUndone' }

/** The Note: what it ended ("Given 10:02 → 10:40"), how long it was held, a move's way, and the words the person wrote. */
export function noteWords(row: Pick<HistoryRow, 'act' | 'held' | 'at' | 'reason' | 'department' | 'step' | 'toDepartment' | 'toStep'>, t: Translate, reasonT: Translate, place: FormatPlace): string {
  const parts: (string | null)[] = []
  if (isMove(row)) {
    const from = row.department?.shortName ?? row.department?.name ?? row.step?.name ?? null
    const to = row.toDepartment?.shortName ?? row.toDepartment?.name ?? row.toStep?.name ?? historyWord(place.locale, 'readyToShip')
    if (from) parts.push(t('note.moved', { from, to }))
  } else if (row.held?.to) {
    if (row.held.to === row.at) {
      const oneDay = formatDayTime(row.held.from, place).slice(0, 5) === formatDayTime(row.held.to, place).slice(0, 5)
      const time = (iso: string) => (oneDay ? formatTime(iso, place) : formatDayTime(iso, place))
      parts.push(t('note.given', { from: time(row.held.from), to: time(row.held.to) }))
    } else parts.push(t('note.held', { time: lasted(row.held.from, row.held.to, t) }))
  }
  const undone = row.reason ? UNDONE[row.reason] : undefined
  parts.push(undone ? t(undone) : reasonWords(row.reason, reasonT, place.locale))
  return parts.filter((part): part is string => Boolean(part)).join(' · ')
}

/** The sites of these rows whose workers stay unnamed, by name (the banner under the list); a site the page cannot name: null. */
export function hiddenSites(rows: readonly Pick<HistoryRow, 'siteId' | 'workerHidden'>[], sites: readonly { readonly id: string; readonly name: string }[]): readonly { readonly id: string; readonly name: string | null }[] {
  return [...new Set(rows.filter((row) => row.workerHidden).map((row) => row.siteId))].map((id) => ({ id, name: sites.find((site) => site.id === id)?.name ?? null }))
}
