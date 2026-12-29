import type { Log } from './queue'

/** What runs has this long to come to its end. */
const GRACE_MS = 5_000

interface Thrown {
  on(name: 'uncaughtException', heard: (error: unknown) => void): unknown
}

/**
 * An error that no `try` reached: it is written with its place, what runs is let go to its end for a moment, and the process ends. The server starts
 * a new one.
 */
export function endOnUncaught({ log, close, exit = (code) => process.exit(code), from = process, graceMs = GRACE_MS }: { readonly log: Pick<Log, 'error'>; readonly close: () => Promise<unknown>; readonly exit?: (code: number) => void; readonly from?: Thrown; readonly graceMs?: number }): void {
  let ending = false
  from.on('uncaughtException', (error) => {
    log.error({ err: error instanceof Error ? error : new Error(String(error)) }, 'an error that nothing caught: the process ends')
    if (ending) return
    ending = true
    const late = setTimeout(() => exit(1), graceMs)
    const end = () => {
      clearTimeout(late)
      exit(1)
    }
    close().then(end, end)
  })
}
