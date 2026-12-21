import type { BasketHome } from '../api'
import type { FloorSyncKind } from '@nexus/factory-domain/floor-sync/kinds'
import type { QueueItem } from '../../queue/model'
import type { BasketRow, WorkState } from '../api'

/**
 * owr-s5-26 step 7 (look W-84; the prototype keeps its home's lists with no network, and ONE foot line says so: P/fplus.js:103 fNet) —
 * ONE kept home read per person on this device, in page memory only, as Me's profile and My day (me/api.ts keptProfileOf, keptDayOf):
 * the home opened, or the network lost, draws the last lists read for THIS person on this visit, and the frame's foot line says there is
 * no network (owr-s5-25 step 7). Never another person's; nothing is sent; nothing is written to the device's storage (a reload forgets it).
 * Nothing read yet on this visit: the home's own "No network: the baskets show when it is back." (as before).
 */
let kept: { readonly person: string; readonly home: BasketHome; readonly at: number } | null = null

/** Keep this person's home read (the lists the home drew, and when they were read). */
export function keepHome(person: string, home: BasketHome, at: number): void {
  kept = { person, home, at }
}

/** The home with no network: this person's last lists read on this visit (when they were read: its pictures' age), else the offline state. */
export function offlineHomeOf(person: string | null): { readonly state: 'ready'; readonly home: BasketHome; readonly at: number } | { readonly state: 'offline' } {
  return person && kept?.person === person ? { state: 'ready', home: kept.home, at: kept.at } : { state: 'offline' }
}

// ---- fix round 21 Dec (FR-5, R3 #12): the lists with this person's own Start, Pause and Done the office has not read back yet ----

/** The lists as drawn, and the baskets whose row carries the "Saved here" mark (an act of this person still kept on the phone). */
export interface KeptHome {
  readonly home: BasketHome
  readonly savedHere: ReadonlySet<string>
}

/** What a kept act makes of its basket's row: its new state, or GONE (it left the list: reported, or moved on or back). */
const FATE: Readonly<Partial<Record<FloorSyncKind, WorkState | 'GONE'>>> = {
  'production.scan.start': 'WORKING',
  'production.scan.resume': 'WORKING',
  'production.scan.pause': 'PAUSED',
  'production.scan.report': 'GONE',
  'production.baskets.move': 'GONE',
}

const NOTHING: ReadonlySet<string> = new Set()

/**
 * The home's lists with what THIS person did that the read does not hold yet (R3 #12: a basket marked Done still showed as Working on the
 * kept lists with no network). Pure. An act counts when it is the person's own and either still waits on the phone (not refused: a refused
 * act changed nothing) — its row carries the "Saved here" mark — or the office recorded it after the lists were read (`readAt`, the
 * phone's clock as the act's): the row shows it with no mark until the next read. Another person's act, a refused one, and one the read
 * already holds change nothing. In the phone's order: Start or Resume → Working; Pause → Paused; Done (the report) or a move on or back →
 * the row leaves its list. A "Take it here" (TAKEN_HERE) changes nothing here: where the basket then stands is the office's answer.
 */
export function keptHomeWith(home: BasketHome, items: readonly QueueItem[], workerId: string | null, readAt?: number): KeptHome {
  if (!workerId) return { home, savedHere: NOTHING }
  const counts = (item: QueueItem): boolean =>
    item.workerId === workerId &&
    FATE[item.kind] !== undefined &&
    !(item.kind === 'production.baskets.move' && item.payload.kind === 'TAKEN_HERE') &&
    ((item.state === 'waiting' && item.refusal === null) || (item.state === 'recorded' && readAt !== undefined && Date.parse(item.occurredAt) > readAt))
  const acts = items.filter(counts).sort((a, b) => a.seq - b.seq)
  if (acts.length === 0) return { home, savedHere: NOTHING }
  const rows = [...(home.given ?? []), ...home.here, ...home.comingNext]
  const byCode = new Map(rows.map((row) => [row.code, row.bundleId]))
  const bundlesOf = (item: QueueItem): readonly string[] => {
    if (item.kind === 'production.baskets.move') return Array.isArray(item.payload.bundleIds) ? item.payload.bundleIds.filter((id): id is string => typeof id === 'string') : []
    const id = typeof item.payload.code === 'string' ? byCode.get(item.payload.code) : undefined
    return id ? [id] : []
  }
  const fate = new Map<string, WorkState | 'GONE'>()
  const saved = new Set<string>()
  for (const item of acts) {
    for (const id of bundlesOf(item)) {
      fate.set(id, FATE[item.kind]!)
      if (item.state === 'waiting') saved.add(id)
    }
  }
  if (fate.size === 0) return { home, savedHere: NOTHING }
  const list = (from: readonly BasketRow[]): BasketRow[] =>
    from.flatMap((row) => {
      const now = fate.get(row.bundleId)
      if (now === undefined) return [row]
      return now === 'GONE' ? [] : [now === row.state ? row : { ...row, state: now }]
    })
  return {
    home: { ...home, ...(home.given ? { given: list(home.given) } : {}), here: list(home.here), comingNext: list(home.comingNext) },
    savedHere: new Set([...saved].filter((id) => fate.get(id) !== 'GONE')),
  }
}
