/**
 * The emergency number of the site this device stands at, one rule for every page of the floor. It comes with the device's own answer (before
 * anybody signs in) and with the session's, never with a page somebody has to open first, and it is kept on the device, so it is there with no
 * network too. A device that knows none says words ("Call the ambulance"): the number of another country is worse than none.
 */

const KEY = 'nexus-floor-emergency'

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

export function keepSiteNumber(deviceId: string | null, number: string | null, storage: KeptStorage | null = browser()): void {
  if (deviceId === null || number === null) return
  try {
    storage?.setItem(KEY, JSON.stringify({ deviceId, number }))
  } catch {
    // A full or blocked storage: the answer of this visit still has it.
  }
}

/** What this device kept; another device's (the browser was set up anew for another site) is none. */
export function keptSiteNumber(deviceId: string | null, storage: KeptStorage | null = browser()): string | null {
  try {
    const kept = JSON.parse(storage?.getItem(KEY) ?? 'null') as { deviceId?: unknown; number?: unknown } | null
    if (!kept || typeof kept.number !== 'string' || (deviceId !== null && kept.deviceId !== deviceId)) return null
    return kept.number
  } catch {
    return null
  }
}

interface WithNumber {
  readonly device: { readonly id: string }
  readonly site: { readonly emergencyNumber?: string | undefined }
}

/** The number this device shows now: of the person's answer, else of the device's own, else the kept one; null: none is known. */
export function siteNumberOf(me: WithNumber | null, device: WithNumber | null, storage: KeptStorage | null = browser()): string | null {
  return me?.site.emergencyNumber ?? device?.site.emergencyNumber ?? keptSiteNumber(me?.device.id ?? device?.device.id ?? null, storage)
}
