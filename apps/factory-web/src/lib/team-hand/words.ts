import type { Translate } from '../i18n/messages'
import { handReasonOf, type HandBasket, type HandHeld, type HandPerson, type HandReasonKey } from './model'

/**
 * S5 N25 — the words of the person window that are put together from its data, once for the floor and the office
 * (`messages/<locale>/hand-acts.json`). `timeOf` says a time of today as the page writes it (the floor: the site's clock).
 */

export const HAND_ACTS_NS = 'hand-acts'

/** "Team Tilde · signed in 07:58" under the name; "not signed in today"; only the team when nobody knows. */
export function personLine(person: Pick<HandPerson, 'team' | 'signedIn' | 'signedInAt'>, t: Translate, timeOf: (iso: string) => string): string {
  const here = person.signedIn === false ? t('person.notSignedIn') : person.signedInAt ? t('person.signedIn', { time: timeOf(person.signedInAt) }) : null
  return [person.team, here].filter((words): words is string => Boolean(words)).join(' · ')
}

/** "Given by Tilde 10:02 · not started" · "Given by the office 08:00 · works on it now" · "Took it · paused". */
export function basketLine(basket: Pick<HandBasket, 'give' | 'state'>, t: Translate, timeOf: (iso: string) => string): string {
  const { give } = basket
  const given = !give ? t('person.tookIt') : !give.at ? t('person.givenToday') : give.by ? t('person.givenBy', { name: give.by.trim().split(/\s+/)[0] ?? give.by, time: timeOf(give.at) }) : t('person.givenByOffice', { time: timeOf(give.at) })
  return `${given} · ${t(`person.state.${basket.state}`)}`
}

/** After a whole order was taken back: the gives that stay (a whole step that also holds another order), or null when none does. */
export const stillWholeLine = (left: readonly string[], name: string, t: Translate): string | null => (left.length > 0 ? t('back.stillWhole', { name }) : null)

/** Start for / Done for: the sheet the person window opens (picture floor-donefor). */
export type ForAct = 'start' | 'done'

/** The words of the sheet's ONE button, as a key and its values: "Done for Omar — 40 pieces" (one garment: "Done for Omar") · "Start for Omar". */
export const goOf = (act: ForAct, name: string, good: number, pieces: number): { readonly key: string; readonly params: Readonly<Record<string, string | number>> } => (act === 'start' ? { key: 'for.goStart', params: { name } } : pieces > 1 ? { key: 'for.go', params: { name, count: good } } : { key: 'act.done', params: { name } })

/** Why the sheet's button waits: no reason yet, or "Other…" with no words; null: it may go. */
export const forHeld = (key: HandReasonKey | null, note: string, t: Translate): string | null => (key === null ? t('for.pickReason') : handReasonOf(key, note) ? null : t('for.writeWhy'))

/** The held acts' words under the buttons, each said once ("They work on it already."). `offline` is said by the window's own line. */
export const heldLines = (acts: Readonly<Record<string, HandHeld | null>>, t: Translate): string[] => [...new Set(Object.values(acts))].filter((why): why is HandHeld => why !== null && why !== 'offline').map((why) => t(`held.${why}`))
