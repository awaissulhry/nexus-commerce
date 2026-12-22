/**
 * Takes a part of this page's address out of the address bar once it was read: the fragment of a link that carries a secret, or a term that
 * should act only once (`?waits=1`). THE one way to do it: the router keeps an address of its own, and what only the address bar forgets
 * comes back with the next refresh of the page. Two things make the router forget it too, and both are needed:
 *
 *   - the write carries no state of the router's (`null`): with it the router takes the write for one of its own and does not read it;
 *   - the write waits one moment: on a page just opened the first effects run before the router listens to the address.
 *
 * Read the part BEFORE the call. Only what was there at the call goes: another link opened in the same moment is left for its own reader.
 */

/** What the function reads and writes: the window, or a stand-in in a test. */
export interface AddressTarget {
  readonly location: { readonly pathname: string; readonly search: string; readonly hash: string }
  readonly history: { replaceState(data: unknown, unused: string, url?: string | null): void }
}

export function forgetInAddress(what: 'fragment' | readonly string[], target: AddressTarget = window, later: (run: () => void) => void = (run) => void setTimeout(run, 0)): void {
  const { hash } = target.location
  if (what === 'fragment' && hash === '') return
  later(() => {
    const now = target.location
    const query = new URLSearchParams(now.search)
    const terms = what === 'fragment' ? [] : what.filter((name) => query.has(name))
    if (what === 'fragment' ? now.hash !== hash : terms.length === 0) return
    for (const name of terms) query.delete(name)
    const search = terms.length === 0 ? now.search : query.size > 0 ? `?${query.toString()}` : ''
    target.history.replaceState(null, '', `${now.pathname}${search}${what === 'fragment' ? '' : now.hash}`)
  })
}
