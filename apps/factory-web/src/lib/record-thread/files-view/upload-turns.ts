/**
 * s3-files (N31; contract § 7): files dropped, pasted or chosen while others still go up are never lost — they wait their turn and go
 * right after, in the same run (the portal's tab: portal/customer/orders/files-tab.ts; the office: use-file-upload.ts). A turn carries
 * what it was dropped on, so it goes there even when the page moved on. Pure: no view, no request of its own.
 */
export interface UploadTurns<T> {
  /** While a run goes: the turn waits for it (true). Nothing goes: false — the caller starts a run. */
  readonly join: (turn: T) => boolean
  /** One run: `first`, then each turn that came meanwhile, in order, until none waits. */
  readonly run: (first: T, send: (turn: T) => Promise<void>) => Promise<void>
}

export function uploadTurns<T>(): UploadTurns<T> {
  const waiting: T[] = []
  let running = false
  return {
    join: (turn) => {
      if (running) waiting.push(turn)
      return running
    },
    run: async (first, send) => {
      running = true
      try {
        waiting.unshift(first)
        for (let turn = waiting.shift(); turn !== undefined; turn = waiting.shift()) await send(turn)
      } finally {
        running = false
        waiting.length = 0
      }
    },
  }
}
