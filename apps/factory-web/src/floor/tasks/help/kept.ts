import { COMMON_EMERGENCY_NUMBER } from '@nexus/factory-domain/safety/incidents/emergency'
import type { HelpStation } from './api'
import { SEEN_CALLS } from './follow'

/**
 * Who can be called, as this device last read it, kept ON the device: with no network the help screen still opens with its buttons (a
 * tap saves the call, it goes when the network is back), and the emergency number of the site. Only the call types' words and the device's own station: no call, no person.
 * Storage that throws (a private window) keeps nothing; the screen then says to call out loud.
 */

const KEY = 'nexus-floor-help'

interface KeptStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const browser = (): KeptStorage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function keepHelp(deviceId: string | null, value: HelpStation, asOf: Date, storage: KeptStorage | null = browser()): void {
  if (!deviceId || !storage) return
  try {
    storage.setItem(KEY, JSON.stringify({ deviceId, asOf: asOf.toISOString(), emergency: value.emergency, station: value.station, types: value.tiles.map((tile) => tile.type) }))
  } catch {
    // A full or blocked storage: this visit's memory still holds it.
  }
}

/** What was kept for this device, with no open call (whether one is open is not known without the network); null: nothing usable. */
export function keptHelp(deviceId: string | null, storage: KeptStorage | null = browser()): { readonly value: HelpStation; readonly asOf: string } | null {
  if (!deviceId || !storage) return null
  try {
    const kept = JSON.parse(storage.getItem(KEY) ?? 'null') as { deviceId?: unknown; asOf?: unknown; emergency?: unknown; station?: HelpStation['station']; types?: HelpStation['tiles'][number]['type'][] } | null
    if (!kept || kept.deviceId !== deviceId || typeof kept.asOf !== 'string' || !Array.isArray(kept.types) || kept.types.length === 0) return null
    if (!kept.types.every((type) => typeof type?.id === 'string' && typeof type.code === 'string')) return null
    return { asOf: kept.asOf, value: { ...(typeof kept.emergency === 'string' ? { emergency: kept.emergency } : {}), station: kept.station ?? null, tiles: kept.types.map((type) => ({ type, open: null })), open: [] } }
  } catch {
    return null
  }
}

/**
 * The number to call for a person hurt, as this device knows it, the newest first: the one read in this visit, else the site's as the sign-in
 * said it (`said`), else the one kept on the device, else the one every phone knows. Every page asks here, so all of them say the same number.
 */
export const numberHere = (deviceId: string | null, said?: string | null, storage: KeptStorage | null = browser()): string =>
  SEEN_CALLS.get('station')?.value.emergency ?? said ?? keptHelp(deviceId, storage)?.value.emergency ?? COMMON_EMERGENCY_NUMBER
