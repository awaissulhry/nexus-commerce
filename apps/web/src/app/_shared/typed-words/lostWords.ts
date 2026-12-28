/**
 * Words that a person typed in a window and that are not saved: the rules, without a page (`TypedWords.tsx` looks at the page).
 *
 *   words    a text, a number, a day typed by hand
 *   choice   a list, a tick, a switch, a day picked: it counts only in a window with a main button (without one, each choice saves itself)
 */
export type Kind = 'words' | 'choice'
export interface Field {
  kind: Kind
  /** What stood there before the person changed it, or what was saved last. */
  first: string
  now: string
}

export const isChanged = (field: Pick<Field, 'first' | 'now'>): boolean => field.first.trim() !== field.now.trim()

/** What is lost when the window closes now; null = nothing. */
export function lostKind(fields: Iterable<Field>, hasMainButton: boolean): Kind | null {
  let choice = false
  for (const field of fields) {
    if (!isChanged(field)) continue
    if (field.kind === 'words') return 'words'
    choice = true
  }
  return choice && hasMainButton ? 'choice' : null
}

/** The way that the person tried: a phone has no Esc. */
export type Way = 'key' | 'press' | 'pull'
const AGAIN: Record<Way, string> = { key: 'Press Esc again to close.', press: 'Press beside it again to close.', pull: 'Pull it down again to close.' }
export const lostWords = (kind: Kind, by: Way): string => `${kind === 'words' ? 'Your words are not saved.' : 'Your choice is not saved.'} ${AGAIN[by]}`

/** A call that asks and saves nothing: the numbers of a window while the person types, a check, a translation. */
const QUESTION = /(^|[-/])(check|count|question|preview|plan|search|find|match|validate|estimate|quote|rates|suggest|suggestions|translate|proofread|write|draft-text|lookup|parse|explain|compare|test)$/i
export const isQuestion = (path: string): boolean => QUESTION.test(path.split('?')[0].replace(/\/+$/, ''))

const bare = (text: string) => text.toLowerCase().replace(/\\[nrt]/g, '').replace(/[^\p{L}\p{N}]+/gu, '')
const untagged = (text: string) => text.replace(/<[^>]*>/g, ' ')
/**
 * Did this call carry the words? "Hold" beside a note that is still open saves the hold, not the note. A number is read before it goes
 * out ("33,50" leaves as 3350), so a number always counts; so does a choice, and a call whose body cannot be read.
 */
export function carries(body: string | null, field: Pick<Field, 'kind' | 'now'>): boolean {
  if (body === null || field.kind === 'choice' || !/\p{L}/u.test(field.now)) return true
  const words = bare(untagged(field.now))
  return bare(untagged(body)).includes(words) || bare(body).includes(words)
}

/** Advertising and the Agent Fleet have windows of their own making. */
export const leftOut = (path: string): boolean => /\/(marketing\/(ads|advertising)|settings\/advertising|fleet)(\/|$)/.test(path)
