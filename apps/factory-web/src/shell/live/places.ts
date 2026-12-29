import type { LiveSource } from './bus'

/**
 * Over plain HTTP/1.1 a browser has SIX lines to one address, for all its tabs together, and every tab of ours holds one open for the live stream: the
 * seventh tab never opened, and the six others stood still, for no question got a line. So there (only there: over HTTP/2 all tabs share one line) at most
 * FOUR tabs hold a live line: two of the office, one of the floor, one of the portal. Who has none reads every 30 seconds, as the bus does whenever its line
 * is down.
 *
 * A place is a lock of the browser (Web Locks): it is free again by itself when its tab closes. The tab in front of the person gets one: when none is free it
 * takes that of a tab nobody looks at. Such a tab says so with a second lock on its place ("rests"), so nobody has to ask it. Only with more windows side by
 * side than there are places the last one reads every 30 seconds. Locks exist on https and on localhost alone: at a plain http address in the house every tab
 * opens its line as ever, and the seventh waits.
 *
 * A CALL FOR HELP is known at once in a tab that holds a line, also when the person works in another program and no tab is in front; its big page and its
 * siren come after half a minute without an answer, and a tab that hears of it at its next beat would be that much later. So while an office tab is open, one
 * office tab holds a line: a tab gives its place away only to another office tab, never by itself, and who has none stands in the queue for the first place.
 */
export const LIVE_PLACES = { office: 2, floor: 1, portal: 1 } as const
export type LiveKind = keyof typeof LIVE_PLACES

/** A tab in front that has no place looks again soon (another tab goes to the back at the same moment); one at the back at the pace of the poll. */
export const LOOK_AGAIN_MS = { front: [150, 500, 2_000, 10_000], back: 30_000 } as const

export interface PlacesDoor {
  readonly locks: Pick<LockManager, 'request' | 'query'>
  /** Is this tab the one a person looks at? */
  front(): boolean
  /** Called whenever that changes; gives back how to stop. */
  onTurn(run: () => void): () => void
}

/** The browser's own door, when lines are scarce: the page came by HTTP/1.1 and the browser has locks. */
export function placesDoor(page: Window & typeof globalThis = window): PlacesDoor | null {
  const [came] = page.performance?.getEntriesByType?.('navigation') ?? []
  if ((came as PerformanceNavigationTiming | undefined)?.nextHopProtocol !== 'http/1.1' || !page.navigator?.locks) return null
  return {
    locks: page.navigator.locks,
    front: () => page.document.visibilityState === 'visible',
    onTurn: (run) => {
      page.document.addEventListener('visibilitychange', run)
      return () => page.document.removeEventListener('visibilitychange', run)
    },
  }
}

type Hears = (event: MessageEvent<string>) => void

/** A live line that waits for a place. For the bus it is a stream like another: without a place it is open and quiet (its poll reads), and says "error" once. */
export function placedLine(open: () => LiveSource, door: PlacesDoor, kind: LiveKind = 'office'): LiveSource {
  const PLACE = `fw-live-${kind}-place-`
  const RESTS = `fw-live-${kind}-rests-`
  const hears = new Map<string, Set<Hears>>()
  let holder: object | null = null
  let line: LiveSource | null = null
  let place: number | null = null
  let giveBack: (() => void) | null = null
  let queue: AbortController | null = null
  let wake: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let looks = 0
  let looking = false
  let told = false
  let closed = false

  const quiet = () => {
    if (told || closed) return
    told = true
    for (const hear of [...(hears.get('error') ?? [])]) hear({ type: 'error' } as MessageEvent<string>)
  }
  const rest = () => {
    if (place === null || wake || door.front()) return
    const until = new Promise<void>((end) => (wake = end))
    // shared: the tab that takes the place may rest on it before this one has let go
    void door.locks.request(RESTS + place, { mode: 'shared' }, () => until).catch(() => undefined)
  }
  const stand = () => {
    wake?.()
    wake = null
  }
  const letGo = () => {
    stand()
    if (line) for (const [type, set] of hears) for (const hear of set) line.removeEventListener(type, hear)
    line?.close()
    line = null
    place = null
    giveBack?.()
    giveBack = null
  }
  /** Asks for place `number`; `true` when this tab has it now. */
  const take = (number: number, how: LockOptions): Promise<boolean> =>
    new Promise((answer) => {
      const mine = {}
      door.locks
        .request(PLACE + number, how, (lock) => {
          if (!lock || closed || line) return answer(false)
          return new Promise<void>((end) => {
            giveBack = end
            holder = mine
            place = number
            line = open()
            queue?.abort()
            queue = null
            told = false
            looks = 0
            for (const [type, set] of hears) for (const hear of set) line.addEventListener(type, hear)
            rest()
            answer(true)
          })
        })
        .catch(() => {
          answer(false)
          // Another tab took it (the person looks at that one).
          if (holder !== mine || closed) return
          letGo()
          without()
        })
    })

  /** No place: the poll reads; this tab is the next for the first place that gets free, and looks round again. */
  const without = () => {
    quiet()
    if (!queue && !closed) {
      queue = new AbortController()
      void take(1, { signal: queue.signal })
    }
    again()
  }
  const look = async () => {
    if (closed || line || looking) return
    looking = true
    if (timer) clearTimeout(timer)
    timer = null
    try {
      for (let number = 1; number <= LIVE_PLACES[kind] && !line && !closed; number += 1) await take(number, { ifAvailable: true })
      if (!line && !closed && door.front()) {
        const held = (await door.locks.query()).held ?? []
        const tired = held.find((lock) => lock.name?.startsWith(RESTS))?.name
        if (tired && !closed) await take(Number(tired.slice(RESTS.length)), { steal: true })
      }
    } catch {
      // No answer of the locks: the poll reads, and it is tried again.
    } finally {
      looking = false
    }
    if (!line && !closed) without()
  }
  function again() {
    if (timer || closed) return
    const waits = LOOK_AGAIN_MS.front
    timer = setTimeout(
      () => {
        timer = null
        void look()
      },
      door.front() ? waits[Math.min(looks, waits.length - 1)] : LOOK_AGAIN_MS.back,
    )
    looks += 1
  }
  const off = door.onTurn(() => {
    if (line) return door.front() ? stand() : rest()
    looks = 0
    if (door.front()) void look()
  })
  // After the bus listens: what this line says first must be heard.
  queueMicrotask(() => void look())

  return {
    get readyState() {
      return line ? line.readyState : closed ? 2 : 1
    },
    addEventListener(type, listener) {
      if (!hears.has(type)) hears.set(type, new Set())
      hears.get(type)!.add(listener)
      line?.addEventListener(type, listener)
    },
    removeEventListener(type, listener) {
      hears.get(type)?.delete(listener)
      line?.removeEventListener(type, listener)
    },
    close() {
      closed = true
      off()
      queue?.abort()
      queue = null
      if (timer) clearTimeout(timer)
      timer = null
      letGo()
    },
  }
}

/** Office and floor listen to the same stream through the same bus: the address says whose tab this is. */
export const staffKind = (path: string): LiveKind => (/^\/floor(\/|$)/.test(path) ? 'floor' : 'office')

/** Opens the live stream of this tab: as it is, or with a place where lines are scarce. */
export function openLine(kind: LiveKind, address: string, init?: EventSourceInit): LiveSource {
  const open = () => new EventSource(address, init) as unknown as LiveSource
  const door = placesDoor()
  return door ? placedLine(open, door, kind) : open()
}
