/**
 * Outbound › Shipments — marks that must survive a reload in this tab (session storage), because a list read cannot
 * clear them:
 *   unrecorded  a label bought at the carrier but not recorded (shipmentsModel `Unrecorded`)
 *   voidUnsure  a void whose outcome is not known (printedModel `VoidMarks`)
 * They are kept for this business (lib/workspaces/kept.ts). Storage that is off or full keeps the marks for the page only.
 */
import type { VoidMarks } from './printedModel'
import type { Unrecorded } from './shipmentsModel'
import { keptTab } from '@/lib/workspaces/kept'

function sessionMarks<T extends Readonly<Record<string, unknown>>>(name: string) {
  let memory = {} as T
  return {
    read(): T {
      try {
        const parsed = JSON.parse(keptTab.get(name) ?? 'null') as unknown
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { ...memory, ...(parsed as T) } : memory
      } catch {
        return memory
      }
    },
    write(marks: T): void {
      memory = marks
      if (Object.keys(marks).length === 0) keptTab.drop(name)
      else keptTab.set(name, JSON.stringify(marks))
    },
  }
}

const unrecorded = sessionMarks<Unrecorded>('nexus.outbound.shipments.unrecorded.v1')
export const readUnrecorded = unrecorded.read
export const writeUnrecorded = unrecorded.write

const voidUnsure = sessionMarks<VoidMarks>('nexus.outbound.shipments.void-unsure.v1')
export const readVoidMarks = voidUnsure.read
export const writeVoidMarks = voidUnsure.write
