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

/** Why an ask was not sent, when it is just this; null: something else is wrong. */
export const secondFirstOf = (message: string): SecondFirst | null => (Object.keys(SECOND_FIRST_WORDS) as SecondFirst[]).find((key) => SECOND_FIRST_WORDS[key].en === message) ?? null
