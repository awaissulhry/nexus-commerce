/** So many at once: the person's own sign-in always finds a free way (a browser keeps six to one server without HTTP/2). */
const AT_ONCE = 4
/** The sign-in page itself comes first. */
const AFTER_MS = 300

/** Fetches the files one after the other, quietly, once the page itself is loaded. Returns the way to stop. */
export function fetchAhead(page: Pick<Window, 'fetch' | 'document' | 'navigator' | 'setTimeout' | 'clearTimeout' | 'addEventListener' | 'removeEventListener'>, files: readonly string[]): () => void {
  // A person who asked their browser to save data pays for what they open alone.
  if (files.length === 0 || (page.navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return () => undefined
  const stop = new AbortController()
  const left = [...files]
  const next = async (): Promise<void> => {
    for (let file = left.shift(); file && !stop.signal.aborted; file = left.shift()) {
      // Read to its end: only a whole file is kept. One that does not come is asked for by its page.
      await page.fetch(file, { priority: 'low', credentials: 'same-origin', signal: stop.signal }).then((answer) => answer.arrayBuffer()).catch(() => undefined)
    }
  }
  let timer = 0
  const begin = (): void => {
    timer = page.setTimeout(() => void Promise.all(Array.from({ length: AT_ONCE }, next)), AFTER_MS)
  }
  if (page.document.readyState === 'complete') begin()
  else page.addEventListener('load', begin, { once: true })
  return () => {
    page.removeEventListener('load', begin)
    page.clearTimeout(timer)
    stop.abort()
  }
}
