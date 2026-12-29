/**
 * A write whose answer never came: it may be done or not. One form of words for it on every page of the ads, and never "not saved",
 * "not created" or "try again": a second press could do it twice. Pure.
 */
export const LOST_TEXT = 'Look in the list first, then press again.'
export const lostTitle = (done = 'saved') => `No answer: it may be ${done}`
/** Title and text in one, for a line of a list. `done`: "deleted", "back". */
export const lostWords = (done = 'saved') => `${lostTitle(done)}. ${LOST_TEXT}`
/** No answer at all, or only that the server broke. */
export const isLost = (r: { status: number }) => r.status === 0 || r.status >= 500

const LOST = /No answer: it may be [a-z]+\. (?=Look in the list first)/
/** The older sentences for the same thing, of the pages that speak of a change log or of a list by its name. */
const OURS = /^(?:No answer from (?:Nexus|the server)|Nexus did not answer)(?:\. *|$)/
/** Does this answer of one line say that no clear answer came? Then nobody knows if it went: it does not count as refused. */
export const saysLost = (words: string) => LOST.test(words) || /^No answer/.test(words)
/** Over the reasons, when nothing of a press went as far as Nexus knows: a lost answer is no "nothing". */
export const nothingTitle = (reasons: readonly string[]) => (reasons.some(saysLost) ? 'Nobody knows yet if it is done' : 'Nothing was changed')
/** A yes or a no to `all` questions, of which `lost` have no clear answer. */
export const lostSaid = (lost: number, all: number, yes: boolean) => {
  const may = `${lost === 1 ? 'it' : 'they'} may be ${yes ? `on ${lost === 1 ? 'its' : 'their'} way` : 'saved'}`
  return lost === all ? `No clear answer came: ${may}. Look in the list first, then press again.` : `No clear answer came for ${lost}: ${may}.`
}
/** What stands over and in the message of a write that was not done: `no` over a clear no, never over a lost answer. */
export function notDone(no: string, words: string): { tone: 'danger' | 'warning'; title: string; text: string } {
  const lost = LOST.exec(words)?.[0]
  if (!lost && OURS.test(words)) return { tone: 'warning', title: lostTitle(), text: words.replace(OURS, '') || LOST_TEXT }
  return lost ? { tone: 'warning', title: lost.replace('. ', ''), text: words.split(lost).join('') } : { tone: 'danger', title: no, text: words }
}
/** A line that names its thing: "“Night” is still there. Ask first." A lost answer cannot say what is still there. */
export const refusedLine = (name: string, no: string, words: string) => (LOST.test(words) ? `“${name}”: ${words}` : `“${name}” ${no} ${words}`)
