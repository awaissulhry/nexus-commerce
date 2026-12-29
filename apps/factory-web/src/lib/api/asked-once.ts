/**
 * The browser's way out to the API (browser.ts), so that one moment of a page costs one question for each thing:
 *
 *   the same question at the same moment   two parts of a page that open together and ask the same share one answer. Only within `SAME_MOMENT_MS`, and
 *                                          never over a change: a write that starts or ends and any live news of the server make the next question a new one.
 *   an answer that came already            a page may ask several small questions in one (`bringAnswers`). The part that then asks one of them gets that
 *                                          answer, once; every later time it asks the API itself. An answer that did not come is asked for as always.
 *                                          So may the page itself, before its programs are here (early.ts).
 *
 * Reads only (GET). Kept in this tab, for seconds, never written anywhere.
 */
import { forgetEarly, takeEarly } from './early'

export const SAME_MOMENT_MS = 100
export const BROUGHT_FOR_MS = 10_000
/** How long a part waits for an answer that is on its way in another question; then it asks for itself. */
export const PATIENCE_MS = 5_000

interface Asked {
  readonly at: number
  readonly answer: Promise<Response>
  readonly stop: AbortController
  waiting: number
}
const asked = new Map<string, Asked>()
const brought = new Map<string, { readonly until: number; readonly answer: Promise<Response | null> }>()

/** Something changed, here or on the server: what was asked before says nothing about now. */
export function forgetAsked(): void {
  asked.clear()
  brought.clear()
  forgetEarly()
}

const writers = new Set<() => void>()
/** Told after each change of this tab that the API took (never the change itself); returns the end of it. */
export function onWritten(listener: () => void): () => void {
  writers.add(listener)
  return () => void writers.delete(listener)
}

/** A POST that only reads or marks as read: it changes nothing that a page asks for beside it. */
const QUIET_POST = /\/(unread|pictures|previews|seen)(\?|$)/

const keyOf = (url: string, headers: Headers): string => `${url} ${[...headers].filter(([name]) => name !== 'cookie').sort().map(([name, value]) => `${name}=${value}`).join('&')}`
const stopped = () => new DOMException('The question was taken back.', 'AbortError')

/** The answer on its way in another question; null when it takes too long, and an end when this asker takes the question back. */
function soon(answer: Promise<Response | null>, signal: AbortSignal | null | undefined): Promise<Response | null> {
  if (signal?.aborted) return Promise.reject(stopped())
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => end(() => resolve(null)), PATIENCE_MS)
    const leave = () => end(() => reject(stopped()))
    const end = (tell: () => void) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', leave)
      tell()
    }
    signal?.addEventListener('abort', leave, { once: true })
    void answer.then((came) => end(() => resolve(came))) // it never fails (bringAnswers)
  })
}

/** Waits for a shared answer, or until this asker takes the question back; the question itself stops when nobody waits any more. */
function join(entry: Asked, signal: AbortSignal | null | undefined): Promise<Response> {
  if (signal?.aborted) return Promise.reject(stopped())
  entry.waiting += 1
  return new Promise<Response>((resolve, reject) => {
    const leave = () => {
      entry.waiting -= 1
      if (entry.waiting === 0) entry.stop.abort()
      reject(stopped())
    }
    signal?.addEventListener('abort', leave, { once: true })
    entry.answer.then(
      (response) => {
        signal?.removeEventListener('abort', leave)
        resolve(response.clone())
      },
      (error: unknown) => {
        signal?.removeEventListener('abort', leave)
        reject(error as Error)
      },
    )
  })
}

export const askOnce: typeof fetch = async (input, init = {}) => {
  const url = String(input)
  const { signal, ...rest } = init
  if ((init.method ?? 'GET') !== 'GET') {
    if (QUIET_POST.test(url)) return globalThis.fetch(input, init)
    forgetAsked()
    try {
      const answer = await globalThis.fetch(input, init)
      if (answer.ok) queueMicrotask(() => writers.forEach((listener) => listener()))
      return answer
    } finally {
      forgetAsked()
    }
  }
  const headers = new Headers(init.headers)
  if (headers.get('accept') !== 'application/json') return globalThis.fetch(input, init) // a file: its bytes go to one asker
  const key = keyOf(url, headers)
  const held = brought.get(key)
  if (held) {
    brought.delete(key)
    if (held.until > Date.now()) {
      const answer = await soon(held.answer, signal)
      if (answer) return answer
    }
  }
  const early = takeEarly(url, headers)
  if (early) {
    const answer = await soon(early, signal)
    if (answer) return answer
  }
  const known = asked.get(key)
  if (known && Date.now() - known.at < SAME_MOMENT_MS && !known.stop.signal.aborted) return join(known, signal)
  const stop = new AbortController()
  const entry: Asked = { at: Date.now(), stop, waiting: 0, answer: globalThis.fetch(input, { ...rest, signal: stop.signal }) }
  asked.set(key, entry)
  setTimeout(() => asked.get(key) === entry && asked.delete(key), SAME_MOMENT_MS)
  return join(entry, signal)
}

/**
 * Says that the answers of these questions are on their way in another one. `answers`: each question's address and what it was answered (null: ask
 * the API itself); when the whole question fails, each part asks for itself.
 */
export function bringAnswers(headers: Headers, questions: readonly string[], answers: Promise<ReadonlyMap<string, Response>>): void {
  const until = Date.now() + BROUGHT_FOR_MS
  const safe = answers.catch(() => new Map<string, Response>())
  for (const question of questions) brought.set(keyOf(question, headers), { until, answer: safe.then((map) => map.get(question) ?? null) })
}
