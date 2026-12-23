/**
 * A price that a second person of the factory has to say yes to is asked there first: the customer reads the question after that yes, by itself.
 * So nobody of the customer says yes to a price that our own side then refuses. After a no, another price is set first, and that one is asked.
 */
export const SECOND_FIRST_WORDS = Object.freeze({
  WAITS: {
    en: 'A second person of the factory is asked about the price first. The customer is asked by itself, after their yes.',
    it: 'Prima si chiede il prezzo a una seconda persona della fabbrica. Al cliente si chiede da solo, dopo il suo sì.',
  },
  NO: {
    en: 'The second person of the factory said no to this price. Set another price first, then the customer is asked.',
    it: 'La seconda persona della fabbrica ha detto no a questo prezzo. Prima scrivi un altro prezzo, poi si chiede al cliente.',
  },
})
export type SecondFirst = keyof typeof SECOND_FIRST_WORDS

/** The same for a paper with the price on it (the order confirmation, the proforma): it is our promise in writing, so it is made after that yes. */
export const PAPER_AFTER_YES_WORDS: Readonly<Record<SecondFirst, { readonly en: string; readonly it: string }>> = Object.freeze({
  WAITS: {
    en: 'A second person of the factory is asked about the price first. The paper is made after their yes.',
    it: 'Prima si chiede il prezzo a una seconda persona della fabbrica. Il documento si fa dopo il suo sì.',
  },
  NO: {
    en: 'The second person of the factory said no to this price. Set another price first, then the paper is made.',
    it: 'La seconda persona della fabbrica ha detto no a questo prezzo. Prima scrivi un altro prezzo, poi si fa il documento.',
  },
})

/** What a refusal is about, when it is just this: a question to the customer, or a paper for them; a page says it in the reader's language. */
export function heldForSecond(message: string): { readonly what: 'ASK' | 'PAPER'; readonly open: SecondFirst } | null {
  for (const open of Object.keys(SECOND_FIRST_WORDS) as SecondFirst[]) {
    if (SECOND_FIRST_WORDS[open].en === message) return { what: 'ASK', open }
    if (PAPER_AFTER_YES_WORDS[open].en === message) return { what: 'PAPER', open }
  }
  return null
}

/** Why an ask was not sent, when it is just this; null: something else is wrong. */
export const secondFirstOf = (message: string): SecondFirst | null => (Object.keys(SECOND_FIRST_WORDS) as SecondFirst[]).find((key) => SECOND_FIRST_WORDS[key].en === message) ?? null
