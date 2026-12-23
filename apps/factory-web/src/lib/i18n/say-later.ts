type Said = Readonly<Record<string, string>>
const LATER = new WeakSet<Said>()

/** Words that are looked up when they are said, not when they are handed over: what keeps them (a translator made too early) says the right ones later. */
export function sayLater(say: (key: string) => string | undefined): Said {
  const words = new Proxy({} as Record<string, string>, {
    get: (_none, key) => (typeof key === 'string' ? say(key) : undefined),
    has: (_none, key) => typeof key === 'string' && say(key) !== undefined,
  })
  LATER.add(words)
  return words
}
/** Whether these words are looked up when they are said: they cannot be copied. */
export const isSaidLater = (words: Said): boolean => LATER.has(words)
