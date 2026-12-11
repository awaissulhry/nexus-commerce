/**
 * Outbound › Shipments — marks that must survive a reload in this tab (session storage), because a list read cannot
 * clear them:
 *   unrecorded  a label bought at the carrier but not recorded (shipmentsModel `Unrecorded`)
 *   voidUnsure  a void whose outcome is not known (printedModel `VoidMarks`)
 * Storage that is off or full keeps the marks for the page only; it never throws.
 */
import type { VoidMarks } from './printedModel'
import type { Unrecorded } from './shipmentsModel'

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

function sessionMarks<T extends Readonly<Record<string, unknown>>>(storeKey: string) {
  let memory = {} as T
  return {
    read(): T {
      const st = storage()
      if (!st) return memory
      try {
        const raw = st.getItem(storeKey)
        const parsed = raw ? (JSON.parse(raw) as unknown) : null
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { ...memory, ...(parsed as T) } : memory
      } catch {
        return memory
      }
    },
    write(marks: T): void {
      memory = marks
      const st = storage()
      if (!st) return
      try {
        if (Object.keys(marks).length === 0) st.removeItem(storeKey)
        else st.setItem(storeKey, JSON.stringify(marks))
      } catch {
        // Full or off: the marks stay in memory for this page.
      }
    },
  }
}

const unrecorded = sessionMarks<Unrecorded>('nexus.outbound.shipments.unrecorded.v1')
export const readUnrecorded = unrecorded.read
export const writeUnrecorded = unrecorded.write

const voidUnsure = sessionMarks<VoidMarks>('nexus.outbound.shipments.void-unsure.v1')
export const readVoidMarks = voidUnsure.read
export const writeVoidMarks = voidUnsure.write
