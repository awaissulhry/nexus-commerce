/**
 * Settings › Rules at one of its questions (its window). The word in the address is this list's own, not `rule`: the settings page that the window shows
 * reads `?rule=` itself (a rule of who is told, a rule of the machines), did not find the question among its rules and said "The rule the address names is no
 * longer there". A link of before (`?rule=`) still opens the window (RulesListPage).
 */
export const RULE_TERM = 'question'
export const ruleHref = (id: string): string => `/admin/rules?${RULE_TERM}=${encodeURIComponent(id)}`

/**
 * Tells a word that somebody else put in the address (the search, the bell, a link) from the ones the page wrote itself. The page's own words come back to
 * it a moment later, also one that is no longer true (opened and closed at once): until its last word has arrived, none of them is a question.
 */
export function addressAsks(first: string | null): { readonly wrote: (word: string | null) => void; readonly asks: (word: string | null) => boolean } {
  let now = first
  let own: { readonly word: string | null } | null = null
  let arrived = true
  return {
    wrote: (word) => {
      own = { word }
      arrived = now === word
    },
    asks: (word) => {
      now = word
      if (own?.word === word) {
        arrived = true
        return false
      }
      return arrived && word !== null
    },
  }
}
