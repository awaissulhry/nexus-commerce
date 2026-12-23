'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { newIdempotencyKey, type ApiClient } from './api/client'
import { isApiError } from './api/errors'

/** How long it waits before it asks once more for a file that did not come. */
const ONCE_MORE = [800, 2500]
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
/** No answer, or the server was busy: worth asking again. A "no" stays a no. */
const mayCome = (error: unknown): boolean => !isApiError(error) || error.status === 0 || error.status >= 500

/** The server names at most so many prints of one press. */
const AT_ONCE = 200

/** Whose labels a print is: the place that may offer it again, and what is said of it. Nobody offers a print without it. */
export interface LabelsOf {
  /** The release, or the list, whose press it was. Shown there and nowhere else: a label on another garment is the worst mistake it can make. */
  readonly of: string
  /** The basket or the work order by its name; empty: the list itself. */
  readonly name: string
  readonly count: number
}

/** The list "Labels still to print" of one order, basket, shipment or company, as the owner of a print. */
export const labelsOfList = (on: object): string => `list:${JSON.stringify(Object.entries(on).filter(([, id]) => Boolean(id)).sort(([a], [b]) => (a < b ? -1 : 1)))}`

/** The labels the last press on this page made as a PDF. The file counts nothing, so it is printed again as often as the paper needs. */
export interface LastLabels extends LabelsOf {
  readonly ids: readonly string[]
  readonly at: number
  /** The print window was opened; false: the file did not come at all. */
  readonly came: boolean
  readonly again: () => Promise<boolean>
}
/** As long as the server gives the file (apps/factory-api production/serials/garment-pdf). */
export const PDF_AGAIN_MS = 15 * 60_000
let last: LastLabels | null = null
const listeners = new Set<() => void>()
const keep = (next: LastLabels | null) => {
  last = next
  for (const listener of listeners) listener()
}
export const lastLabels = (): LastLabels | null => last
/** Another person, or nobody, is at this screen now: the labels of the one before are not offered. */
export const forgetLabels = (): void => keep(null)

/** The labels of the last press of THIS release or list (`of`), for the minutes in which their file can be printed again: paper that ran out, the wrong size, a window closed. */
export function useLastLabels(of: string | null): LastLabels | null {
  const now = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    lastLabels,
    () => null,
  )
  const [over, setOver] = useState<LastLabels | null>(null)
  useEffect(() => {
    if (!now) return
    const timer = setTimeout(() => setOver(now), Math.max(0, now.at + PDF_AGAIN_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [now])
  return now === over || now?.of !== of ? null : now
}

/**
 * Garment labels where no label printer can be added: the press counted them and answers which prints they are (`pdf`); this fetches them as ONE
 * file, every label on a page of its own size, and opens the browser's print window. The fetch counts nothing, so it is asked again by itself when
 * the connection broke. It throws when the file does not come at all. `true`: there was something to print.
 */
export async function printGarmentLabels(api: ApiClient, entryIds: readonly string[] | undefined, whose: LabelsOf | null = null, pauses: readonly number[] = ONCE_MORE, at: number = Date.now()): Promise<boolean> {
  if (!entryIds || entryIds.length === 0) return false
  const kept = (came: boolean) => keep(whose && { ...whose, ids: entryIds, at, came, again: () => printGarmentLabels(api, entryIds, whose, pauses, at).catch(() => false) })
  try {
    const files: Uint8Array[] = []
    for (let from = 0; from < entryIds.length; from += AT_ONCE) files.push(await fileOf(api, entryIds.slice(from, from + AT_ONCE), pauses))
    // Several files are one print. What this browser cannot print is said on the page: a tab opened after a wait may be blocked.
    // Loaded when a label prints: every call of the floor brings this file along, and the printing needs a browser.
    const { printPdf } = await import('./print-pdf')
    await printPdf(files, { tab: false })
    kept(true)
    return true
  } catch (error) {
    kept(false)
    throw error
  }
}

async function fileOf(api: ApiClient, entryIds: readonly string[], pauses: readonly number[]): Promise<Uint8Array> {
  for (let turn = 0; ; turn++) {
    try {
      await api.get('/auth/csrf')
      // A tablet or phone sends every write with a key. It counts nothing, so each turn has its own: the one before may still be on its way.
      return await api.bytes('/production/serials/labels/pdf', { method: 'POST', body: { entryIds }, idempotencyKey: newIdempotencyKey() })
    } catch (error) {
      const pause = pauses[turn]
      if (pause === undefined || !mayCome(error)) throw error
      await wait(pause)
    }
  }
}

/** The same, for a card with a press of its own for the file (`useLastLabels`): whether it came. */
export const labelsCame = (api: ApiClient, entryIds: readonly string[] | undefined, whose: LabelsOf): Promise<boolean> => printGarmentLabels(api, entryIds, whose).then(() => true, () => false)
