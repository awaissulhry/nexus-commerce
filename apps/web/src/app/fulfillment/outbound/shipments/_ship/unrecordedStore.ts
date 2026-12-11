/**
 * Outbound › Shipments — where the "label bought, not recorded" marks live: this tab's session storage, so a reload in the
 * same tab keeps the parcel held (shipmentsModel `Unrecorded`). Storage that is off or full keeps the marks for the page
 * only; it never throws.
 */
import type { Unrecorded } from './shipmentsModel'

const STORE_KEY = 'nexus.outbound.shipments.unrecorded.v1'

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

let memory: Unrecorded = {}

export function readUnrecorded(): Unrecorded {
  const st = storage()
  if (!st) return memory
  try {
    const raw = st.getItem(STORE_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { ...memory, ...(parsed as Unrecorded) } : memory
  } catch {
    return memory
  }
}

export function writeUnrecorded(marks: Unrecorded): void {
  memory = marks
  const st = storage()
  if (!st) return
  try {
    if (Object.keys(marks).length === 0) st.removeItem(STORE_KEY)
    else st.setItem(STORE_KEY, JSON.stringify(marks))
  } catch {
    // Full or off: the marks stay in memory for this page.
  }
}
