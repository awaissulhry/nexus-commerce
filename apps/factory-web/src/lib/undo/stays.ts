interface Said {
  readonly key: string
}

/**
 * Whether a done-word stays on the page until the person closes it, instead of going by at the foot: it asks something of them ("copy it now",
 * "it waits for the call"), or what it says cannot be taken back (a mail that left, a no that was heard). `keys` are the page's own words, without
 * the name of their catalogue; one that ends with a dot stands for all under it.
 */
export function staysOpen(keys: readonly string[], words: Said | readonly Said[] | string | null | undefined): boolean {
  if (words === null || words === undefined || typeof words === 'string') return false
  return (Array.isArray(words) ? (words as readonly Said[]) : [words as Said]).some((word) => {
    const own = word.key.slice(word.key.indexOf(':') + 1)
    return keys.some((key) => (key.endsWith('.') ? own.startsWith(key) : own === key))
  })
}
