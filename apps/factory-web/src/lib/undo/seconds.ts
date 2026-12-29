import { endsIn, givesBack, goesOn, stands, starts, type UndoClock } from './clock'

export interface SecondsOf {
  readonly ms: number
  /** Asks the server to wait too (true), or says that the message is gone (false). True: it waits. */
  readonly onHere: (here: boolean) => Promise<boolean>
  /** The seconds are over. */
  readonly onTime: () => void
}

export interface Seconds {
  /** Is a person at the message? */
  at(here: boolean): void
  /** The message is gone. */
  end(): void
}

/**
 * The seconds of one message with "Undo" (./clock.ts), from now on. The server is asked once, when somebody is at it for the first time. While its answer
 * is on the way the seconds go on, so without a yes the button never stands longer than what it takes back; the yes gives back the seconds the person
 * was at it meanwhile, and from then on they stand while somebody is there.
 */
export function runSeconds({ ms, onHere, onTime }: SecondsOf): Seconds {
  const now = () => performance.now()
  let clock: UndoClock = starts(ms, now())
  let timer: ReturnType<typeof setTimeout> | undefined
  let here = false
  let server: 'silent' | 'asked' | 'waits' | 'not' = 'silent'
  /** While the server is asked: since when the person is at it, and how long they were in all. */
  let since: number | null = null
  let owed = 0
  let ended = false
  const count = () => {
    if (since !== null) owed += now() - since
    since = here && server === 'asked' ? now() : null
  }
  const wind = () => {
    clearTimeout(timer)
    if (ended) return
    clock = here && server === 'waits' ? stands(clock, now()) : goesOn(clock, now())
    timer = setTimeout(onTime, endsIn(clock, now()))
  }
  wind()
  return {
    at(next) {
      if (ended || next === here) return
      here = next
      if (here && server === 'silent') {
        server = 'asked'
        void onHere(true).then((waits) => {
          // The message went while the server was asked: what it holds now, nobody is at.
          if (ended) return void (waits && onHere(false))
          count()
          server = waits ? 'waits' : 'not'
          if (waits) clock = givesBack(clock, owed)
          wind()
        })
      }
      count()
      wind()
    },
    end() {
      if (ended) return
      ended = true
      clearTimeout(timer)
      if (server === 'waits') void onHere(false)
    },
  }
}
