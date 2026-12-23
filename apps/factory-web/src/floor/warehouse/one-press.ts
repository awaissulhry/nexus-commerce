import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../lib/api/client'
import { unanswered, type TaskOutcome, type TaskProblem } from '../tasks/shared/task-api'

/**
 * One press over a bad network. Nobody answered: it may have counted all the same, so the very same press (body and key) goes again by itself,
 * every few seconds and when the network is back, and `waits` holds the numbers until it is known. An error the server said is an answer; the
 * same body after it keeps its key.
 */
export function useOnePress<Body, Value>(options: { readonly online: boolean; readonly send: (body: Body, key: string) => Promise<TaskOutcome<Value>>; readonly done: (value: Value) => void; readonly failed: (problem: TaskProblem) => void; readonly noAnswer: () => void }) {
  const [waits, setWaits] = useState(false)
  const [busy, setBusy] = useState(false)
  const press = useRef<{ readonly body: Body; readonly key: string; open: boolean } | null>(null)
  const going = useRef(false)
  const now = useRef(options)
  now.current = options

  const go = useCallback(async () => {
    const sent = press.current
    if (!sent || going.current) return
    going.current = true
    setBusy(true)
    const answer = await now.current.send(sent.body, sent.key)
    going.current = false
    setBusy(false)
    if (answer.ok) {
      press.current = null
      setWaits(false)
      return now.current.done(answer.value)
    }
    const again = sent.open
    sent.open = unanswered(answer.problem)
    setWaits(sent.open)
    if (!sent.open) return now.current.failed(answer.problem)
    // Said once.
    if (!again) now.current.noAnswer()
  }, [])
  const say = useCallback(
    (body: Body) => {
      if (going.current) return
      if (!press.current?.open) press.current = { body, key: press.current && JSON.stringify(press.current.body) === JSON.stringify(body) ? press.current.key : newIdempotencyKey(), open: false }
      void go()
    },
    [go],
  )
  useEffect(() => {
    if (!waits || !options.online) return
    void go()
    const next = window.setInterval(() => void go(), 5_000)
    return () => window.clearInterval(next)
  }, [waits, options.online, go])
  return { say, busy, waits }
}
