import { standsSaidOf, type BothWords } from '@nexus/factory-domain/core/take-back'
import type { Locale } from '../i18n/locales'
import type { Translate } from '../i18n/messages'
import { isApiError } from '../api/errors'

/**
 * The Undo bar's rules, without a page: its states, what a failed take-back means, and the words of a refusal.
 *
 *   ready   the act is written; the button is there for the seconds asked
 *   going   the take-back is on its way: the bar waits for its answer, also when the time is up
 *   lost    no answer came: it stays and says "Not undone yet · Try again" (the same key, so it is never done twice)
 *   over    done, refused or too late: the bar goes, and what happened is said
 */

/** How long the Undo stands (the notice to the outside waits a little longer: the domain's undo notice wait). */
export const UNDO_SECONDS = 10

export type UndoPhase = 'ready' | 'going' | 'lost' | 'over'
export interface UndoBarState {
  readonly phase: UndoPhase
  readonly timeUp: boolean
}
/** `kept`: the act's own window asks something first, so the button stays for the time that is left. */
export type UndoBarStep = 'press' | 'time' | 'lost' | 'kept' | 'end'

export const FIRST: UndoBarState = Object.freeze({ phase: 'ready', timeUp: false })

export function nextBar(bar: UndoBarState, step: UndoBarStep): UndoBarState {
  if (bar.phase === 'over') return bar
  switch (step) {
    case 'press':
      return bar.phase === 'going' ? bar : { ...bar, phase: 'going' }
    case 'time':
      return { phase: bar.phase === 'ready' ? 'over' : bar.phase, timeUp: true }
    case 'lost':
      return bar.phase === 'going' ? { ...bar, phase: 'lost' } : bar
    case 'kept':
      return bar.phase === 'going' ? { ...bar, phase: bar.timeUp ? 'over' : 'ready' } : bar
    case 'end':
      return { ...bar, phase: 'over' }
  }
}

/**
 * Whether an Undo that failed may simply be sent again: nobody knows if it went (no answer, a server error, an answer this page cannot
 * read), or the server only asked to wait or to sign in. Anything else is the server's no.
 */
export function undoLost(error: unknown): boolean {
  if (!isApiError(error)) return true
  return !['conflict', 'not_found', 'invalid', 'forbidden', 'step_up'].includes(error.kind)
}

/** One piece of a sentence: plain words, or a record's number with the record it opens. */
export interface SaidPart {
  readonly text: string
  readonly record: { readonly type: string; readonly id: string; readonly label: string } | null
}

/** A sentence with the number of its record cut out, so the number can be the link; a number that is not in it: the whole sentence. */
function partsOf(sentence: string, record: SaidPart['record']): SaidPart[] {
  const at = record && record.label !== '' ? sentence.indexOf(record.label) : -1
  if (!record || at < 0) return [{ text: sentence, record: null }]
  const end = at + record.label.length
  return [
    { text: sentence.slice(0, at), record: null },
    { text: record.label, record },
    { text: sentence.slice(end), record: null },
  ].filter((part) => part.text !== '')
}

/**
 * Why the server did not take the act back, in the reader's language: what stands on it (each by its number), else the page's own words
 * (`own`), else one plain sentence. The API's English is never shown for a refusal this page does not know.
 */
export function undoRefusalSaid(error: unknown, locale: Locale, t: Translate, own: string | null = null): SaidPart[] {
  const words = (both: BothWords): string => both[locale]
  const stands = isApiError(error) ? standsSaidOf(error.issues) : []
  if (stands.length > 0) return stands.flatMap((one, index) => [...(index > 0 ? [{ text: ' ', record: null }] : []), ...partsOf(words(one.words), one.record)])
  if (own) return [{ text: own, record: null }]
  const changed = isApiError(error) && (error.kind === 'conflict' || error.kind === 'not_found')
  return [{ text: t(changed ? 'changed' : 'refused'), record: null }]
}
