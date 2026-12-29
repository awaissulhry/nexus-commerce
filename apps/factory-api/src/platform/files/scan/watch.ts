import { EICAR } from './fake'
import type { VirusScanner } from './port'

/**
 * Whether the virus scanner works NOW, asked once a minute by each program (src/index.ts, src/background.ts). Nobody switches anything: the doors for files from outside
 * (multipart/outside.ts) open when it works and close when it has been silent for too long.
 *
 *   it works        it finds the test virus and passes a few plain letters. Only then has it its signatures: a program that answers is not enough
 *   it is silent    from the first question without an answer. What our own people send goes in as on a machine without a scanner; a file from
 *                   outside waits, held, and the sweep (sweep.ts) asks for it again
 *   the door shuts  after PATIENCE_MS of silence, and before its first answer. What waits goes on waiting; nothing is ever let through unscanned
 *   its list is old it answers, but the list of viruses it uses is older than LIST_DAYS (it does not renew itself, or never did since the start: the list
 *                   that comes with the program is weeks old). What our own people send is scanned with it all the same; the door from outside is shut
 *
 * A process that does not watch (a test) takes a scanner that is set as one that works.
 */

/** A scanner that starts again, or loads new signatures, is back long before this: nobody outside sees that it was away. */
export const PATIENCE_MS = 30 * 60_000
const EVERY_MS = 60_000
/** A new list comes out every day. */
export const LIST_DAYS = 3
const DAY_MS = 24 * 60 * 60_000
/** One question: loading new signatures can hold an answer back for some seconds. */
const ANSWER_MS = 20_000

let lastWorked: { readonly at: number; readonly silent: boolean; readonly list: Date | null } | null | undefined

/** It answers now, as far as this process knows. */
export const scannerWorks = (): boolean => lastWorked === undefined || (lastWorked !== null && !lastWorked.silent)

/** WORKS: it works, or worked so lately that it will be back. SILENT: it does not answer, or never did. OLD: its list of viruses is too old. */
export type ScannerState = 'WORKS' | 'SILENT' | 'OLD'
export function scannerState(now: number = Date.now()): ScannerState {
  if (lastWorked === undefined) return 'WORKS'
  if (lastWorked === null || now - lastWorked.at >= PATIENCE_MS) return 'SILENT'
  return isOld(lastWorked.list, now) ? 'OLD' : 'WORKS'
}
/** How many whole days old a list is. */
export const listDays = (list: Date, now: number): number => Math.floor((now - list.getTime()) / DAY_MS)
const isOld = (list: Date | null, now: number): boolean => list === null || now - list.getTime() > LIST_DAYS * DAY_MS
/** A file from outside may come. */
export const scannerTrusted = (now: number = Date.now()): boolean => scannerState(now) === 'WORKS'

export interface Proven {
  readonly engine: string
  /** When its list of viruses was made. */
  readonly list: Date | null
}

/** Finds the test virus, and only that. Throws in words when it does not. */
export async function proveScanner(scanner: VirusScanner, now: number = Date.now(), patienceMs: number = ANSWER_MS): Promise<Proven> {
  const virus = await scanner.scan(Buffer.from(EICAR, 'latin1'), patienceMs)
  if (virus.verdict !== 'INFECTED') throw new Error('It does not find the test virus: its signatures are missing.')
  const plain = await scanner.scan(Buffer.from('plain letters', 'latin1'), patienceMs)
  if (plain.verdict !== 'CLEAN') throw new Error('It does not pass plain letters.')
  return { engine: plain.engine, list: scanner.listMadeAt ? await scanner.listMadeAt(patienceMs) : new Date(now) }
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
  let before: ScannerState = 'SILENT'
  let looking: Promise<void> | null = null
  const once = async (): Promise<void> => {
    const worked = scannerWorks()
    try {
      const { list } = await proveScanner(scanner, now())
      lastWorked = { at: now(), silent: false, list }
    } catch (error) {
      if (lastWorked) lastWorked = { ...lastWorked, silent: true }
      if (worked) log.warn({ reason: (error as Error).message }, 'the virus scanner does not answer: files from outside wait, held')
    }
    const state = scannerState(now())
    if (state !== before) {
      if (state === 'WORKS') log.info({}, 'the virus scanner works: files from outside may come')
      else if (state === 'OLD') log.warn({ days: lastWorked?.list ? listDays(lastWorked.list, now()) : null }, 'the list of viruses is old: files from outside cannot be added until the scanner has a new one')
      else log.warn({}, 'the virus scanner has been silent for half an hour: files from outside cannot be added until it works')
    } else if (!worked && scannerWorks() && state === 'WORKS') log.info({}, 'the virus scanner answers again')
    before = state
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
