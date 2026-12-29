import { EICAR } from './fake'
import type { VirusScanner } from './port'

/**
 * Whether the virus scanner works NOW, asked once a minute by the API (src/index.ts). Nobody switches anything: the doors for files from outside
 * (multipart/outside.ts) open when it works and close when it has been silent for too long.
 *
 *   it works        it finds the test virus and passes a few plain letters. Only then has it its signatures: a program that answers is not enough
 *   it is silent    from the first question without an answer. What our own people send goes in as on a machine without a scanner; a file from
 *                   outside waits, held, and the sweep (sweep.ts) asks for it again
 *   the door shuts  after PATIENCE_MS of silence, and before its first answer. What waits goes on waiting; nothing is ever let through unscanned
 *
 * A process that does not watch (the worker, the scheduler, a test) takes a scanner that is set as one that works.
 */

/** A scanner that starts again, or loads new signatures, is back long before this: nobody outside sees that it was away. */
export const PATIENCE_MS = 30 * 60_000
const EVERY_MS = 60_000
/** One question: loading new signatures can hold an answer back for some seconds. */
const ANSWER_MS = 20_000

let lastWorked: { readonly at: number; readonly silent: boolean } | null | undefined

/** It answers now, as far as this process knows. */
export const scannerWorks = (): boolean => lastWorked === undefined || (lastWorked !== null && !lastWorked.silent)

/** It works, or worked so lately that it will be back: a file from outside may come. */
export const scannerTrusted = (now: number = Date.now()): boolean => lastWorked === undefined || (lastWorked !== null && now - lastWorked.at < PATIENCE_MS)

/** Finds the test virus, and only that. Throws in words when it does not. */
export async function proveScanner(scanner: VirusScanner, patienceMs: number = ANSWER_MS): Promise<string> {
  const virus = await scanner.scan(Buffer.from(EICAR, 'latin1'), patienceMs)
  if (virus.verdict !== 'INFECTED') throw new Error('It does not find the test virus: its signatures are missing.')
  const plain = await scanner.scan(Buffer.from('plain letters', 'latin1'), patienceMs)
  if (plain.verdict !== 'CLEAN') throw new Error('It does not pass plain letters.')
  return plain.engine
}

export interface WatchLog {
  info(fields: object, message: string): void
  warn(fields: object, message: string): void
}

export interface ScannerWatch {
  /** One question now (the timer asks the same). */
  look(): Promise<void>
  stop(): void
}

export function watchScanner(options: { readonly scanner: VirusScanner; readonly log: WatchLog; readonly now?: () => number; readonly everyMs?: number }): ScannerWatch {
  const { scanner, log } = options
  const now = options.now ?? Date.now
  lastWorked = null
  let open = false
  let looking: Promise<void> | null = null
  const once = async (): Promise<void> => {
    const worked = scannerWorks()
    try {
      const engine = await proveScanner(scanner)
      lastWorked = { at: now(), silent: false }
      if (!worked) log.info({ engine }, 'the virus scanner works: files from outside may come')
    } catch (error) {
      if (lastWorked) lastWorked = { at: lastWorked.at, silent: true }
      if (worked) log.warn({ reason: (error as Error).message }, 'the virus scanner does not answer: files from outside wait, held')
    }
    const trusted = scannerTrusted(now())
    if (open && !trusted) log.warn({}, 'the virus scanner has been silent for half an hour: files from outside cannot be added until it works')
    open = trusted
  }
  // One question at a time: a slow answer is never overtaken by the next.
  const look = (): Promise<void> => (looking ??= once().finally(() => (looking = null)))
  const timer = setInterval(() => void look(), options.everyMs ?? EVERY_MS)
  timer.unref()
  return {
    look,
    stop() {
      clearInterval(timer)
      lastWorked = undefined
    },
  }
}
