import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../lib/api/client'
import { unanswered, type TaskOutcome, type TaskProblem } from '../tasks/shared/task-api'
import type { WaitingPress, WaitingPresses } from './waiting-press'

/**
 * One press over a bad network. Nobody answered: it may have counted all the same, so the very same press (body and key) goes again by itself,
 * every few seconds and when the network is back, and `waits` holds the numbers until it is known. An error the server said is an answer; the
 * same body after it keeps its key. While it waits it is kept on the phone (./waiting-press.ts): it goes on when the page is left, and `kept` gives its page what the
 * person had typed when the page is loaded anew.
 */
export function useOnePress<Body, Value>(options: {
  readonly presses: WaitingPresses
  /** Whose press it would be, and of what; null: nothing can be pressed yet. */
  readonly of: Pick<WaitingPress, 'person' | 'what' | 'id' | 'path' | 'name'> | null
  readonly typed: unknown
  /** What was photographed with it: kept while the app is open, `presses.photosOf` gives it to the page that is opened again. */
  readonly photos?: readonly Blob[]
  readonly kept: (press: WaitingPress) => void
  readonly send: (body: Body, key: string) => Promise<TaskOutcome<Value>>
  /** `first`: false when another page of the very same press heard the yes before, and did what follows it. */
  readonly done: (value: Value, first: boolean) => void
  /** The words the page says it with. */
  readonly failed: (problem: TaskProblem) => string | null
  readonly noAnswer: () => void
}) {
  const [waits, setWaits] = useState(false)
  const [busy, setBusy] = useState(false)
  /**
   * The press with all that is kept of it (whose, what was typed, what was photographed), as it was when it was made or found again. Never what
   * the page shows now: a page that was just opened again shows nothing yet, and would keep that in its place.
   */
  const press = useRef<{ readonly body: Body; readonly key: string; readonly of: Pick<WaitingPress, 'person' | 'what' | 'id' | 'path' | 'name'>; readonly typed: unknown; readonly photos: readonly Blob[]; open: boolean } | null>(null)
  const going = useRef(false)
  const open = useRef(true)
  const now = useRef(options)
  now.current = options
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])

  const go = useCallback(async () => {
    const sent = press.current
    const { presses } = now.current
    // Only while its own person is there.
    if (!sent || now.current.of?.person !== sent.of.person || going.current) return
    const { of, typed, photos } = sent
    going.current = true
    setBusy(true)
    const kept = { ...of, key: sent.key, body: sent.body, typed, at: new Date().toISOString() }
    presses.keep({ ...kept, onItsWay: true }, () => void go(), photos)
    const answer = await now.current.send(sent.body, sent.key)
    going.current = false
    setBusy(false)
    if (answer.ok) {
      press.current = null
      setWaits(false)
      const first = presses.done(sent.key, open.current)
      return now.current.done(answer.value, first)
    }
    const again = sent.open
    const ended = answer.problem.kind === 'signedOut'
    // The session ended before it was taken: it goes when its person is signed in again.
    sent.open = unanswered(answer.problem) || ended
    setWaits(sent.open)
    if (!sent.open) return presses.refused(sent.key, open.current, now.current.failed(answer.problem) ?? '')
    // Another page of this press heard the yes: this one asks no more, and reads what is there now.
    if (!presses.keep(kept, () => void go(), photos)) {
      press.current = null
      setWaits(false)
    }
    if (ended) return void now.current.failed(answer.problem)
    // Said once.
    if (!again && press.current) now.current.noAnswer()
  }, [])
  const say = useCallback(
    (body: Body) => {
      if (going.current) return
      const { of, typed, photos = [] } = now.current
      if (!of) return
      if (!press.current?.open) press.current = { body, of, typed, photos, key: press.current && JSON.stringify(press.current.body) === JSON.stringify(body) ? press.current.key : newIdempotencyKey(), open: false }
      void go()
    },
    [go],
  )
  const { presses, of } = options
  const person = of?.person ?? null
  const what = of?.what ?? null
  const id = of?.id ?? null
  useEffect(() => {
    const kept = person === null || what === null || id === null || press.current ? null : presses.of(person, what, id)
    if (!kept) return
    const photos = presses.photosOf(kept.key)
    now.current.kept(kept)
    if (kept.refused !== undefined) return presses.refused(kept.key, true, kept.refused)
    press.current = { body: kept.body as Body, key: kept.key, of: { person: kept.person, what: kept.what, id: kept.id, path: kept.path, name: kept.name }, typed: kept.typed, photos, open: true }
    setWaits(true)
    void go()
  }, [presses, person, what, id, go])
  return { say, busy, waits }
}
