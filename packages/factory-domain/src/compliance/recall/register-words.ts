/**
 * What of the PPE register may go to an authority. An entry says the finding in the factory's own words; what a customer said or typed stands behind a
 * mark of its own (`customerSaid`), whoever opens the entry: a return, a complaint, an NCR raised from one of them. So a draft for an authority can
 * leave it out: the authority reads the finding, not the customer. Pure.
 */

export const customerSaid = (note: string): string => ` The customer: ${note}`

const escaped = (text: string): string => text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
const MARK = /(?:^|\s)The customer: /
/** What may stand behind the customer's words: the inspection's note (entries made before it stayed on the return), the next line, more of the customer's, nothing more. */
const ENDS = '(?=\\s+Condition: |\\s+Line \\d+: |\\s+The customer: |\\s*$)'

/** The texts to look for, each once, the longest first (one may begin like another). */
const longestFirst = (texts: readonly (string | null)[]): string[] => [...new Set(texts.flatMap((text) => text?.trim() || []))].sort((one, two) => two.length - one.length)

/** The entry's words without what the customer said. A note that changed since cannot be found: then everything after its mark goes too, and a person writes the rest. */
export function withoutCustomerWords(description: string, notes: readonly (string | null)[]): string {
  const known = longestFirst(notes).reduce((words, note) => words.replace(new RegExp(`${MARK.source}${escaped(note)}${ENDS}`, 'g'), ''), description)
  const left = known.search(MARK)
  return (left < 0 ? known : known.slice(0, left)).trim()
}

/**
 * Words of ours that took in a customer's text (an NCR raised from their complaint), told apart again. Their text is found only where it stands by
 * itself, as a sentence or a line; a word of theirs inside a sentence of ours is ours.
 */
export function toldApart(words: string, said: readonly (string | null)[]): { readonly ours: string; readonly theirs: readonly string[] } {
  const theirs: string[] = []
  let ours = words
  for (const text of longestFirst(said)) {
    const alone = new RegExp(`(^|[\\n.!?:]\\s*)${escaped(text)}(?=\\s*(?:$|\\n)|[.!?]${/[.!?]$/.test(text) ? '|\\s' : ''})`, 'g')
    const rest = ours.replace(alone, '$1')
    if (rest !== ours) theirs.push(text)
    ours = rest
  }
  return theirs.length === 0 ? { ours: words.trim(), theirs } : { ours: ours.replace(/\s+/g, ' ').replace(/ ?:? ?([.!?])/g, '$1').replace(/[\s:]+$/, '').replace(/^[\s.!?:]+/, ''), theirs }
}
